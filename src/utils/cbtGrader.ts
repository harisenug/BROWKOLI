import type {
  CbtAnswerKeyDoc,
  CbtAnswerKeyEntry,
  CbtQuestion,
  CbtQuestionType,
  CbtStudentAnswerValue,
  CbtSubmission,
  SchoolLevel,
} from '../types';

export interface QuestionGradeResult {
  earned: number;
  maxPoints: number;
  status: 'correct' | 'partial' | 'wrong' | 'ungraded';
}

export function isComplexSingleChoice(
  type: CbtQuestionType,
  key: CbtAnswerKeyEntry | undefined,
  schoolLevel: SchoolLevel = 'SMP',
): boolean {
  if (type === 'PG' || type === 'SA') return true;
  if (type === 'PGK') {
    if (key?.correctOptions && key.correctOptions.length > 0 && !key.correctOption) {
      return false;
    }
    return schoolLevel === 'SMA' || Boolean(key?.correctOption);
  }
  return false;
}

export function gradeQuestion(
  q: CbtQuestion,
  key: CbtAnswerKeyEntry | undefined,
  answer: CbtStudentAnswerValue | undefined,
  manualScore: number | undefined,
  schoolLevel: SchoolLevel = 'SMP',
): QuestionGradeResult {
  const maxPoints = key?.points ?? q.points ?? 1;
  if (!key) {
    return { earned: 0, maxPoints, status: 'ungraded' };
  }

  if (q.type === 'URAIAN') {
    if (typeof manualScore === 'number' && !Number.isNaN(manualScore)) {
      const clamped = Math.min(maxPoints, Math.max(0, manualScore));
      const status =
        clamped >= maxPoints ? 'correct' : clamped > 0 ? 'partial' : 'wrong';
      return { earned: clamped, maxPoints, status };
    }
    return { earned: 0, maxPoints, status: 'ungraded' };
  }

  if (!answer) {
    return { earned: 0, maxPoints, status: 'wrong' };
  }

  if (isComplexSingleChoice(q.type, key, schoolLevel)) {
    const picked = (answer.selectedOption || '').trim().toUpperCase();
    const expected = (key.correctOption || '').trim().toUpperCase();
    if (!expected) return { earned: 0, maxPoints, status: 'ungraded' };
    const ok = picked === expected;
    return {
      earned: ok ? maxPoints : 0,
      maxPoints,
      status: ok ? 'correct' : 'wrong',
    };
  }

  if (q.type === 'PGK' || q.type === 'MULTI') {
    const expectedSet = new Set(
      (key.correctOptions || []).map((s) => s.trim().toUpperCase()),
    );
    if (expectedSet.size === 0) return { earned: 0, maxPoints, status: 'ungraded' };
    const pickedList = Array.from(
      new Set((answer.selectedOptions || []).map((s) => s.trim().toUpperCase())),
    );
    let correctHits = 0;
    let wrongHits = 0;
    pickedList.forEach((p) => {
      if (expectedSet.has(p)) correctHits += 1;
      else wrongHits += 1;
    });
    const rawRatio = Math.max(0, (correctHits - wrongHits * 0.5) / expectedSet.size);
    const earned = Math.round(rawRatio * maxPoints * 100) / 100;
    const status =
      correctHits === expectedSet.size && wrongHits === 0
        ? 'correct'
        : earned > 0
          ? 'partial'
          : 'wrong';
    return { earned, maxPoints, status };
  }

  if (q.type === 'BS') {
    const expected = key.correctStatements || [];
    if (expected.length === 0 || q.statements.length === 0) {
      return { earned: 0, maxPoints, status: 'ungraded' };
    }
    let hits = 0;
    q.statements.forEach((st, idx) => {
      const picked = answer.statementChoices?.[st.id];
      if (picked && picked === expected[idx]) {
        hits += 1;
      }
    });
    const earned = Math.round((hits / expected.length) * maxPoints * 100) / 100;
    const status =
      hits === expected.length ? 'correct' : hits > 0 ? 'partial' : 'wrong';
    return { earned, maxPoints, status };
  }

  if (q.type === 'JODOH') {
    const expectedMap = key.correctPairs || {};
    const pairIds = Object.keys(expectedMap);
    if (pairIds.length === 0) return { earned: 0, maxPoints, status: 'ungraded' };
    let hits = 0;
    pairIds.forEach((pid) => {
      if (answer.pairMatches?.[pid] === expectedMap[pid]) {
        hits += 1;
      }
    });
    const earned = Math.round((hits / pairIds.length) * maxPoints * 100) / 100;
    const status =
      hits === pairIds.length ? 'correct' : hits > 0 ? 'partial' : 'wrong';
    return { earned, maxPoints, status };
  }

  if (q.type === 'ISIAN') {
    const accepted = (key.correctText || '')
      .split('|')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (accepted.length === 0) return { earned: 0, maxPoints, status: 'ungraded' };
    const given = (answer.textAnswer || '').trim().toLowerCase();
    const ok = accepted.includes(given);
    return {
      earned: ok ? maxPoints : 0,
      maxPoints,
      status: ok ? 'correct' : 'wrong',
    };
  }

  return { earned: 0, maxPoints, status: 'ungraded' };
}

