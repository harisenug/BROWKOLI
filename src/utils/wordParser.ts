import JSZip from 'jszip';
import mammoth from 'mammoth';
import {
  SA_OPTIONS,
  SMA_PGK_OPTIONS,
  type CbtAnswerKeyEntry,
  type CbtOption,
  type CbtPair,
  type CbtQuestionType,
  type CbtStatement,
  type ParsedWordQuestion,
  type SchoolLevel,
} from '../types';

const MAX_QUESTION_IMAGE_BYTES = 160000;

async function compressDataUrlImage(dataUrl: string): Promise<string> {
  if (dataUrl.length <= MAX_QUESTION_IMAGE_BYTES) {
    return dataUrl;
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.onerror = () => resolve(dataUrl.slice(0, MAX_QUESTION_IMAGE_BYTES));
    img.onload = () => {
      const maxDim = 960;
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        const ratio = Math.min(maxDim / width, maxDim / height);
        width = Math.max(1, Math.round(width * ratio));
        height = Math.max(1, Math.round(height * ratio));
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);

      let out = canvas.toDataURL('image/webp', 0.82);
      if (!out.startsWith('data:image/webp') || out.length > MAX_QUESTION_IMAGE_BYTES) {
        out = canvas.toDataURL('image/jpeg', 0.78);
      }
      if (out.length > MAX_QUESTION_IMAGE_BYTES) {
        out = canvas.toDataURL('image/jpeg', 0.55);
      }
      resolve(out);
    };
    img.src = dataUrl;
  });
}

interface HtmlBlock {
  text: string;
  images: string[];
  tableRows?: string[][];
}

function extractBlocksFromHtml(html: string): HtmlBlock[] {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  const blocks: HtmlBlock[] = [];

  const collectImages = (el: Element): string[] => {
    const imgs = Array.from(el.querySelectorAll('img'));
    return imgs
      .map((img) => img.getAttribute('src') || '')
      .filter((src) => src.startsWith('data:image/'));
  };

  const walk = (root: Element) => {
    for (const child of Array.from(root.children)) {
      const tag = child.tagName.toLowerCase();
      if (tag === 'table') {
        const rows: string[][] = [];
        for (const tr of Array.from(child.querySelectorAll('tr'))) {
          const cells = Array.from(tr.querySelectorAll('th, td')).map((td) =>
            (td.textContent || '').replace(/\s+/g, ' ').trim(),
          );
          if (cells.some(Boolean)) rows.push(cells);
        }
        const imgs = collectImages(child);
        if (rows.length > 0 || imgs.length > 0) {
          blocks.push({ text: '', images: imgs, tableRows: rows });
        }
      } else if (tag === 'ul' || tag === 'ol') {
        for (const li of Array.from(child.children)) {
          const rawText = (li.textContent || '').replace(/\s+/g, ' ').trim();
          const imgs = collectImages(li);
          if (rawText || imgs.length > 0) {
            blocks.push({ text: `- ${rawText}`, images: imgs });
          }
        }
      } else if (tag === 'p' || /^h[1-6]$/.test(tag) || tag === 'blockquote') {
        const rawText = (child.textContent || '').replace(/\s+/g, ' ').trim();
        const imgs = collectImages(child);
        if (rawText || imgs.length > 0) {
          blocks.push({ text: rawText, images: imgs });
        }
      } else {
        walk(child);
      }
    }
  };

  walk(doc.body);
  return blocks;
}

const QUESTION_START_REGEX =
  /^(?:(\d{1,3})\s*[.)]\s*)?(?:\[(PG|PGK|MULTI|SA|BS|JODOH|ISIAN|URAIAN)\]\s*)(.*)$/i;
