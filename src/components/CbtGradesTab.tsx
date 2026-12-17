import { Fragment, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FileSpreadsheet,
  Save,
  Trash2,
} from 'lucide-react';
import {
  deleteCbtSubmission,
  loadExamAnswerKeys,
  loadExamQuestions,
  saveSubmissionManualScores,
  subscribePortalSubmissions,
} from '../services/portalService';
import type {
  CbtAnswerKeyDoc,
  CbtQuestion,
  CbtSubmission,
  ExamLink,
  SchoolLevel,
} from '../types';
import {
  exportSubmissionsToCsv,
  gradeSubmission,
  isComplexSingleChoice,
} from '../utils/cbtGrader';
import { formatDuration } from '../utils/examUtils';

interface CbtGradesTabProps {
  portalCode: string;
  schoolLevel: SchoolLevel;
  links: ExamLink[];
}

export function CbtGradesTab({ portalCode, schoolLevel, links }: CbtGradesTabProps) {
  const cbtLinks = useMemo(
    () => links.filter((l) => l.mode === 'cbt'),
    [links],
  );

  const [selectedExamId, setSelectedExamId] = useState<string>(
    cbtLinks[0]?.id || '',
  );
  const [submissions, setSubmissions] = useState<CbtSubmission[]>([]);
  const [questions, setQuestions] = useState<CbtQuestion[]>([]);
  const [keyDoc, setKeyDoc] = useState<CbtAnswerKeyDoc | null>(null);
  const [loadingBank, setLoadingBank] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchText, setSearchText] = useState('');
  const [expandedSubId, setExpandedSubId] = useState<string | null>(null);
  const [draftManualScores, setDraftManualScores] = useState<Record<string, Record<string, string>>>({});
  const [savingSubId, setSavingSubId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (cbtLinks.length > 0 && !cbtLinks.some((l) => l.id === selectedExamId)) {
      setSelectedExamId(cbtLinks[0].id);
    }
  }, [cbtLinks, selectedExamId]);

  useEffect(() => {
    setError(null);
    const unsub = subscribePortalSubmissions(
      portalCode,
      (list) => setSubmissions(list),
      (err) => setError(err.message),
    );
    return unsub;
  }, [portalCode]);

  useEffect(() => {
    if (!selectedExamId) {
      setQuestions([]);
      setKeyDoc(null);
      return;
    }
    let active = true;
    setLoadingBank(true);
    Promise.all([
      loadExamQuestions(portalCode, selectedExamId),
      loadExamAnswerKeys(portalCode, selectedExamId),
    ])
      .then(([qs, kd]) => {
        if (!active) return;
        setQuestions(qs);
        setKeyDoc(kd);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Gagal memuat kunci jawaban.');
      })
      .finally(() => {
        if (active) setLoadingBank(false);
      });
    return () => {
      active = false;
    };
  }, [portalCode, selectedExamId]);

  const selectedExamName =
    cbtLinks.find((l) => l.id === selectedExamId)?.name || selectedExamId || 'CBT';

  const filteredSubmissions = useMemo(() => {
    return submissions.filter((s) => {
      if (selectedExamId && s.examId !== selectedExamId) return false;
      if (searchText.trim()) {
        const q = searchText.toLowerCase();
        return (
          s.studentName.toLowerCase().includes(q) ||
          s.studentClass.toLowerCase().includes(q) ||
          (s.studentNumber || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [submissions, selectedExamId, searchText]);

  const gradedList = useMemo(() => {
    return filteredSubmissions.map((sub) => ({
      sub,
      summary: gradeSubmission(questions, keyDoc, sub, schoolLevel),
    }));
  }, [filteredSubmissions, questions, keyDoc, schoolLevel]);

  const stats = useMemo(() => {
    const count = gradedList.length;
    if (count === 0) return { count: 0, avg: 0, needManual: 0 };
    const totalPct = gradedList.reduce((acc, item) => acc + item.summary.percentageScore, 0);
    const needManual = gradedList.filter((item) => item.summary.hasUngradedEssay).length;
    return {
      count,
      avg: Math.round((totalPct / count) * 10) / 10,
      needManual,
    };
  }, [gradedList]);

  const handleManualInputChange = (subId: string, qId: string, raw: string) => {
    setDraftManualScores((prev) => ({
      ...prev,
      [subId]: {
        ...(prev[subId] || {}),
        [qId]: raw,
      },
    }));
  };

  const handleSaveManualScore = async (sub: CbtSubmission) => {
    if (!sub.id) return;
    setSavingSubId(sub.id);
    setNotice(null);
    setError(null);
    try {
      const merged: Record<string, number> = { ...(sub.manualScores || {}) };
      const drafts = draftManualScores[sub.id] || {};
      Object.entries(drafts).forEach(([qId, valStr]) => {
        const trimmed = valStr.trim();
        if (trimmed === '') return;
        const parsed = Number(trimmed.replace(',', '.'));
        if (!Number.isNaN(parsed) && parsed >= 0) {
          merged[qId] = parsed;
        }
      });
      await saveSubmissionManualScores(portalCode, sub.id, merged);
      setNotice(`Skor uraian untuk "${sub.studentName}" berhasil disimpan.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan skor manual.');
    } finally {
      setSavingSubId(null);
    }
  };

  if (cbtLinks.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
        <FileSpreadsheet className="w-9 h-9 text-slate-300 mx-auto" />
        <h2 className="text-base font-semibold text-slate-900">
          Belum Ada Mata Pelajaran Mode CBT Native
        </h2>
        <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
          Untuk menggunakan koreksi otomatis dan Rekap Nilai langsung di BROWKOLI, ubah salah satu baris soal di tab <strong>Pengaturan & Jadwal</strong> menjadi <strong>CBT Native (Import Word)</strong>.
        </p>
      </div>
    );
  }

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            Rekap Nilai & Koreksi CBT — {portalCode}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Pilihan ganda, kompleks, benar/salah, menjodohkan, dan isian dikoreksi otomatis sesuai kunci bank soal.
          </p>
        </div>

        <button
          type="button"
          disabled={filteredSubmissions.length === 0 || questions.length === 0}
          onClick={() =>
            exportSubmissionsToCsv(selectedExamName, questions, keyDoc, filteredSubmissions, schoolLevel)
          }
          className="min-h-[38px] inline-flex items-center gap-1.5 px-4 py-1.5 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Unduh Excel (.csv)</span>
        </button>
      </div>

      {/* Subject & Search Filter */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <select
          value={selectedExamId}
          onChange={(e) => {
            setSelectedExamId(e.target.value);
            setExpandedSubId(null);
          }}
          className="min-h-[40px] px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm font-medium text-slate-900 focus:outline-none focus:border-emerald-700"
        >
          {cbtLinks.map((l) => (
            <option key={l.id} value={l.id}>
              Mapel: {l.name}
            </option>
          ))}
        </select>

        <input
          type="search"
          value={searchText}
          onChange={(e) => setSearchText(e.target.value)}
          placeholder="Cari nama, kelas, atau no. peserta..."
          className="min-h-[40px] px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs sm:text-sm text-slate-900 focus:outline-none focus:border-emerald-700"
        />
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-3 gap-4 py-3 px-4 bg-slate-50 border border-slate-200 rounded-xl text-xs">
        <div>
          <span className="text-slate-500 block">Siswa Mengumpulkan</span>
          <span className="text-lg font-bold text-slate-900 font-mono tabular-nums">
            {stats.count}
          </span>
        </div>
        <div>
          <span className="text-slate-500 block">Rata-Rata Nilai</span>
          <span className="text-lg font-bold text-emerald-700 font-mono tabular-nums">
            {stats.avg}
          </span>
        </div>
        <div>
          <span className="text-slate-500 block">Menunggu Skor Esai</span>
          <span
            className={`text-lg font-bold font-mono tabular-nums ${
              stats.needManual > 0 ? 'text-amber-700' : 'text-slate-700'
            }`}
          >
            {stats.needManual}
          </span>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
          {error}
        </div>
      )}

      {notice && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
          <span>{notice}</span>
        </div>
      )}

      {loadingBank ? (
        <div className="py-10 text-center text-xs text-slate-500">
          Memuat bank soal & kunci jawaban...
        </div>
      ) : gradedList.length === 0 ? (
        <div className="py-12 text-center space-y-2">
          <FileSpreadsheet className="w-8 h-8 text-slate-300 mx-auto" />
          <p className="text-sm font-medium text-slate-700">
            Belum ada kiriman jawaban untuk {selectedExamName}
          </p>
          <p className="text-xs text-slate-500">
            Setelah siswa menyelesaikan ujian CBT dan menekan tombol Kumpulkan, nilainya langsung muncul di sini.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                <th className="py-2.5 pr-4">Siswa</th>
                <th className="py-2.5 px-3 text-right">Skor Poin</th>
                <th className="py-2.5 px-3 text-right">Nilai (0–100)</th>
                <th className="py-2.5 px-3 text-right">Durasi</th>
                <th className="py-2.5 px-3 text-right">Pelanggaran</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 pl-3 text-right">Detail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {gradedList.map(({ sub, summary }) => {
                const subId = sub.id || sub.sessionId;
                const isExpanded = expandedSubId === subId;
                return (
                  <Fragment key={subId}>
                    <tr className="hover:bg-slate-50/80">
                      <td className="py-3 pr-4">
                        <div className="font-semibold text-slate-900">{sub.studentName}</div>
                        <div className="text-slate-500">
                          {sub.studentClass || '-'}
                          {sub.studentNumber ? ` · No. ${sub.studentNumber}` : ''} ·{' '}
                          {sub.deviceType === 'mobile' ? 'HP' : 'PC'}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                        {summary.totalEarned}/{summary.totalMax}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums font-bold text-slate-900 text-sm">
                        {summary.percentageScore}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-600">
                        {formatDuration(sub.elapsedSeconds || 0)}
                      </td>
                      <td
                        className={`py-3 px-3 text-right font-mono tabular-nums ${
                          sub.violationCount > 0 ? 'text-rose-700 font-semibold' : 'text-slate-600'
                        }`}
                      >
                        {sub.violationCount || 0}x
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        {summary.hasUngradedEssay ? (
                          <span className="text-amber-700 font-semibold">Perlu Skor Uraian</span>
                        ) : (
                          <span className="text-emerald-700 font-semibold">Selesai Dikoreksi</span>
                        )}
                      </td>
                      <td className="py-3 pl-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setExpandedSubId(isExpanded ? null : subId)}
                            className="min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-800 font-medium rounded-md cursor-pointer"
                          >
                            <span>{isExpanded ? 'Tutup' : 'Koreksi'}</span>
                            {isExpanded ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                          </button>
                          {sub.id && (
                            <button
                              type="button"
                              onClick={() => sub.id && deleteCbtSubmission(portalCode, sub.id)}
                              className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-md text-slate-400 hover:text-rose-700 hover:bg-rose-50 cursor-pointer"
                              title="Hapus kiriman jawaban ini"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>

                    {isExpanded && (
                      <tr key={`${subId}-detail`} className="bg-slate-50/70">
                        <td colSpan={7} className="p-4">
                          <div className="space-y-3">
                            {questions.map((q, qIdx) => {
                              const ans = sub.answers?.[q.id];
                              const key = keyDoc?.keys?.[q.id];
                              const res = summary.perQuestion[q.id];
                              const draftVal =
                                draftManualScores[subId]?.[q.id] ??
                                (sub.manualScores?.[q.id] !== undefined
                                  ? String(sub.manualScores[q.id])
                                  : '');

                              const isSingle = isComplexSingleChoice(q.type, key, schoolLevel);
                              let studentDisplay = 'Tidak dijawab';
                              if (isSingle && ans?.selectedOption) {
                                studentDisplay = ans.selectedOption;
                              } else if ((q.type === 'PGK' || q.type === 'MULTI') && ans?.selectedOptions?.length) {
                                studentDisplay = ans.selectedOptions.join(', ');
                              } else if (q.type === 'BS' && ans?.statementChoices) {
                                studentDisplay = q.statements
                                  .map((st, idx) => `${idx + 1}:${ans.statementChoices?.[st.id] || '-'}`)
                                  .join(' · ');
                              } else if (q.type === 'JODOH' && ans?.pairMatches) {
                                studentDisplay = q.pairs
                                  .map((pr) => `${pr.left} -> ${ans.pairMatches?.[pr.id] || '-'}`)
                                  .join(' | ');
                              } else if ((q.type === 'ISIAN' || q.type === 'URAIAN') && ans?.textAnswer) {
                                studentDisplay = ans.textAnswer;
                              }

                              let keyDisplay = '-';
                              if (isSingle) keyDisplay = key?.correctOption || '-';
                              else if (q.type === 'PGK' || q.type === 'MULTI') {
                                keyDisplay = (key?.correctOptions || []).join(', ');
                              } else if (q.type === 'BS') {
                                keyDisplay = (key?.correctStatements || [])
                                  .map((v, i) => `${i + 1}:${v}`)
                                  .join(' · ');
                              } else if (q.type === 'JODOH') {
                                keyDisplay = q.pairs
                                  .map((pr) => `${pr.left} -> ${key?.correctPairs?.[pr.id] || pr.right}`)
                                  .join(' | ');
                              } else {
                                keyDisplay = key?.correctText || '-';
                              }

                              return (
                                <div
                                  key={q.id}
                                  className="p-3 bg-white border border-slate-200 rounded-lg space-y-1.5"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="font-semibold text-slate-900">
                                      No. {qIdx + 1} [{q.type}] — {q.prompt.slice(0, 90)}
                                      {q.prompt.length > 90 ? '...' : ''}
                                    </span>
                                    <span
                                      className={`font-mono font-semibold tabular-nums ${
                                        res?.status === 'correct'
                                          ? 'text-emerald-700'
                                          : res?.status === 'partial'
                                            ? 'text-amber-700'
                                            : res?.status === 'ungraded'
                                              ? 'text-slate-500'
                                              : 'text-rose-700'
                                      }`}
                                    >
                                      {res ? `${res.earned}/${res.maxPoints} poin` : '-'}
                                    </span>
                                  </div>

                                  <div className="text-slate-700">
                                    <span className="font-medium text-slate-500">Jawaban Siswa: </span>
                                    <span>{studentDisplay}</span>
                                  </div>

                                  <div className="text-slate-600">
                                    <span className="font-medium text-slate-500">Kunci / Referensi: </span>
                                    <span>{keyDisplay}</span>
                                  </div>

                                  {q.type === 'URAIAN' && (
                                    <div className="pt-1 flex items-center gap-2">
                                      <label className="text-slate-700 font-medium">
                                        Beri Skor Uraian (maks {q.points}):
                                      </label>
                                      <input
                                        type="number"
                                        min={0}
                                        max={q.points}
                                        step="0.5"
                                        value={draftVal}
                                        onChange={(e) =>
                                          handleManualInputChange(subId, q.id, e.target.value)
                                        }
                                        className="w-20 min-h-[32px] px-2 py-1 bg-slate-50 border border-slate-200 rounded text-xs font-mono text-slate-900"
                                      />
                                    </div>
                                  )}
                                </div>
                              );
                            })}

                            {questions.some((q) => q.type === 'URAIAN') && (
                              <div className="flex justify-end pt-1">
                                <button
                                  type="button"
                                  disabled={savingSubId === sub.id}
                                  onClick={() => handleSaveManualScore(sub)}
                                  className="min-h-[36px] inline-flex items-center gap-1.5 px-4 py-1.5 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-400 text-white text-xs font-semibold rounded-lg cursor-pointer"
                                >
                                  <Save className="w-3.5 h-3.5" />
                                  <span>
                                    {savingSubId === sub.id ? 'Menyimpan...' : 'Simpan Skor Uraian'}
                                  </span>
                                </button>
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