export interface SubmissionScoreSummary {
  totalEarned: number;
  totalMax: number;
  percentageScore: number;
  hasUngradedEssay: boolean;
  perQuestion: Record<string, QuestionGradeResult>;
}

export function gradeSubmission(
  questions: CbtQuestion[],
  keyDoc: CbtAnswerKeyDoc | null,
  submission: CbtSubmission,
  schoolLevel: SchoolLevel = 'SMP',
): SubmissionScoreSummary {
  let totalEarned = 0;
  let totalMax = 0;
  let hasUngradedEssay = false;
  const perQuestion: Record<string, QuestionGradeResult> = {};

  for (const q of questions) {
    const key = keyDoc?.keys?.[q.id];
    const res = gradeQuestion(
      q,
      key,
      submission.answers?.[q.id],
      submission.manualScores?.[q.id],
      schoolLevel,
    );
    perQuestion[q.id] = res;
    totalEarned += res.earned;
    totalMax += res.maxPoints;
    if (q.type === 'URAIAN' && res.status === 'ungraded') {
      hasUngradedEssay = true;
    }
  }

  totalEarned = Math.round(totalEarned * 100) / 100;
  totalMax = Math.round(totalMax * 100) / 100;
  const percentageScore =
    totalMax > 0 ? Math.round((totalEarned / totalMax) * 1000) / 10 : 0;

  return {
    totalEarned,
    totalMax,
    percentageScore,
    hasUngradedEssay,
    perQuestion,
  };
}

function csvCell(val: string | number): string {
  const s = String(val ?? '').replace(/"/g, '""');
  return `"${s}"`;
}

export function exportSubmissionsToCsv(
  examName: string,
  questions: CbtQuestion[],
  keyDoc: CbtAnswerKeyDoc | null,
  submissions: CbtSubmission[],
  schoolLevel: SchoolLevel = 'SMP',
): void {
  const headers = [
    'No',
    'Nama Siswa',
    'Kelas',
    'No. Peserta / NIS / Absen',
    'Nilai (0-100)',
    'Poin Diperoleh',
    'Poin Maksimal',
    'Durasi (detik)',
    'Pelanggaran',
    'Perangkat',
    ...questions.map((q, idx) => `No.${idx + 1} [${q.type}]`),
  ];

  const rows = submissions.map((sub, i) => {
    const summary = gradeSubmission(questions, keyDoc, sub, schoolLevel);
    return [
      i + 1,
      sub.studentName,
      sub.studentClass || '-',
      sub.studentNumber || '-',
      summary.percentageScore,
      summary.totalEarned,
      summary.totalMax,
      sub.elapsedSeconds,
      sub.violationCount,
      sub.deviceType === 'mobile' ? 'HP' : 'PC',
      ...questions.map((q) => {
        const res = summary.perQuestion[q.id];
        return res ? `${res.earned}/${res.maxPoints}` : '0';
      }),
    ]
      .map(csvCell)
      .join(',');
  });

  const csvContent = '\uFEFF' + [headers.map(csvCell).join(','), ...rows].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Rekap_Nilai_${examName.replace(/[^a-zA-Z0-9_-]+/g, '_')}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