const NUMBERED_FALLBACK_REGEX = /^(\d{1,3})\s*[.)]\s+(.+)$/;
const OPTION_LINE_REGEX = /^([A-E])\s*[.)]\s*(.*)$/i;
const KEY_LINE_REGEX = /^(?:Kunci|Jawaban|Key)\s*[:=]\s*(.+)$/i;
const SCORE_LINE_REGEX = /^(?:Skor|Bobot|Poin)\s*[:=]\s*(\d+(?:[.,]\d+)?)$/i;
const STATEMENT_BS_REGEX = /^(?:[-*•]\s*)?(.+?)\s*[\[（(]\s*(B|S|Benar|Salah)\s*[\]）)]\s*$/i;
const PAIR_LINE_REGEX = /^(?:[-*•]|\d+\s*[.)])?\s*(.+?)\s*(?:==|->|=>)\s*(.+)$/;

export interface ParseWordResult {
  items: ParsedWordQuestion[];
  warnings: string[];
}

export async function parseWordDocx(
  file: File,
  examId: string,
  schoolLevel: SchoolLevel = 'SMP',
): Promise<ParseWordResult> {
  if (!file.name.toLowerCase().endsWith('.docx')) {
    throw new Error('Gunakan file Microsoft Word berformat .docx (bukan .doc lama atau .pdf).');
  }

  const arrayBuffer = await file.arrayBuffer();
  const result = await mammoth.convertToHtml(
    { arrayBuffer },
    {
      convertImage: mammoth.images.imgElement(async (image) => {
        const base64 = await image.read('base64');
        const rawDataUrl = `data:${image.contentType};base64,${base64}`;
        const compressed = await compressDataUrlImage(rawDataUrl);
        return { src: compressed };
      }),
    },
  );

  const blocks = extractBlocksFromHtml(result.value);
  const warnings: string[] = [];

  interface RawSegment {
    type: CbtQuestionType;
    blocks: HtmlBlock[];
    firstText: string;
  }

  const segments: RawSegment[] = [];
  let current: RawSegment | null = null;

  for (const block of blocks) {
    const t = block.text.trim();
    const taggedMatch = t.match(QUESTION_START_REGEX);
    if (taggedMatch) {
      if (current) segments.push(current);
      const qType = taggedMatch[2].toUpperCase() as CbtQuestionType;
      const rest = taggedMatch[3].trim();
      current = {
        type: qType,
        firstText: rest,
        blocks: [{ text: rest, images: block.images, tableRows: block.tableRows }],
      };
      continue;
    }

    // Fallback: numbered question without explicit [TAG] (only if not inside pairs list or if line doesn't look like option/sub-item)
    const numMatch = t.match(NUMBERED_FALLBACK_REGEX);
    if (
      numMatch &&
      !t.match(PAIR_LINE_REGEX) &&
      (!current || current.blocks.some((b) => KEY_LINE_REGEX.test(b.text)))
    ) {
      if (current) segments.push(current);
      current = {
        type: 'PG',
        firstText: numMatch[2].trim(),
        blocks: [{ text: numMatch[2].trim(), images: block.images, tableRows: block.tableRows }],
      };
      continue;
    }

    if (current) {
      current.blocks.push(block);
    }
  }
  if (current) segments.push(current);

  if (segments.length === 0) {
    throw new Error(
      'Tidak ditemukan soal berformat valid di file Word. Pastikan soal diawali penanda seperti "1. [PG] Pertanyaan..." atau unduh contoh template Word terlebih dahulu.',
    );
  }

  const items: ParsedWordQuestion[] = [];

  segments.forEach((seg, idx) => {
    const qId = `q_${Date.now().toString(36)}_${idx + 1}`;
    const stemLines: string[] = [];
    const stemImages: string[] = [];
    const options: CbtOption[] = [];
    const statements: CbtStatement[] = [];
    const bsKeys: ('B' | 'S')[] = [];
    const pairs: CbtPair[] = [];
    let keyRaw = '';
    let points = seg.type === 'URAIAN' ? 10 : 1;
    let lastOption: CbtOption | null = null;

    for (const blk of seg.blocks) {
      // Handle 2-column table in [JODOH] or [BS]
      if (blk.tableRows && blk.tableRows.length > 0) {
        if (seg.type === 'JODOH') {
          for (const row of blk.tableRows) {
            if (row.length >= 2 && row[0] && row[1]) {
              const headerCheck = `${row[0]} ${row[1]}`.toLowerCase();
              if (headerCheck.includes('pernyataan') && headerCheck.includes('pasangan')) {
                continue;
              }
              pairs.push({
                id: `p_${pairs.length + 1}`,
                left: row[0],
                right: row[1],
              });
            }
          }
          continue;
        }
        if (seg.type === 'BS') {
          for (const row of blk.tableRows) {
            if (row.length >= 2 && row[0]) {
              const flag = row[1].trim().toUpperCase();
              if (flag === 'B' || flag === 'BENAR' || flag === 'S' || flag === 'SALAH') {
                statements.push({ id: `s_${statements.length + 1}`, text: row[0] });
                bsKeys.push(flag.startsWith('B') ? 'B' : 'S');
              }
            }
          }
          continue;
        }
      }

      const text = blk.text.trim();

      if (SCORE_LINE_REGEX.test(text)) {
        const m = text.match(SCORE_LINE_REGEX);
        if (m?.[1]) {
          points = Math.max(0, Number(m[1].replace(',', '.')) || 1);
        }
        continue;
      }

      if (KEY_LINE_REGEX.test(text)) {
        const m = text.match(KEY_LINE_REGEX);
        if (m?.[1]) keyRaw = m[1].trim();
        lastOption = null;
        continue;
      }

      if (
        seg.type === 'PG' ||
        seg.type === 'PGK' ||
        seg.type === 'MULTI' ||
        seg.type === 'SA'
      ) {
        const optMatch = text.match(OPTION_LINE_REGEX);
        if (optMatch) {
          const opt: CbtOption = {
            label: optMatch[1].toUpperCase(),
            text: optMatch[2].trim(),
            imageDataUrl: blk.images[0],
          };
          options.push(opt);
          lastOption = opt;
          continue;
        }
        // Image placed on its own paragraph right under an option
        if (!text && blk.images.length > 0 && lastOption && !lastOption.imageDataUrl) {
          lastOption.imageDataUrl = blk.images[0];
          continue;
        }
      }

      if (seg.type === 'BS') {
        const bsMatch = text.match(STATEMENT_BS_REGEX);
        if (bsMatch) {
          statements.push({
            id: `s_${statements.length + 1}`,
            text: bsMatch[1].trim(),
          });
          bsKeys.push(bsMatch[2].toUpperCase().startsWith('B') ? 'B' : 'S');
          continue;
        }
      }

      if (seg.type === 'JODOH') {
        const pairMatch = text.match(PAIR_LINE_REGEX);
        if (pairMatch) {
          pairs.push({
            id: `p_${pairs.length + 1}`,
            left: pairMatch[1].trim(),
            right: pairMatch[2].trim(),
          });
          continue;
        }
      }

      if (text) stemLines.push(text);
      for (const imgSrc of blk.images) {
        if (stemImages.length < 4) stemImages.push(imgSrc);
      }
    }

    if (seg.type === 'SA' && options.length === 0) {
      SA_OPTIONS.forEach((o) => options.push({ label: o.label, text: o.text }));
    } else if (seg.type === 'PGK' && schoolLevel === 'SMA' && options.length === 0) {
      SMA_PGK_OPTIONS.forEach((o) => options.push({ label: o.label, text: o.text }));
    }

    const prompt = stemLines.join('\n').trim() || `Soal ${idx + 1}`;
    const answerKey: CbtAnswerKeyEntry = {
      type: seg.type,
      points,
    };

    if (seg.type === 'PG' || seg.type === 'SA') {
      const cleanKey = keyRaw.replace(/[^A-Ea-e]/g, '').toUpperCase().slice(0, 1);
      answerKey.correctOption = cleanKey || options[0]?.label || 'A';
      if (!cleanKey) {
        warnings.push(
          `Soal ${idx + 1} [${seg.type}]: Kunci tidak ditemukan, diset sementara ke "${answerKey.correctOption}".`,
        );
      }
    } else if (seg.type === 'PGK' && schoolLevel === 'SMA') {
      const keys = Array.from(
        new Set(
          keyRaw
            .toUpperCase()
            .split(/[\s,;]+/)
            .map((k) => k.replace(/[^A-E]/g, ''))
            .filter(Boolean),
        ),
      );
      if (keys.length === 1) {
        answerKey.correctOption = keys[0];
      } else if (keys.length > 1) {
        answerKey.correctOptions = keys;
      } else {
        answerKey.correctOption = options[0]?.label || 'A';
        warnings.push(
          `Soal ${idx + 1} [PGK SMA]: Kunci A–E tidak ditemukan, diset sementara ke "${answerKey.correctOption}".`,
        );
      }
    } else if (seg.type === 'PGK' || seg.type === 'MULTI') {
      const keys = Array.from(
        new Set(
          keyRaw
            .toUpperCase()
            .split(/[\s,;]+/)
            .map((k) => k.replace(/[^A-E]/g, ''))
            .filter(Boolean),
        ),
      );
      answerKey.correctOptions = keys.length > 0 ? keys : options[0] ? [options[0].label] : [];
      if (keys.length === 0) {
        warnings.push(`Soal ${idx + 1} [${seg.type}]: Kunci pilihan belum terbaca, periksa kembali.`);
      }
    } else if (seg.type === 'BS') {
      answerKey.correctStatements = bsKeys;
      if (statements.length === 0) {
        warnings.push(`Soal ${idx + 1} [BS]: Tidak ada pernyataan berformat "- Pernyataan [B]" atau "[S]".`);
      }
    } else if (seg.type === 'JODOH') {
      const map: Record<string, string> = {};
      pairs.forEach((p) => {
        map[p.id] = p.right;
      });
      answerKey.correctPairs = map;
      if (pairs.length === 0) {
        warnings.push(`Soal ${idx + 1} [JODOH]: Tidak ada pasangan berformat "- Kiri == Kanan".`);
      }
    } else if (seg.type === 'ISIAN' || seg.type === 'URAIAN') {
      answerKey.correctText = keyRaw;
    }

    items.push({
      question: {
        id: qId,
        examId,
        orderIndex: idx,
        type: seg.type,
        prompt: prompt.slice(0, 5000),
        stemImages: stemImages.slice(0, 4),
        options: options.slice(0, 6),
        statements: statements.slice(0, 10),
        pairs: pairs.slice(0, 10),
        points,
      },
      answerKey,
    });
  });

  return { items, warnings };
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function createSampleDiagramPngBase64(): string {
  const canvas = document.createElement('canvas');
  canvas.width = 480;
  canvas.height = 180;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(0, 0, 480, 180);
  ctx.strokeStyle = '#0F172A';
  ctx.lineWidth = 2;
  ctx.strokeRect(10, 10, 460, 160);

  // Simple physics triangle / circuit illustration
  ctx.strokeStyle = '#047857';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(80, 130);
  ctx.lineTo(240, 40);
  ctx.lineTo(360, 130);
  ctx.closePath();
  ctx.stroke();

  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 16px sans-serif';
  ctx.fillText('Contoh Gambar Stimulus Soal', 120, 155);
  ctx.font = '14px sans-serif';
  ctx.fillText('A = 6 cm', 100, 80);
  ctx.fillText('B = 8 cm', 295, 80);

  const dataUrl = canvas.toDataURL('image/png');
  return dataUrl.split(',')[1] || '';
}

export async function downloadSampleWordTemplate(
  schoolLevel: SchoolLevel = 'SMP',
): Promise<void> {
  const zip = new JSZip();

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`,
  );

  zip.folder('_rels')?.file(
    '.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`,
  );

  const pngBase64 = createSampleDiagramPngBase64();
  const hasImage = Boolean(pngBase64);
  if (hasImage) {
    zip.folder('word')?.folder('media')?.file('sample_diagram.png', pngBase64, { base64: true });
    zip.folder('word')?.folder('_rels')?.file(
      'document.xml.rels',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdImg1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/sample_diagram.png"/>
</Relationships>`,
    );
  }

  const p = (text: string) =>
    `<w:p><w:r><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`;

  const imageParagraph = hasImage
    ? `<w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="3657600" cy="1371600"/><wp:docPr id="1" name="Diagram 1"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="1" name="sample_diagram.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rIdImg1" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="3657600" cy="1371600"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`
    : '';

  const pgkBlock =
    schoolLevel === 'SMA'
      ? [
          p('2. [PGK] Perhatikan pernyataan berikut mengenai gelombang elektromagnetik:'),
          p('(1) Tidak memerlukan medium rambat'),
          p('(2) Kecepatannya di ruang hampa sama dengan kecepatan cahaya'),
          p('(3) Termasuk gelombang transversal'),
          p('(4) Dapat dibelokkan oleh medan magnet'),
          p('Kunci: A'),
          p('Skor: 3'),
        ]
      : [
          p('2. [PGK] Manakah sifat cahaya yang benar? (Pilih lebih dari satu jawaban)'),
          p('A. Dapat dipantulkan oleh cermin'),
          p('B. Membutuhkan medium udara untuk merambat'),
          p('C. Dapat dibiaskan saat melewati dua medium berbeda'),
          p('D. Merambat lurus dalam medium homogen'),
          p('Kunci: A, C, D'),
          p('Skor: 3'),
        ];

  const lines = [
    p(`TEMPLATE SOAL WORD BROWKOLI (JENJANG ${schoolLevel} - MULTI TIPE)`),
    p('Petunjuk: Edit contoh soal di bawah, tempel gambar langsung dari Word, lalu simpan sebagai .docx.'),
    p(''),
    p('1. [PG] Perhatikan gambar segitiga siku-siku berikut ini!'),
    imageParagraph,
    p('Berapakah panjang sisi miring segitiga tersebut?'),
    p('A. 8 cm'),
    p('B. 10 cm'),
    p('C. 12 cm'),
    p('D. 14 cm'),
    p('Kunci: B'),
    p('Skor: 2'),
    p(''),
    ...pgkBlock,
    p(''),
    p('3. [MULTI] Pilih semua bilangan prima di bawah ini:'),
    p('A. 2'),
    p('B. 4'),
    p('C. 7'),
    p('D. 9'),
    p('Kunci: A, C'),
    p('Skor: 2'),
    p(''),
    p('4. [SA] Air mendidih pada suhu lebih rendah di puncak gunung dibandingkan di pantai.'),
    p('SEBAB'),
    p('Tekanan udara di puncak gunung lebih rendah daripada tekanan udara di permukaan laut.'),
    p('Kunci: A'),
    p('Skor: 2'),
    p(''),
    p('5. [BS] Tentukan Benar [B] atau Salah [S] pada setiap pernyataan mengenai fotosintesis berikut:'),
    p('- Proses fotosintesis menghasilkan gas oksigen [B]'),
    p('- Fotosintesis hanya berlangsung pada malam hari [S]'),
    p('- Klorofil berperan menyerap energi cahaya matahari [B]'),
    p('Skor: 3'),
    p(''),
    p('6. [JODOH] Pasangkan organel sel di sebelah kiri dengan fungsinya di sebelah kanan:'),
    p('- Mitokondria == Pusat respirasi sel dan penghasil energi'),
    p('- Ribosom == Tempat sintesis protein'),
    p('- Lisosom == Pencernaan intraseluler'),
    p('Skor: 3'),
    p(''),
    p('7. [ISIAN] Hasil dari 25 x 4 + 15 adalah ...'),
    p('Kunci: 115 | seratus lima belas'),
    p('Skor: 2'),
    p(''),
    p('8. [URAIAN] Jelaskan dua dampak pemanasan global terhadap ekosistem laut!'),
    p('Kunci: Pemutihan terumbu karang dan kenaikan suhu/permukaan air laut'),
    p('Skor: 5'),
  ];

  zip.folder('word')?.file(
    'document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:body>
    ${lines.join('\n    ')}
    <w:sectPr/>
  </w:body>
</w:document>`,
  );

  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Template_Soal_BROWKOLI_${schoolLevel}.docx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
