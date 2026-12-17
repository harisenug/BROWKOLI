import { useEffect, useMemo, useState, type ChangeEvent } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Download,
  FileSpreadsheet,
  ImagePlus,
  Plus,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  loadExamAnswerKeys,
  loadExamQuestions,
  saveExamQuestionsAndKeys,
} from '../services/portalService';
import {
  SA_OPTIONS,
  SMA_PGK_OPTIONS,
  type CbtAnswerKeyEntry,
  type CbtQuestionType,
  type ParsedWordQuestion,
  type SchoolLevel,
} from '../types';
import { compressQuestionImageFile } from '../utils/examUtils';
import { downloadSampleWordTemplate, parseWordDocx } from '../utils/wordParser';

interface CbtQuestionBankModalProps {
  portalCode: string;
  schoolLevel: SchoolLevel;
  examId: string;
  examName: string;
  onClose: () => void;
  onSaved: (count: number) => void;
}

function getQuestionTypeLabels(schoolLevel: SchoolLevel): Record<CbtQuestionType, string> {
  return {
    PG: 'PG (Pilihan Ganda)',
    PGK: schoolLevel === 'SMA' ? 'PGK (PG Kompleks SMA)' : 'PGK (PG Kompleks / Multi SMP)',
    MULTI: 'MULTI (Multi Jawaban)',
    SA: 'SA (Sebab–Akibat)',
    BS: 'BS (Benar / Salah)',
    JODOH: 'JODOH (Menjodohkan)',
    ISIAN: 'ISIAN (Isian Singkat)',
    URAIAN: 'URAIAN (Esai)',
  };
}

const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

function createDefaultQuestion(
  examId: string,
  orderIndex: number,
  type: CbtQuestionType = 'PG',
  schoolLevel: SchoolLevel = 'SMP',
): ParsedWordQuestion {
  const id = `q_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const points =
    type === 'URAIAN'
      ? 10
      : type === 'BS' || type === 'JODOH' || type === 'PGK' || type === 'MULTI'
        ? 3
        : 2;

  let options: { label: string; text: string }[] = [];
  if (type === 'SA') {
    options = SA_OPTIONS.map((o) => ({ label: o.label, text: o.text }));
  } else if (type === 'PGK' && schoolLevel === 'SMA') {
    options = SMA_PGK_OPTIONS.map((o) => ({ label: o.label, text: o.text }));
  } else if (type === 'PG' || type === 'PGK' || type === 'MULTI') {
    options = [
      { label: 'A', text: '' },
      { label: 'B', text: '' },
      { label: 'C', text: '' },
      { label: 'D', text: '' },
    ];
  }

  const baseQuestion = {
    id,
    examId,
    orderIndex,
    type,
    prompt: '',
    stemImages: [],
    options,
    statements:
      type === 'BS'
        ? [
            { id: 's_1', text: '' },
            { id: 's_2', text: '' },
          ]
        : [],
    pairs:
      type === 'JODOH'
        ? [
            { id: 'p_1', left: '', right: '' },
            { id: 'p_2', left: '', right: '' },
          ]
        : [],
    points,
  };

  const answerKey: CbtAnswerKeyEntry = { type, points };
  if (type === 'PG' || type === 'SA' || (type === 'PGK' && schoolLevel === 'SMA')) {
    answerKey.correctOption = 'A';
  } else if (type === 'MULTI' || type === 'PGK') {
    answerKey.correctOptions = ['A'];
  }
  if (type === 'BS') answerKey.correctStatements = ['B', 'S'];
  if (type === 'JODOH') answerKey.correctPairs = { p_1: '', p_2: '' };
  if (type === 'ISIAN' || type === 'URAIAN') answerKey.correctText = '';

  return { question: baseQuestion, answerKey };
}

export function CbtQuestionBankModal({
  portalCode,
  schoolLevel,
  examId,
  examName,
  onClose,
  onSaved,
}: CbtQuestionBankModalProps) {
  const typeLabels = useMemo(() => getQuestionTypeLabels(schoolLevel), [schoolLevel]);
  const [items, setItems] = useState<ParsedWordQuestion[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [importingWord, setImportingWord] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [wordWarnings, setWordWarnings] = useState<string[]>([]);
  const [pendingImport, setPendingImport] = useState<ParsedWordQuestion[] | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    Promise.all([
      loadExamQuestions(portalCode, examId),
      loadExamAnswerKeys(portalCode, examId),
    ])
      .then(([questions, keyDoc]) => {
        if (!active) return;
        const combined: ParsedWordQuestion[] = questions.map((q) => {
          const fallbackKey: CbtAnswerKeyEntry = {
            type: q.type,
            points: q.points ?? 1,
          };
          const existingKey = keyDoc?.keys?.[q.id] || fallbackKey;
          return {
            question: {
              id: q.id,
              examId: q.examId,
              orderIndex: q.orderIndex,
              type: q.type,
              prompt: q.prompt,
              stemImages: q.stemImages || [],
              options: q.options || [],
              statements: q.statements || [],
              pairs: (q.pairs || []).map((pr) => ({
                id: pr.id,
                left: pr.left,
                right: pr.right || existingKey.correctPairs?.[pr.id] || '',
              })),
              matchOptions: q.matchOptions,
              points: q.points ?? existingKey.points ?? 1,
            },
            answerKey: existingKey,
          };
        });
        setItems(combined);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Gagal memuat bank soal dari server.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [portalCode, examId]);

  const totalPoints = useMemo(
    () => items.reduce((sum, it) => sum + (Number(it.question.points) || 0), 0),
    [items],
  );

  const handleImportWordFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportingWord(true);
    setError(null);
    setNotice(null);
    setWordWarnings([]);
    setPendingImport(null);

    try {
      const parsed = await parseWordDocx(file, examId, schoolLevel);
      setWordWarnings(parsed.warnings);
      if (items.length === 0) {
        setItems(parsed.items);
        setNotice(
          `Berhasil mengimpor ${parsed.items.length} soal dari "${file.name}". Periksa pratinjau lalu klik Simpan Bank Soal.`,
        );
      } else {
        setPendingImport(parsed.items);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membaca file Word (.docx).');
    } finally {
      setImportingWord(false);
      e.target.value = '';
    }
  };

  const applyPendingImport = (mode: 'replace' | 'append') => {
    if (!pendingImport) return;
    if (mode === 'replace') {
      setItems(pendingImport);
      setNotice(`Daftar soal diganti dengan ${pendingImport.length} soal hasil import Word.`);
    } else {
      setItems((prev) => [...prev, ...pendingImport]);
      setNotice(`Berhasil menambahkan ${pendingImport.length} soal baru ke daftar.`);
    }
    setPendingImport(null);
  };

  const handleAddQuestion = (type: CbtQuestionType = 'PG') => {
    setItems((prev) => [...prev, createDefaultQuestion(examId, prev.length, type, schoolLevel)]);
  };

  const handleMoveQuestion = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= items.length) return;
    setItems((prev) => {
      const copy = [...prev];
      const temp = copy[index];
      copy[index] = copy[target];
      copy[target] = temp;
      return copy;
    });
  };

  const handleRemoveQuestion = (index: number) => {
    setItems((prev) => prev.filter((_, i) => i !== index));
  };

  const handleChangeType = (index: number, nextType: CbtQuestionType) => {
    setItems((prev) =>
      prev.map((it, i) => {
        if (i !== index) return it;
        const fresh = createDefaultQuestion(examId, i, nextType, schoolLevel);
        const keepCustomOpts =
          (nextType === 'PG' ||
            nextType === 'MULTI' ||
            (nextType === 'PGK' && schoolLevel === 'SMP')) &&
          it.question.options.length >= 2;

        return {
          question: {
            ...fresh.question,
            id: it.question.id,
            prompt: it.question.prompt,
            stemImages: it.question.stemImages,
            options:
              nextType === 'PG' || nextType === 'PGK' || nextType === 'MULTI' || nextType === 'SA'
                ? keepCustomOpts
                  ? it.question.options
                  : fresh.question.options
                : [],
            statements:
              nextType === 'BS'
                ? it.question.statements.length > 0
                  ? it.question.statements
                  : fresh.question.statements
                : [],
            pairs:
              nextType === 'JODOH'
                ? it.question.pairs.length > 0
                  ? it.question.pairs
                  : fresh.question.pairs
                : [],
          },
          answerKey: fresh.answerKey,
        };
      }),
    );
  };

  const updateItem = (
    index: number,
    updater: (it: ParsedWordQuestion) => ParsedWordQuestion,
  ) => {
    setItems((prev) => prev.map((it, i) => (i === index ? updater(it) : it)));
  };

  const handleUploadStemImage = async (
    index: number,
    e: ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    try {
      const dataUrl = await compressQuestionImageFile(file);
      updateItem(index, (it) => ({
        ...it,
        question: {
          ...it.question,
          stemImages: [...it.question.stemImages, dataUrl].slice(0, 4),
        },
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memproses gambar soal.');
    } finally {
      e.target.value = '';
    }
  };

  const handleUploadOptionImage = async (
    qIndex: number,
    optIndex: number,
    e: ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    try {
      const dataUrl = await compressQuestionImageFile(file);
      updateItem(qIndex, (it) => ({
        ...it,
        question: {
          ...it.question,
          options: it.question.options.map((opt, oi) =>
            oi === optIndex ? { ...opt, imageDataUrl: dataUrl } : opt,
          ),
        },
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memproses gambar opsi.');
    } finally {
      e.target.value = '';
    }
  };

  const handleSaveAll = async () => {
    setError(null);
    setNotice(null);
    setSaving(true);
    try {
      await saveExamQuestionsAndKeys(portalCode, examId, items);
      onSaved(items.length);
      setNotice(`${items.length} soal dan kunci jawaban berhasil disimpan aman ke server.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan bank soal.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-5"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-[#F7F9F8] border border-slate-200 rounded-2xl w-full max-w-5xl max-h-[94vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Modal Header */}
        <div className="bg-white border-b border-slate-200 px-5 py-4 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-emerald-800">
              Bank Soal CBT Native · {portalCode} · Jenjang {schoolLevel}
            </p>
            <h2 className="text-lg font-bold text-slate-900 truncate">
              {examName || 'Mata Pelajaran'}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => downloadSampleWordTemplate(schoolLevel)}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Unduh Template Word ({schoolLevel})</span>
            </button>

            <label className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg text-xs font-semibold text-emerald-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              <span>{importingWord ? 'Membaca .docx...' : 'Import Soal Word (.docx)'}</span>
              <input
                type="file"
                accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                onChange={handleImportWordFile}
                disabled={importingWord}
                className="sr-only"
              />
            </label>

            <button
              type="button"
              onClick={onClose}
              className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 cursor-pointer"
              aria-label="Tutup editor bank soal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {/* Format Hint Strip */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 text-xs text-slate-600 space-y-1.5">
            <p className="font-semibold text-slate-900">
              Format Soal Word (.docx) yang Didukung (Jenjang Aktif: {schoolLevel}):
            </p>
            <p className="leading-relaxed">
              Awali tiap nomor soal dengan penanda tipe:{' '}
              <span className="font-mono text-slate-800">[PG]</span> Pilihan Ganda,{' '}
              <span className="font-mono text-slate-800">[PGK]</span>{' '}
              {schoolLevel === 'SMA'
                ? 'PG Kompleks SMA (Pernyataan 1–4, Kunci: A–E)'
                : 'PG Kompleks SMP / Multi Jawaban (Kunci: A, C)'}
              , <span className="font-mono text-slate-800">[MULTI]</span> Multi Jawaban,{' '}
              <span className="font-mono text-slate-800">[SA]</span> Sebab–Akibat (<span className="font-mono">Kunci: A–E</span>),{' '}
              <span className="font-mono text-slate-800">[BS]</span> Benar/Salah,{' '}
              <span className="font-mono text-slate-800">[JODOH]</span> Menjodohkan,{' '}
              <span className="font-mono text-slate-800">[ISIAN]</span> Isian Singkat, dan{' '}
              <span className="font-mono text-slate-800">[URAIAN]</span> Esai.
            </p>
          </div>

          {error && (
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs sm:text-sm text-rose-900">
              {error}
            </div>
          )}

          {notice && (
            <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs sm:text-sm text-emerald-900 flex items-center gap-2">
              <Check className="w-4 h-4 shrink-0 text-emerald-700" />
              <span>{notice}</span>
            </div>
          )}

          {wordWarnings.length > 0 && (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
              <p className="font-semibold">Catatan Pemeriksaan Import Word:</p>
              <ul className="list-disc pl-5 space-y-0.5">
                {wordWarnings.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          {pendingImport && (
            <div className="p-4 rounded-xl bg-white border border-emerald-300 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs sm:text-sm text-slate-800">
                Ditemukan <strong>{pendingImport.length} soal</strong> dari file Word. Ingin mengganti daftar yang ada atau menambahkannya?
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => applyPendingImport('append')}
                  className="min-h-[36px] px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 text-xs font-semibold rounded-lg cursor-pointer"
                >
                  Tambahkan
                </button>
                <button
                  type="button"
                  onClick={() => applyPendingImport('replace')}
                  className="min-h-[36px] px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg cursor-pointer"
                >
                  Ganti Semua
                </button>
                <button
                  type="button"
                  onClick={() => setPendingImport(null)}
                  className="min-h-[36px] px-2.5 py-1.5 text-xs text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  Batal
                </button>
              </div>
            </div>
          )}

          {loading ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
              Memuat daftar soal dan kunci jawaban...
            </div>
          ) : items.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-4">
              <FileSpreadsheet className="w-10 h-10 text-slate-300 mx-auto" />
              <div className="space-y-1">
                <p className="text-base font-semibold text-slate-900">
                  Belum ada soal untuk {examName}
                </p>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  Klik <strong>Unduh Template Word</strong> untuk melihat contoh lengkap semua tipe soal + gambar, atau klik tombol di bawah untuk membuat soal secara manual.
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleAddQuestion('PG')}
                className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Tambah Soal Pertama</span>
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {items.map((it, qIdx) => {
                const { question: q, answerKey: k } = it;
                return (
                  <div
                    key={q.id}
                    className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4"
                  >
                    {/* Question Card Top Controls */}
                    <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="font-mono text-sm font-bold text-slate-900">
                          No. {qIdx + 1}
                        </span>
                        <select
                          value={q.type}
                          onChange={(e) =>
                            handleChangeType(qIdx, e.target.value as CbtQuestionType)
                          }
                          className="min-h-[34px] px-2.5 py-1 bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold text-slate-800 focus:outline-none focus:border-emerald-700"
                        >
                          {(Object.keys(typeLabels) as CbtQuestionType[]).map((t) => (
                            <option key={t} value={t}>
                              {typeLabels[t]}
                            </option>
                          ))}
                        </select>

                        <label className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                          <span>Skor:</span>
                          <input
                            type="number"
                            min={0}
                            max={1000}
                            step="0.5"
                            value={q.points}
                            onChange={(e) => {
                              const pts = Math.max(0, Number(e.target.value) || 0);
                              updateItem(qIdx, (cur) => ({
                                question: { ...cur.question, points: pts },
                                answerKey: { ...cur.answerKey, points: pts },
                              }));
                            }}
                            className="w-16 min-h-[34px] px-2 py-1 bg-slate-50 border border-slate-200 rounded-lg text-xs font-mono text-slate-900"
                          />
                        </label>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={qIdx === 0}
                          onClick={() => handleMoveQuestion(qIdx, -1)}
                          className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-35 cursor-pointer"
                          title="Geser naik"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={qIdx === items.length - 1}
                          onClick={() => handleMoveQuestion(qIdx, 1)}
                          className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-35 cursor-pointer"
                          title="Geser turun"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveQuestion(qIdx)}
                          className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-md border border-slate-200 text-slate-400 hover:text-rose-700 hover:bg-rose-50 cursor-pointer"
                          title="Hapus soal ini"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Prompt & Stem Images */}
                    <div className="space-y-2.5">
                      <textarea
                        rows={3}
                        value={q.prompt}
                        onChange={(e) =>
                          updateItem(qIdx, (cur) => ({
                            ...cur,
                            question: { ...cur.question, prompt: e.target.value },
                          }))
                        }
                        placeholder="Tuliskan pertanyaan atau stimulus soal..."
                        className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-900 leading-relaxed focus:outline-none focus:border-emerald-700"
                      />

                      <div className="flex flex-wrap items-center gap-3">
                        {q.stemImages.map((src, imgIdx) => (
                          <div
                            key={imgIdx}
                            className="relative group border border-slate-200 rounded-lg bg-slate-50 p-1"
                          >
                            <img
                              src={src}
                              alt={`Gambar soal ${qIdx + 1}-${imgIdx + 1}`}
                              className="h-24 w-auto max-w-[200px] object-contain rounded"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                updateItem(qIdx, (cur) => ({
                                  ...cur,
                                  question: {
                                    ...cur.question,
                                    stemImages: cur.question.stemImages.filter(
                                      (_, idx) => idx !== imgIdx,
                                    ),
                                  },
                                }))
                              }
                              className="absolute -top-2 -right-2 w-6 h-6 rounded-full bg-rose-600 text-white flex items-center justify-center text-xs shadow-xs cursor-pointer"
                              aria-label="Hapus gambar soal"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}

                        {q.stemImages.length < 4 && (
                          <label className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg text-xs font-medium text-slate-700 cursor-pointer">
                            <ImagePlus className="w-3.5 h-3.5" />
                            <span>Tambah Gambar Stimulus</span>
                            <input
                              type="file"
                              accept="image/png,image/jpeg,image/webp"
                              onChange={(e) => handleUploadStemImage(qIdx, e)}
                              className="sr-only"
                            />
                          </label>
                        )}
                      </div>
                    </div>

                    {/* Type-specific Answer & Key Editors */}
                    {(q.type === 'PG' ||
                      q.type === 'PGK' ||
                      q.type === 'MULTI' ||
                      q.type === 'SA') && (() => {
                      const isSingleKey =
                        q.type === 'PG' ||
                        q.type === 'SA' ||
                        (q.type === 'PGK' && schoolLevel === 'SMA');
                      return (
                        <div className="space-y-2.5 pt-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-700">
                              {q.type === 'SA'
                                ? 'Pilihan Jawaban Sebab–Akibat (Centang 1 kunci benar A–E)'
                                : q.type === 'PGK' && schoolLevel === 'SMA'
                                  ? 'Pilihan Jawaban PG Kompleks SMA (Centang 1 kunci benar A–E)'
                                  : isSingleKey
                                    ? 'Pilihan Jawaban (Centang 1 kunci benar)'
                                    : 'Pilihan Multi Jawaban (Centang semua kunci yang benar)'}
                            </span>
                            <div className="flex items-center gap-3">
                              {(q.type === 'SA' || (q.type === 'PGK' && schoolLevel === 'SMA')) && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateItem(qIdx, (cur) => ({
                                      ...cur,
                                      question: {
                                        ...cur.question,
                                        options: (q.type === 'SA' ? SA_OPTIONS : SMA_PGK_OPTIONS).map(
                                          (o) => ({ label: o.label, text: o.text }),
                                        ),
                                      },
                                    }))
                                  }
                                  className="text-xs font-semibold text-slate-600 hover:text-emerald-800 hover:underline cursor-pointer"
                                >
                                  Reset Opsi Standar
                                </button>
                              )}
                              {q.options.length < 6 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateItem(qIdx, (cur) => ({
                                      ...cur,
                                      question: {
                                        ...cur.question,
                                        options: [
                                          ...cur.question.options,
                                          {
                                            label:
                                              OPTION_LETTERS[cur.question.options.length] || 'F',
                                            text: '',
                                          },
                                        ],
                                      },
                                    }))
                                  }
                                  className="text-xs font-semibold text-emerald-800 hover:underline cursor-pointer"
                                >
                                  + Tambah Opsi
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="space-y-2">
                            {q.options.map((opt, optIdx) => {
                              const isChecked = isSingleKey
                                ? k.correctOption === opt.label
                                : (k.correctOptions || []).includes(opt.label);
                              return (
                                <div
                                  key={opt.label}
                                  className={`flex flex-wrap sm:flex-nowrap items-center gap-2.5 p-2 rounded-lg border ${
                                    isChecked
                                      ? 'bg-emerald-50/70 border-emerald-200'
                                      : 'bg-slate-50 border-slate-200'
                                  }`}
                                >
                                  <label className="inline-flex items-center gap-2 shrink-0 cursor-pointer">
                                    <input
                                      type={isSingleKey ? 'radio' : 'checkbox'}
                                      name={isSingleKey ? `pg-key-${q.id}` : undefined}
                                      checked={isChecked}
                                      onChange={() =>
                                        updateItem(qIdx, (cur) => {
                                          if (isSingleKey) {
                                            return {
                                              ...cur,
                                              answerKey: {
                                                ...cur.answerKey,
                                                correctOption: opt.label,
                                                correctOptions: undefined,
                                              },
                                            };
                                          }
                                          const prevSet = new Set(cur.answerKey.correctOptions || []);
                                          if (prevSet.has(opt.label)) prevSet.delete(opt.label);
                                          else prevSet.add(opt.label);
                                          return {
                                            ...cur,
                                            answerKey: {
                                              ...cur.answerKey,
                                              correctOption: undefined,
                                              correctOptions: Array.from(prevSet),
                                            },
                                          };
                                        })
                                      }
                                      className="w-4 h-4 accent-emerald-700 cursor-pointer"
                                    />
                                    <span className="font-mono text-xs font-bold text-slate-900 w-5">
                                      {opt.label}.
                                    </span>
                                  </label>

                                <input
                                  type="text"
                                  value={opt.text}
                                  onChange={(e) =>
                                    updateItem(qIdx, (cur) => ({
                                      ...cur,
                                      question: {
                                        ...cur.question,
                                        options: cur.question.options.map((o, oi) =>
                                          oi === optIdx ? { ...o, text: e.target.value } : o,
                                        ),
                                      },
                                    }))
                                  }
                                  placeholder={`Teks opsi ${opt.label}`}
                                  className="flex-1 min-w-[160px] min-h-[36px] px-3 py-1.5 bg-white border border-slate-200 rounded-md text-xs sm:text-sm text-slate-900 focus:outline-none focus:border-emerald-700"
                                />

                                {opt.imageDataUrl ? (
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <img
                                      src={opt.imageDataUrl}
                                      alt={`Opsi ${opt.label}`}
                                      className="h-9 w-12 object-contain border border-slate-200 rounded bg-white"
                                    />
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateItem(qIdx, (cur) => ({
                                          ...cur,
                                          question: {
                                            ...cur.question,
                                            options: cur.question.options.map((o, oi) =>
                                              oi === optIdx ? { ...o, imageDataUrl: undefined } : o,
                                            ),
                                          },
                                        }))
                                      }
                                      className="text-xs text-rose-700 hover:underline cursor-pointer"
                                    >
                                      Hapus
                                    </button>
                                  </div>
                                ) : (
                                  <label className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 bg-white hover:bg-slate-100 border border-slate-200 rounded-md text-[11px] text-slate-600 cursor-pointer shrink-0">
                                    <ImagePlus className="w-3.5 h-3.5" />
                                    <span className="hidden sm:inline">Gambar</span>
                                    <input
                                      type="file"
                                      accept="image/png,image/jpeg,image/webp"
                                      onChange={(e) => handleUploadOptionImage(qIdx, optIdx, e)}
                                      className="sr-only"
                                    />
                                  </label>
                                )}

                                {q.options.length > 2 && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateItem(qIdx, (cur) => {
                                        const nextOpts = cur.question.options
                                          .filter((_, oi) => oi !== optIdx)
                                          .map((o, oi) => ({
                                            ...o,
                                            label: OPTION_LETTERS[oi] || o.label,
                                          }));
                                        return {
                                          ...cur,
                                          question: { ...cur.question, options: nextOpts },
                                        };
                                      })
                                    }
                                    className="text-slate-400 hover:text-rose-700 p-1 cursor-pointer"
                                    title="Hapus opsi"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })()}

                    {q.type === 'BS' && (
                      <div className="space-y-2.5 pt-1">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-slate-700">
                            Daftar Pernyataan & Kunci (Benar / Salah)
                          </span>
                          {q.statements.length < 10 && (
                            <button
                              type="button"
                              onClick={() =>
                                updateItem(qIdx, (cur) => ({
                                  question: {
                                    ...cur.question,
                                    statements: [
                                      ...cur.question.statements,
                                      { id: `s_${cur.question.statements.length + 1}`, text: '' },
                                    ],
                                  },
                                  answerKey: {
                                    ...cur.answerKey,
                                    correctStatements: [
                                      ...(cur.answerKey.correctStatements || []),
                                      'B',
                                    ],
                                  },
                                }))
                              }
                              className="text-xs font-semibold text-emerald-800 hover:underline cursor-pointer"
                            >
                              + Tambah Pernyataan
                            </button>
                          )}
                        </div>

                        <div className="space-y-2">
                          {q.statements.map((st, sIdx) => {
                            const ans = k.correctStatements?.[sIdx] || 'B';
                            return (
                              <div
                                key={st.id}
                                className="flex flex-wrap sm:flex-nowrap items-center gap-2.5 p-2 bg-slate-50 border border-slate-200 rounded-lg"
                              >
                                <span className="font-mono text-xs text-slate-500 w-5">
                                  {sIdx + 1}.
                                </span>
                                <input
                                  type="text"
                                  value={st.text}
                                  onChange={(e) =>
                                    updateItem(qIdx, (cur) => ({
                                      ...cur,
                                      question: {
                                        ...cur.question,
                                        statements: cur.question.statements.map((item, idx) =>
                                          idx === sIdx ? { ...item, text: e.target.value } : item,
                                        ),
                                      },
                                    }))
                                  }
                                  placeholder={`Pernyataan ${sIdx + 1}`}
                                  className="flex-1 min-w-[180px] min-h-[36px] px-3 py-1.5 bg-white border border-slate-200 rounded-md text-xs sm:text-sm text-slate-900"
                                />
                                <div className="inline-flex rounded-md border border-slate-200 bg-white overflow-hidden shrink-0">
                                  {(['B', 'S'] as const).map((flag) => (
                                    <button
                                      key={flag}
                                      type="button"
                                      onClick={() =>
                                        updateItem(qIdx, (cur) => {
                                          const arr = [...(cur.answerKey.correctStatements || [])];
                                          arr[sIdx] = flag;
                                          return {
                                            ...cur,
                                            answerKey: {
                                              ...cur.answerKey,
                                              correctStatements: arr,
                                            },
                                          };
                                        })
                                      }
                                      className={`px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                                        ans === flag
                                          ? flag === 'B'
                                            ? 'bg-emerald-700 text-white'
                                            : 'bg-rose-700 text-white'
                                          : 'text-slate-600 hover:bg-slate-50'
                                      }`}
                                    >
                                      {flag === 'B' ? 'Benar' : 'Salah'}
                                    </button>
                                  ))}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {q.type === 'JODOH' && (
                      <div className="space-y-2.5 pt-1">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-slate-700">
                            Pasangan Menjodohkan (Kiri = Soal, Kanan = Kunci Pasangan)
                          </span>
                          {q.pairs.length < 10 && (
                            <button
                              type="button"
                              onClick={() =>
                                updateItem(qIdx, (cur) => {
                                  const newId = `p_${Date.now().toString(36)}_${cur.question.pairs.length + 1}`;
                                  return {
                                    question: {
                                      ...cur.question,
                                      pairs: [
                                        ...cur.question.pairs,
                                        { id: newId, left: '', right: '' },
                                      ],
                                    },
                                    answerKey: {
                                      ...cur.answerKey,
                                      correctPairs: {
                                        ...(cur.answerKey.correctPairs || {}),
                                        [newId]: '',
                                      },
                                    },
                                  };
                                })
                              }
                              className="text-xs font-semibold text-emerald-800 hover:underline cursor-pointer"
                            >
                              + Tambah Pasangan
                            </button>
                          )}
                        </div>

                        <div className="space-y-2">
                          {q.pairs.map((pr, pIdx) => (
                            <div
                              key={pr.id}
                              className="flex items-center gap-2 p-2 bg-slate-50 border border-slate-200 rounded-lg"
                            >
                              <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <input
                                  type="text"
                                  value={pr.left}
                                  onChange={(e) =>
                                    updateItem(qIdx, (cur) => ({
                                      ...cur,
                                      question: {
                                        ...cur.question,
                                        pairs: cur.question.pairs.map((item, idx) =>
                                          idx === pIdx ? { ...item, left: e.target.value } : item,
                                        ),
                                      },
                                    }))
                                  }
                                  placeholder={`Pernyataan Kiri ${pIdx + 1}`}
                                  className="min-h-[36px] px-3 py-1.5 bg-white border border-slate-200 rounded-md text-xs sm:text-sm text-slate-900"
                                />
                                <input
                                  type="text"
                                  value={pr.right}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    updateItem(qIdx, (cur) => {
                                      const nextPairs = cur.question.pairs.map((item, idx) =>
                                        idx === pIdx ? { ...item, right: val } : item,
                                      );
                                      const nextMap: Record<string, string> = {};
                                      nextPairs.forEach((p) => {
                                        nextMap[p.id] = p.right;
                                      });
                                      return {
                                        question: { ...cur.question, pairs: nextPairs },
                                        answerKey: { ...cur.answerKey, correctPairs: nextMap },
                                      };
                                    });
                                  }}
                                  placeholder={`Pasangan Benar ${pIdx + 1}`}
                                  className="min-h-[36px] px-3 py-1.5 bg-white border border-slate-200 rounded-md text-xs sm:text-sm text-slate-900"
                                />
                              </div>
                              {q.pairs.length > 2 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateItem(qIdx, (cur) => {
                                      const nextPairs = cur.question.pairs.filter((_, idx) => idx !== pIdx);
                                      const nextMap: Record<string, string> = {};
                                      nextPairs.forEach((p) => {
                                        nextMap[p.id] = p.right;
                                      });
                                      return {
                                        question: { ...cur.question, pairs: nextPairs },
                                        answerKey: { ...cur.answerKey, correctPairs: nextMap },
                                      };
                                    })
                                  }
                                  className="text-slate-400 hover:text-rose-700 p-1 cursor-pointer shrink-0"
                                  title="Hapus pasangan"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {(q.type === 'ISIAN' || q.type === 'URAIAN') && (
                      <div className="space-y-1.5 pt-1">
                        <label className="block text-xs font-semibold text-slate-700">
                          {q.type === 'ISIAN'
                            ? 'Kunci Jawaban Singkat (pisahkan alternatif jawaban dengan tanda |, misal: 115 | seratus lima belas)'
                            : 'Pedoman Penskoran / Kunci Referensi Esai (Opsional — dinilai guru di tab Rekap Nilai)'}
                        </label>
                        <input
                          type="text"
                          value={k.correctText || ''}
                          onChange={(e) =>
                            updateItem(qIdx, (cur) => ({
                              ...cur,
                              answerKey: { ...cur.answerKey, correctText: e.target.value },
                            }))
                          }
                          placeholder={
                            q.type === 'ISIAN'
                              ? 'contoh: Jakarta | DKI Jakarta'
                              : 'Tuliskan poin-poin jawaban yang diharapkan...'
                          }
                          className="w-full min-h-[38px] px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs sm:text-sm text-slate-900"
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="bg-white border-t border-slate-200 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleAddQuestion('PG')}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold rounded-lg cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Tambah Soal</span>
            </button>
            <span className="text-xs text-slate-500 font-mono tabular-nums">
              {items.length} soal · Total {totalPoints} poin
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] px-4 py-2 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-semibold rounded-lg cursor-pointer"
            >
              Tutup
            </button>
            <button
              type="button"
              disabled={saving || loading}
              onClick={handleSaveAll}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-5 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-400 text-white text-xs sm:text-sm font-semibold rounded-lg cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>{saving ? 'Menyimpan...' : 'Simpan Bank Soal'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
