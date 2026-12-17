import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BellOff,
  CheckCircle2,
  Clock,
  Flag,
  LayoutGrid,
  Lock,
  Maximize2,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  loadExamQuestions,
  logExamEvent,
  submitCbtExam,
  subscribeSingleStudentSession,
  updateStudentSessionState,
} from '../services/portalService';
import {
  DEFAULT_CBT_SETTINGS,
  MULTI_ANSWER_INSTRUCTION,
  SA_INSTRUCTION,
  SA_OPTIONS,
  SMA_PGK_INSTRUCTION,
  SMA_PGK_OPTIONS,
  type AssessmentPortal,
  type CbtQuestion,
  type CbtQuestionType,
  type CbtStudentAnswerValue,
  type ExamLink,
  type SchoolLevel,
  type StudentSession,
} from '../types';
import {
  detectDeviceType,
  evaluateScheduleAccess,
  formatDuration,
  hashProctorPin,
} from '../utils/examUtils';

interface CbtExamRunnerProps {
  portal: AssessmentPortal;
  link: ExamLink;
  session: StudentSession;
  deviceToken: string;
  onCompleteAndReturn: (linkId: string) => void;
  onExitWithoutComplete: () => void;
  onForceResetReturn: () => void;
}

const DEFAULT_CREST_URL = '/src/assets/images/default_school_crest_1797224328607.jpg';
const DISPLAY_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

function getTypeDisplayName(type: CbtQuestionType, schoolLevel: SchoolLevel): string {
  switch (type) {
    case 'PG':
      return 'Pilihan Ganda';
    case 'PGK':
      return schoolLevel === 'SMA' ? 'PG Kompleks (SMA)' : 'PG Kompleks (Multi Jawaban)';
    case 'MULTI':
      return 'Multi Jawaban';
    case 'SA':
      return 'Sebab–Akibat';
    case 'BS':
      return 'Benar / Salah';
    case 'JODOH':
      return 'Menjodohkan';
    case 'ISIAN':
      return 'Isian Singkat';
    case 'URAIAN':
      return 'Uraian / Esai';
  }
}

function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function seededShuffle<T>(arr: T[], seedStr: string): T[] {
  const copy = [...arr];
  let seed = hashSeed(seedStr) || 1;
  const nextRand = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(nextRand() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

function isQuestionAnswered(
  q: CbtQuestion,
  ans: CbtStudentAnswerValue | undefined,
  schoolLevel: SchoolLevel,
): boolean {
  if (!ans) return false;
  if (q.type === 'PG' || q.type === 'SA') return Boolean(ans.selectedOption);
  if (q.type === 'PGK') {
    if (schoolLevel === 'SMA') {
      return Boolean(ans.selectedOption || (ans.selectedOptions && ans.selectedOptions.length > 0));
    }
    return Boolean(ans.selectedOptions && ans.selectedOptions.length > 0);
  }
  if (q.type === 'MULTI') return Boolean(ans.selectedOptions && ans.selectedOptions.length > 0);
  if (q.type === 'BS') {
    const pickedCount = Object.keys(ans.statementChoices || {}).length;
    return q.statements.length > 0 && pickedCount >= q.statements.length;
  }
  if (q.type === 'JODOH') {
    const matchedCount = Object.values(ans.pairMatches || {}).filter(Boolean).length;
    return q.pairs.length > 0 && matchedCount >= q.pairs.length;
  }
  return Boolean(ans.textAnswer && ans.textAnswer.trim().length > 0);
}

export function CbtExamRunner({
  portal,
  link,
  session,
  deviceToken,
  onCompleteAndReturn,
  onExitWithoutComplete,
  onForceResetReturn,
}: CbtExamRunnerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const cbtConfig = link.cbtSettings || DEFAULT_CBT_SETTINGS;
  const draftStorageKey = `browkoli_cbt_draft_${portal.code}_${session.sessionId}_${link.id}`;

  const [questions, setQuestions] = useState<CbtQuestion[]>([]);
  const [loadingQuestions, setLoadingQuestions] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, CbtStudentAnswerValue>>(() => {
    try {
      const saved = localStorage.getItem(draftStorageKey);
      return saved ? (JSON.parse(saved) as Record<string, CbtStudentAnswerValue>) : {};
    } catch {
      return {};
    }
  });
  const [flaggedIds, setFlaggedIds] = useState<Record<string, boolean>>({});
  const [showMobileNav, setShowMobileNav] = useState(false);

  // Timer & anti-cheat state
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [violationCount, setViolationCount] = useState(session.violationCount || 0);
  const [briefNoticeCount, setBriefNoticeCount] = useState(0);
  const [warningModal, setWarningModal] = useState<{
    kind: 'brief' | 'violation';
    message: string;
  } | null>(null);
  const [isLocked, setIsLocked] = useState(session.status === 'locked');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showFinishConfirm, setShowFinishConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [scheduleClosedNotice, setScheduleClosedNotice] = useState<string | null>(null);

  // Unlock states
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [cooldownLeft, setCooldownLeft] = useState(
    session.status === 'locked' && !portal.antiCheat.proctorPinHash ? 15 : 0,
  );

  const deviceType = detectDeviceType();
  const awayStartRef = useRef<number | null>(null);
  const awayEscalationTimerRef = useRef<number | null>(null);
  const awayAlreadyEscalatedRef = useRef(false);
  const violationCountRef = useRef(session.violationCount || 0);
  const briefCountRef = useRef(0);
  const isLockedRef = useRef(session.status === 'locked');
  const lastBlurCheckTimerRef = useRef<number | null>(null);
  const autoSubmittedRef = useRef(false);
  const answersRef = useRef(answers);
  const elapsedRef = useRef(elapsedSeconds);

  useEffect(() => {
    answersRef.current = answers;
    try {
      localStorage.setItem(draftStorageKey, JSON.stringify(answers));
    } catch {
      // Ignore storage quota errors
    }
  }, [answers, draftStorageKey]);

  useEffect(() => {
    elapsedRef.current = elapsedSeconds;
  }, [elapsedSeconds]);

  useEffect(() => {
    violationCountRef.current = violationCount;
  }, [violationCount]);

  useEffect(() => {
    isLockedRef.current = isLocked;
  }, [isLocked]);

  const schoolLevel: SchoolLevel = portal.schoolLevel || 'SMP';
  const studentNumber = session.studentNumber || '';

  // Load questions and apply deterministic per-student shuffle if enabled
  useEffect(() => {
    let active = true;
    setLoadingQuestions(true);
    setLoadError(null);
    loadExamQuestions(portal.code, link.id)
      .then((raw) => {
        if (!active) return;
        let ordered = [...raw];
        if (cbtConfig.shuffleQuestions) {
          ordered = seededShuffle(ordered, `${session.sessionId}:${link.id}:q`);
        }
        if (cbtConfig.shuffleOptions) {
          ordered = ordered.map((q) => {
            const shouldShuffleOpts =
              q.type === 'PG' ||
              q.type === 'MULTI' ||
              (q.type === 'PGK' && schoolLevel !== 'SMA');
            if (shouldShuffleOpts && q.options.length > 1) {
              return {
                ...q,
                options: seededShuffle(q.options, `${session.sessionId}:${q.id}:opt`),
              };
            }
            return q;
          });
        }
        setQuestions(ordered);
        setCurrentIndex(0);
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(err instanceof Error ? err.message : 'Gagal memuat soal CBT dari server.');
      })
      .finally(() => {
        if (active) setLoadingQuestions(false);
      });
    return () => {
      active = false;
    };
  }, [
    portal.code,
    link.id,
    session.sessionId,
    cbtConfig.shuffleQuestions,
    cbtConfig.shuffleOptions,
    schoolLevel,
  ]);

  // Precompute shuffled right-hand options for JODOH questions
  const jodohRightChoices = useMemo(() => {
    const map: Record<string, string[]> = {};
    questions.forEach((q) => {
      if (q.type === 'JODOH' && q.pairs.length > 0) {
        const rights =
          q.matchOptions && q.matchOptions.length > 0
            ? Array.from(new Set(q.matchOptions.filter(Boolean)))
            : Array.from(new Set(q.pairs.map((p) => p.right).filter(Boolean)));
        map[q.id] = seededShuffle(rights, `${session.sessionId}:${q.id}:jodoh`);
      }
    });
    return map;
  }, [questions, session.sessionId]);

  // Log exam start once
  useEffect(() => {
    logExamEvent(portal.code, {
      studentName: session.studentName,
      studentClass: session.studentClass,
      studentNumber,
      subjectName: link.name,
      eventType: 'start',
      detail: `Membuka CBT ${link.name}`,
      violationCount: violationCountRef.current,
      deviceType,
    });

    updateStudentSessionState(portal.code, session.sessionId, deviceToken, {
      status: isLockedRef.current ? 'locked' : 'in_exam',
      currentSubjectName: link.name,
      studentNumber,
      completedLinkIds: session.completedLinkIds,
      violationCount: violationCountRef.current,
      loginCount: session.loginCount,
      lastDetail: `Sedang mengerjakan CBT ${link.name}`,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [portal.code, session.sessionId, link.name]);

  // Listen for teacher Reset Login
  useEffect(() => {
    const unsub = subscribeSingleStudentSession(
      portal.code,
      session.sessionId,
      (latest) => {
        if (!latest || latest.status === 'reset' || latest.activeDeviceToken === '') {
          onForceResetReturn();
        }
      },
    );
    return unsub;
  }, [portal.code, session.sessionId, onForceResetReturn]);

  // Schedule check
  useEffect(() => {
    if (!portal.schedule?.enabled) return;
    const id = window.setInterval(() => {
      const check = evaluateScheduleAccess(portal.schedule, new Date());
      if (!check.allowed) {
        setScheduleClosedNotice(check.reason);
      }
    }, 15000);
    return () => window.clearInterval(id);
  }, [portal.schedule]);

  // Timer
  useEffect(() => {
    const id = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const totalDurationSeconds = (cbtConfig.durationMinutes || 0) * 60;
  const remainingSeconds =
    totalDurationSeconds > 0 ? Math.max(0, totalDurationSeconds - elapsedSeconds) : null;

  const submitFinalAnswers = useCallback(
    async (isTimeoutAuto = false) => {
      if (submitting) return;
      setSubmitting(true);
      setSubmitError(null);
      try {
        await submitCbtExam(portal.code, {
          examId: link.id,
          examName: link.name,
          sessionId: session.sessionId,
          studentName: session.studentName,
          studentClass: session.studentClass,
          studentNumber,
          answers: answersRef.current,
          elapsedSeconds: elapsedRef.current,
          violationCount: violationCountRef.current,
          deviceType,
        });

        const nextCompleted = session.completedLinkIds.includes(link.id)
          ? session.completedLinkIds
          : [...session.completedLinkIds, link.id];

        await logExamEvent(portal.code, {
          studentName: session.studentName,
          studentClass: session.studentClass,
          studentNumber,
          subjectName: link.name,
          eventType: 'completed',
          detail: isTimeoutAuto
            ? `Waktu habis — CBT ${link.name} dikumpulkan otomatis (${formatDuration(elapsedRef.current)})`
            : `Mengumpulkan CBT ${link.name} dalam ${formatDuration(elapsedRef.current)}`,
          violationCount: violationCountRef.current,
          deviceType,
        });

        await updateStudentSessionState(portal.code, session.sessionId, deviceToken, {
          status: 'online',
          currentSubjectName: '',
          studentNumber,
          completedLinkIds: nextCompleted,
          violationCount: violationCountRef.current,
          loginCount: session.loginCount,
          lastDetail: `Menyelesaikan CBT ${link.name}`,
        });

        try {
          localStorage.removeItem(draftStorageKey);
        } catch {
          // Ignore
        }

        onCompleteAndReturn(link.id);
      } catch (err) {
        setSubmitError(
          err instanceof Error
            ? err.message
            : 'Gagal mengirim jawaban. Periksa koneksi internet dan coba tekan Kumpulkan lagi.',
        );
        setSubmitting(false);
      }
    },
    [
      submitting,
      portal.code,
      link.id,
      link.name,
      session.sessionId,
      session.studentName,
      session.studentClass,
      studentNumber,
      session.completedLinkIds,
      session.loginCount,
      deviceType,
      deviceToken,
      draftStorageKey,
      onCompleteAndReturn,
    ],
  );

  // Auto-submit when countdown hits 0
  useEffect(() => {
    if (
      remainingSeconds !== null &&
      remainingSeconds === 0 &&
      !loadingQuestions &&
      questions.length > 0 &&
      !autoSubmittedRef.current
    ) {
      autoSubmittedRef.current = true;
      submitFinalAnswers(true);
    }
  }, [remainingSeconds, loadingQuestions, questions.length, submitFinalAnswers]);

  // Cooldown timer when locked without PIN
  useEffect(() => {
    if (!isLocked || portal.antiCheat.proctorPinHash || cooldownLeft <= 0) return;
    const id = window.setInterval(() => {
      setCooldownLeft((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [isLocked, portal.antiCheat.proctorPinHash, cooldownLeft]);

  const requestEnterFullscreen = useCallback(async () => {
    if (!portal.antiCheat.requireFullscreen) return;
    try {
      const el = containerRef.current || document.documentElement;
      if (!document.fullscreenElement && el.requestFullscreen) {
        await el.requestFullscreen();
      }
    } catch {
      // Blocked on some mobile browsers
    }
  }, [portal.antiCheat.requireFullscreen]);

  useEffect(() => {
    if (portal.antiCheat.requireFullscreen && deviceType === 'desktop') {
      requestEnterFullscreen();
    }
    const handleFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange);
      if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
    };
  }, [portal.antiCheat.requireFullscreen, deviceType, requestEnterFullscreen]);

  const recordViolation = useCallback(
    (reason: string) => {
      if (isLockedRef.current) return;
      const nextCount = violationCountRef.current + 1;
      violationCountRef.current = nextCount;
      setViolationCount(nextCount);

      const hitMax = nextCount >= portal.antiCheat.maxViolations;
      if (hitMax) {
        isLockedRef.current = true;
        setIsLocked(true);
        setWarningModal(null);
        if (!portal.antiCheat.proctorPinHash) {
          setCooldownLeft(15);
        }
        logExamEvent(portal.code, {
          studentName: session.studentName,
          studentClass: session.studentClass,
          studentNumber,
          subjectName: link.name,
          eventType: 'locked',
          detail: `Terkunci otomatis (${nextCount}/${portal.antiCheat.maxViolations}): ${reason}`,
          violationCount: nextCount,
          deviceType,
        });
        updateStudentSessionState(portal.code, session.sessionId, deviceToken, {
          status: 'locked',
          currentSubjectName: link.name,
          studentNumber,
          completedLinkIds: session.completedLinkIds,
          violationCount: nextCount,
          loginCount: session.loginCount,
          lastDetail: `Terkunci: ${reason}`,
        });
      } else {
        setWarningModal({
          kind: 'violation',
          message: `${reason}. Sisa kesempatan sebelum terkunci: ${
            portal.antiCheat.maxViolations - nextCount
          } kali.`,
        });
        logExamEvent(portal.code, {
          studentName: session.studentName,
          studentClass: session.studentClass,
          studentNumber,
          subjectName: link.name,
          eventType: 'violation',
          detail: reason,
          violationCount: nextCount,
          deviceType,
        });
        updateStudentSessionState(portal.code, session.sessionId, deviceToken, {
          status: 'in_exam',
          currentSubjectName: link.name,
          studentNumber,
          completedLinkIds: session.completedLinkIds,
          violationCount: nextCount,
          loginCount: session.loginCount,
          lastDetail: reason,
        });
      }
    },
    [
      portal.code,
      portal.antiCheat.maxViolations,
      portal.antiCheat.proctorPinHash,
      session.studentName,
      session.studentClass,
      studentNumber,
      session.sessionId,
      session.completedLinkIds,
      session.loginCount,
      deviceToken,
      link.name,
      deviceType,
    ],
  );

  const startAwayTracking = useCallback(
    (reason: string) => {
      if (isLockedRef.current || awayStartRef.current !== null) return;
      awayStartRef.current = Date.now();
      awayAlreadyEscalatedRef.current = false;

      const graceMs = portal.antiCheat.mobileGraceSeconds * 1000;
      if (graceMs <= 0) {
        awayAlreadyEscalatedRef.current = true;
        recordViolation(reason);
        return;
      }

      awayEscalationTimerRef.current = window.setTimeout(() => {
        if (awayStartRef.current !== null && !awayAlreadyEscalatedRef.current) {
          awayAlreadyEscalatedRef.current = true;
          recordViolation(
            `${reason} (keluar melebihi toleransi ${portal.antiCheat.mobileGraceSeconds} detik)`,
          );
        }
      }, graceMs);
    },
    [portal.antiCheat.mobileGraceSeconds, recordViolation],
  );

  const finishAwayTracking = useCallback(() => {
    if (awayStartRef.current === null) return;
    const elapsedMs = Date.now() - awayStartRef.current;
    awayStartRef.current = null;

    if (awayEscalationTimerRef.current !== null) {
      window.clearTimeout(awayEscalationTimerRef.current);
      awayEscalationTimerRef.current = null;
    }

    if (!awayAlreadyEscalatedRef.current && !isLockedRef.current) {
      const nextBrief = briefCountRef.current + 1;
      briefCountRef.current = nextBrief;
      setBriefNoticeCount(nextBrief);
      const secs = Math.max(1, Math.round(elapsedMs / 1000));

      if (nextBrief > 3) {
        recordViolation(`Terlalu sering keluar layar singkat (${nextBrief} kali gangguan)`);
      } else {
        setWarningModal({
          kind: 'brief',
          message: `Terdeteksi layar sempat keluar selama ~${secs} detik. Jika disebabkan oleh pop-up notifikasi HP, segera aktifkan Mode Jangan Ganggu (DND) / Silent agar tidak dihitung sebagai pelanggaran.`,
        });
        logExamEvent(portal.code, {
          studentName: session.studentName,
          studentClass: session.studentClass,
          studentNumber,
          subjectName: link.name,
          eventType: 'brief_interruption',
          detail: `Gangguan singkat ~${secs} dtk (kemungkinan pop-up notifikasi HP)`,
          violationCount: violationCountRef.current,
          deviceType,
        });
      }
    }
  }, [
    portal.code,
    session.studentName,
    session.studentClass,
    studentNumber,
    link.name,
    deviceType,
    recordViolation,
  ]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.hidden) {
        startAwayTracking('Terdeteksi berpindah tab / membuka aplikasi lain');
      } else {
        finishAwayTracking();
      }
    };

    const handleWindowBlur = () => {
      if (lastBlurCheckTimerRef.current !== null) {
        window.clearTimeout(lastBlurCheckTimerRef.current);
      }
      lastBlurCheckTimerRef.current = window.setTimeout(() => {
        if (document.hidden) {
          startAwayTracking('Terdeteksi berpindah tab / aplikasi');
          return;
        }
        if (!document.hasFocus()) {
          startAwayTracking('Fokus keluar dari jendela browser ujian');
        }
      }, 100);
    };

    const handleWindowFocus = () => {
      if (lastBlurCheckTimerRef.current !== null) {
        window.clearTimeout(lastBlurCheckTimerRef.current);
      }
      finishAwayTracking();
    };

    const handleContextMenu = (e: MouseEvent) => {
      if (portal.antiCheat.blockCopyPaste) e.preventDefault();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!portal.antiCheat.blockCopyPaste) return;
      const key = e.key.toLowerCase();
      const isMod = e.ctrlKey || e.metaKey;
      if (
        e.key === 'F12' ||
        (isMod && e.shiftKey && (key === 'i' || key === 'j' || key === 'c')) ||
        (isMod && (key === 'c' || key === 'v' || key === 'x' || key === 'u'))
      ) {
        e.preventDefault();
      }
    };

    const handleClipboard = (e: ClipboardEvent) => {
      if (portal.antiCheat.blockCopyPaste) e.preventDefault();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('focus', handleWindowFocus);
    document.addEventListener('contextmenu', handleContextMenu);
    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('copy', handleClipboard);
    document.addEventListener('cut', handleClipboard);
    document.addEventListener('paste', handleClipboard);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('focus', handleWindowFocus);
      document.removeEventListener('contextmenu', handleContextMenu);
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('copy', handleClipboard);
      document.removeEventListener('cut', handleClipboard);
      document.removeEventListener('paste', handleClipboard);
      if (awayEscalationTimerRef.current !== null) {
        window.clearTimeout(awayEscalationTimerRef.current);
      }
      if (lastBlurCheckTimerRef.current !== null) {
        window.clearTimeout(lastBlurCheckTimerRef.current);
      }
    };
  }, [portal.antiCheat.blockCopyPaste, startAwayTracking, finishAwayTracking]);

  const handleUnlockWithPin = async (e: FormEvent) => {
    e.preventDefault();
    setPinError(null);
    if (!portal.antiCheat.proctorPinHash) {
      if (cooldownLeft > 0) return;
      isLockedRef.current = false;
      violationCountRef.current = Math.max(0, portal.antiCheat.maxViolations - 1);
      setViolationCount(violationCountRef.current);
      setIsLocked(false);
      await updateStudentSessionState(portal.code, session.sessionId, deviceToken, {
        status: 'in_exam',
        currentSubjectName: link.name,
        completedLinkIds: session.completedLinkIds,
        violationCount: violationCountRef.current,
        loginCount: session.loginCount,
        lastDetail: `Melanjutkan CBT ${link.name} setelah cooldown`,
      });
      return;
    }

    const enteredHash = await hashProctorPin(pinInput, portal.code);
    if (enteredHash !== portal.antiCheat.proctorPinHash) {
      setPinError('PIN Pengawas salah. Minta bantuan guru/pengawas ujian.');
      return;
    }

    setPinInput('');
    isLockedRef.current = false;
    violationCountRef.current = 0;
    setViolationCount(0);
    setIsLocked(false);
    await updateStudentSessionState(portal.code, session.sessionId, deviceToken, {
      status: 'in_exam',
      currentSubjectName: link.name,
      completedLinkIds: session.completedLinkIds,
      violationCount: 0,
      loginCount: session.loginCount,
      lastDetail: `Dibuka pengawas dengan PIN pada CBT ${link.name}`,
    });
  };

  const handleExitBackToMenu = async () => {
    await updateStudentSessionState(portal.code, session.sessionId, deviceToken, {
      status: isLockedRef.current ? 'locked' : 'online',
      currentSubjectName: '',
      completedLinkIds: session.completedLinkIds,
      violationCount: violationCountRef.current,
      loginCount: session.loginCount,
      lastDetail: `Kembali ke menu dari CBT ${link.name}`,
    });
    onExitWithoutComplete();
  };

  const currentQuestion = questions[currentIndex] || null;
  const currentAnswer = currentQuestion ? answers[currentQuestion.id] : undefined;

  const answeredCount = useMemo(
    () => questions.filter((q) => isQuestionAnswered(q, answers[q.id], schoolLevel)).length,
    [questions, answers, schoolLevel],
  );
  const flaggedCount = useMemo(
    () => questions.filter((q) => Boolean(flaggedIds[q.id])).length,
    [questions, flaggedIds],
  );

  const setQuestionAnswer = (
    questionId: string,
    updater: (prev: CbtStudentAnswerValue | undefined) => CbtStudentAnswerValue,
  ) => {
    setAnswers((prev) => ({
      ...prev,
      [questionId]: updater(prev[questionId]),
    }));
  };

  const timerDisplay =
    remainingSeconds !== null ? formatDuration(remainingSeconds) : formatDuration(elapsedSeconds);

  const isCurrentPgkSma =
    currentQuestion?.type === 'PGK' && schoolLevel === 'SMA';
  const isCurrentMulti =
    currentQuestion?.type === 'MULTI' ||
    (currentQuestion?.type === 'PGK' && schoolLevel !== 'SMA');

  return (
    <div
      ref={containerRef}
      className="fixed inset-0 z-40 bg-[#F7F9F8] flex flex-col overflow-hidden"
    >
      {/* Compact Sticky Header (56px) */}
      <header className="h-14 shrink-0 bg-white border-b border-slate-200 px-3 sm:px-5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <img
            src={portal.schoolLogoDataUrl || DEFAULT_CREST_URL}
            alt={portal.schoolName}
            referrerPolicy="no-referrer"
            className="w-7 h-7 rounded-md object-contain bg-slate-50 border border-slate-200 shrink-0"
          />
          <div className="min-w-0">
            <p className="text-xs sm:text-sm font-semibold text-slate-900 truncate">
              {link.name}
            </p>
            <p className="text-[11px] text-slate-500 truncate">
              {session.studentName}
              {session.studentClass ? ` · ${session.studentClass}` : ''}
              {studentNumber ? ` · No. ${studentNumber}` : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          <div className="hidden md:flex items-center gap-2 text-xs text-slate-600">
            <span className="inline-flex items-center gap-1 text-emerald-800 font-medium">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Terlindungi</span>
            </span>
            <span aria-hidden="true">·</span>
            <span
              className={`font-mono tabular-nums font-semibold ${
                remainingSeconds !== null && remainingSeconds <= 300
                  ? 'text-rose-700'
                  : 'text-slate-900'
              }`}
            >
              {remainingSeconds !== null ? `Sisa ${timerDisplay}` : timerDisplay}
            </span>
            <span aria-hidden="true">·</span>
            <span
              className={`font-mono tabular-nums ${
                violationCount > 0 ? 'text-rose-700 font-semibold' : 'text-slate-600'
              }`}
            >
              Pelanggaran {violationCount}/{portal.antiCheat.maxViolations}
            </span>
          </div>

          <div className="flex md:hidden items-center gap-1.5 text-[11px] font-mono tabular-nums text-slate-700">
            <span
              className={
                remainingSeconds !== null && remainingSeconds <= 300
                  ? 'text-rose-700 font-bold'
                  : 'font-semibold'
              }
            >
              {timerDisplay}
            </span>
            <span aria-hidden="true">·</span>
            <span className={violationCount > 0 ? 'text-rose-700 font-semibold' : ''}>
              {violationCount}/{portal.antiCheat.maxViolations}
            </span>
          </div>

          {portal.antiCheat.requireFullscreen && !isFullscreen && deviceType === 'desktop' && (
            <button
              type="button"
              onClick={requestEnterFullscreen}
              className="min-h-[36px] inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              title="Masuk Layar Penuh"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Layar Penuh</span>
            </button>
          )}

          <button
            type="button"
            disabled={loadingQuestions || questions.length === 0}
            onClick={() => setShowFinishConfirm(true)}
            className="min-h-[36px] inline-flex items-center gap-1.5 px-3 sm:px-4 py-1.5 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>Kumpulkan</span>
          </button>
        </div>
      </header>

      {scheduleClosedNotice && (
        <div className="bg-rose-50 border-b border-rose-200 px-4 py-2 text-xs text-rose-900 flex items-center justify-center gap-2 shrink-0">
          <Clock className="w-3.5 h-3.5 shrink-0 text-rose-700" />
          <span>
            Waktu jadwal akses ujian telah berakhir. Segera tekan tombol Kumpulkan untuk menyimpan jawaban Anda.
          </span>
        </div>
      )}

      {/* Main CBT Workspace */}
      <div className="flex-1 flex overflow-hidden">
        <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
          {loadingQuestions ? (
            <div className="max-w-3xl mx-auto bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-2">
              <p className="text-sm font-semibold text-slate-900">
                Memuat lembar soal CBT {link.name}...
              </p>
              <p className="text-xs text-slate-500">
                Mohon tunggu sebentar, tetap berada di layar ini.
              </p>
            </div>
          ) : loadError ? (
            <div className="max-w-xl mx-auto bg-white border border-rose-200 rounded-2xl p-6 text-center space-y-4">
              <p className="text-sm font-semibold text-rose-800">{loadError}</p>
              <button
                type="button"
                onClick={handleExitBackToMenu}
                className="min-h-[40px] px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold rounded-lg cursor-pointer"
              >
                Kembali ke Menu Utama
              </button>
            </div>
          ) : questions.length === 0 ? (
            <div className="max-w-xl mx-auto bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-4">
              <p className="text-base font-semibold text-slate-900">
                Soal belum diunggah oleh guru
              </p>
              <p className="text-xs text-slate-500 leading-relaxed">
                Bank soal untuk mata pelajaran "{link.name}" masih kosong. Silakan kembali ke menu utama dan laporkan ke pengawas.
              </p>
              <button
                type="button"
                onClick={handleExitBackToMenu}
                className="min-h-[40px] px-4 py-2 bg-emerald-700 text-white text-xs font-semibold rounded-lg cursor-pointer"
              >
                Kembali ke Menu Utama
              </button>
            </div>
          ) : (
            currentQuestion && (
              <div className="max-w-3xl mx-auto space-y-5 pb-20 lg:pb-6">
                {/* Question Card */}
                <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-7 space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className="font-mono text-sm font-bold text-slate-900">
                        Soal {currentIndex + 1} / {questions.length}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-emerald-800">
                        {getTypeDisplayName(currentQuestion.type, schoolLevel)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">Bobot {currentQuestion.points} poin</span>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        setFlaggedIds((prev) => ({
                          ...prev,
                          [currentQuestion.id]: !prev[currentQuestion.id],
                        }))
                      }
                      className={`min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                        flaggedIds[currentQuestion.id]
                          ? 'bg-amber-50 border-amber-300 text-amber-900'
                          : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-600'
                      }`}
                    >
                      <Flag className="w-3.5 h-3.5" />
                      <span>{flaggedIds[currentQuestion.id] ? 'Ditandai Ragu' : 'Ragu-Ragu'}</span>
                    </button>
                  </div>

                  {/* Special Instructions Above Question Stem (with clear spacing before prompt) */}
                  {isCurrentPgkSma && (
                    <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2 mb-5">
                      <p className="text-sm font-semibold text-slate-900">
                        {SMA_PGK_INSTRUCTION}
                      </p>
                      <ul className="space-y-1 text-sm text-slate-700 leading-relaxed">
                        {SMA_PGK_OPTIONS.map((opt) => (
                          <li key={opt.label}>
                            <span className="font-mono font-bold text-slate-900 mr-1.5">
                              {opt.label}.
                            </span>
                            {opt.text}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {isCurrentMulti && (
                    <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl mb-5">
                      <p className="text-sm font-medium text-slate-800">
                        {MULTI_ANSWER_INSTRUCTION}
                      </p>
                    </div>
                  )}

                  {currentQuestion.type === 'SA' && (
                    <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2 mb-5">
                      <p className="text-sm font-semibold text-slate-900">
                        {SA_INSTRUCTION}
                      </p>
                      <ul className="space-y-1 text-sm text-slate-700 leading-relaxed">
                        {SA_OPTIONS.map((opt) => (
                          <li key={opt.label}>
                            <span className="font-mono font-bold text-slate-900 mr-1.5">
                              {opt.label}.
                            </span>
                            {opt.text}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Stimulus Images */}
                  {currentQuestion.stemImages.length > 0 && (
                    <div className="flex flex-wrap gap-3">
                      {currentQuestion.stemImages.map((src, idx) => (
                        <img
                          key={idx}
                          src={src}
                          alt={`Gambar stimulus soal ${currentIndex + 1}`}
                          className="max-h-72 w-auto rounded-lg border border-slate-200 bg-slate-50 object-contain"
                        />
                      ))}
                    </div>
                  )}

                  {/* Question Prompt (Standardized text-base matching answer text) */}
                  <div className="text-base text-slate-900 leading-relaxed whitespace-pre-line font-normal">
                    {currentQuestion.prompt}
                  </div>

                  {/* Type-specific Answer Area */}
                  {(currentQuestion.type === 'PG' ||
                    isCurrentPgkSma ||
                    currentQuestion.type === 'SA') && (() => {
                    const effectiveOptions =
                      currentQuestion.options.length > 0
                        ? currentQuestion.options
                        : currentQuestion.type === 'SA'
                          ? SA_OPTIONS.map((o) => ({ label: o.label, text: o.text, imageDataUrl: undefined }))
                          : isCurrentPgkSma
                            ? SMA_PGK_OPTIONS.map((o) => ({ label: o.label, text: o.text, imageDataUrl: undefined }))
                            : [];
                    const preserveFixedLabels = isCurrentPgkSma || currentQuestion.type === 'SA';

                    return (
                      <div className="space-y-2.5 pt-1">
                        {effectiveOptions.map((opt, oi) => {
                          const selected = currentAnswer?.selectedOption === opt.label;
                          const displayLetter = preserveFixedLabels
                            ? opt.label
                            : DISPLAY_LETTERS[oi] || opt.label;
                          return (
                            <button
                              key={opt.label}
                              type="button"
                              onClick={() =>
                                setQuestionAnswer(currentQuestion.id, () => ({
                                  selectedOption: opt.label,
                                }))
                              }
                              className={`w-full min-h-[48px] text-left p-3.5 rounded-xl border flex items-start gap-3 transition-colors cursor-pointer ${
                                selected
                                  ? 'bg-emerald-50/80 border-emerald-700 text-slate-900'
                                  : 'bg-slate-50/60 hover:bg-slate-100/80 border-slate-200 text-slate-800'
                              }`}
                            >
                              <span
                                className={`w-7 h-7 rounded-lg font-mono text-xs font-bold flex items-center justify-center shrink-0 border ${
                                  selected
                                    ? 'bg-emerald-700 border-emerald-700 text-white'
                                    : 'bg-white border-slate-300 text-slate-700'
                                }`}
                              >
                                {displayLetter}
                              </span>
                              <div className="flex-1 space-y-2 pt-0.5">
                                {opt.text && (
                                  <p className="text-base leading-relaxed">{opt.text}</p>
                                )}
                                {opt.imageDataUrl && (
                                  <img
                                    src={opt.imageDataUrl}
                                    alt={`Gambar opsi ${displayLetter}`}
                                    className="max-h-40 w-auto rounded border border-slate-200 bg-white object-contain"
                                  />
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    );
                  })()}

                  {isCurrentMulti && (
                    <div className="space-y-2.5 pt-1">
                      {currentQuestion.options.map((opt, oi) => {
                        const selectedList = currentAnswer?.selectedOptions || [];
                        const selected = selectedList.includes(opt.label);
                        const displayLetter = DISPLAY_LETTERS[oi] || opt.label;
                        return (
                          <button
                            key={opt.label}
                            type="button"
                            onClick={() =>
                              setQuestionAnswer(currentQuestion.id, (prev) => {
                                const set = new Set(prev?.selectedOptions || []);
                                if (set.has(opt.label)) set.delete(opt.label);
                                else set.add(opt.label);
                                return { selectedOptions: Array.from(set) };
                              })
                            }
                            className={`w-full min-h-[48px] text-left p-3.5 rounded-xl border flex items-start gap-3 transition-colors cursor-pointer ${
                              selected
                                ? 'bg-emerald-50/80 border-emerald-700 text-slate-900'
                                : 'bg-slate-50/60 hover:bg-slate-100/80 border-slate-200 text-slate-800'
                            }`}
                          >
                            <span
                              className={`w-6 h-6 rounded border font-mono text-xs font-bold flex items-center justify-center shrink-0 mt-0.5 ${
                                selected
                                  ? 'bg-emerald-700 border-emerald-700 text-white'
                                  : 'bg-white border-slate-300 text-slate-600'
                              }`}
                            >
                              {selected ? '✓' : displayLetter}
                            </span>
                            <div className="flex-1 space-y-2">
                              {opt.text && (
                                <p className="text-base leading-relaxed">{opt.text}</p>
                              )}
                              {opt.imageDataUrl && (
                                <img
                                  src={opt.imageDataUrl}
                                  alt={`Gambar opsi ${displayLetter}`}
                                  className="max-h-40 w-auto rounded border border-slate-200 bg-white object-contain"
                                />
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {currentQuestion.type === 'BS' && (
                    <div className="space-y-2.5 pt-1">
                      <p className="text-sm font-medium text-slate-600">
                        Tentukan Benar atau Salah untuk setiap pernyataan di bawah ini:
                      </p>
                      <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
                        {currentQuestion.statements.map((st, idx) => {
                          const choice = currentAnswer?.statementChoices?.[st.id];
                          return (
                            <div
                              key={st.id}
                              className="p-3.5 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                            >
                              <p className="text-base text-slate-800 leading-relaxed flex-1">
                                <span className="font-mono text-xs text-slate-400 mr-2">
                                  {idx + 1}.
                                </span>
                                {st.text}
                              </p>
                              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 shrink-0 self-end sm:self-center">
                                {(['B', 'S'] as const).map((flag) => (
                                  <button
                                    key={flag}
                                    type="button"
                                    onClick={() =>
                                      setQuestionAnswer(currentQuestion.id, (prev) => ({
                                        statementChoices: {
                                          ...(prev?.statementChoices || {}),
                                          [st.id]: flag,
                                        },
                                      }))
                                    }
                                    className={`min-h-[36px] px-4 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                                      choice === flag
                                        ? flag === 'B'
                                          ? 'bg-emerald-700 text-white'
                                          : 'bg-rose-700 text-white'
                                        : 'text-slate-600 hover:text-slate-900'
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

                  {currentQuestion.type === 'JODOH' && (
                    <div className="space-y-2.5 pt-1">
                      <p className="text-sm font-medium text-slate-600">
                        Pilih pasangan yang paling tepat untuk setiap pernyataan di sebelah kiri:
                      </p>
                      <div className="space-y-2.5">
                        {currentQuestion.pairs.map((pr, idx) => {
                          const selectedRight = currentAnswer?.pairMatches?.[pr.id] || '';
                          const rightList = jodohRightChoices[currentQuestion.id] || [];
                          return (
                            <div
                              key={pr.id}
                              className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-12 gap-3 items-center"
                            >
                              <div className="sm:col-span-6 text-base text-slate-900 font-normal leading-relaxed">
                                <span className="font-mono text-xs text-slate-400 mr-2">
                                  {idx + 1}.
                                </span>
                                {pr.left}
                              </div>
                              <div className="sm:col-span-6">
                                <select
                                  value={selectedRight}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setQuestionAnswer(currentQuestion.id, (prev) => ({
                                      pairMatches: {
                                        ...(prev?.pairMatches || {}),
                                        [pr.id]: val,
                                      },
                                    }));
                                  }}
                                  className="w-full min-h-[42px] px-3 py-2 bg-white border border-slate-200 rounded-lg text-base text-slate-900 focus:outline-none focus:border-emerald-700"
                                >
                                  <option value="">-- Pilih Pasangan --</option>
                                  {rightList.map((rOpt) => (
                                    <option key={rOpt} value={rOpt}>
                                      {rOpt}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {currentQuestion.type === 'ISIAN' && (
                    <div className="space-y-2 pt-1">
                      <label className="block text-sm font-medium text-slate-600">
                        Ketik jawaban singkat Anda pada kolom di bawah ini:
                      </label>
                      <input
                        type="text"
                        value={currentAnswer?.textAnswer || ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          setQuestionAnswer(currentQuestion.id, () => ({ textAnswer: val }));
                        }}
                        placeholder="Ketik jawaban singkat..."
                        className="w-full min-h-[46px] px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-base text-slate-900 leading-relaxed focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700"
                      />
                    </div>
                  )}

                  {currentQuestion.type === 'URAIAN' && (
                    <div className="space-y-2 pt-1">
                      <label className="block text-sm font-medium text-slate-600">
                        Tuliskan jawaban uraian Anda secara lengkap dan jelas:
                      </label>
                      <textarea
                        rows={5}
                        value={currentAnswer?.textAnswer || ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          setQuestionAnswer(currentQuestion.id, () => ({ textAnswer: val }));
                        }}
                        placeholder="Tuliskan penjelasan jawaban Anda di sini..."
                        className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-base text-slate-900 leading-relaxed focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700"
                      />
                    </div>
                  )}
                </div>

                {/* Desktop Prev / Next Bar */}
                <div className="hidden lg:flex items-center justify-between gap-4">
                  <button
                    type="button"
                    disabled={currentIndex === 0}
                    onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
                    className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2 bg-white hover:bg-slate-50 disabled:opacity-40 border border-slate-200 text-slate-800 text-sm font-semibold rounded-xl cursor-pointer"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    <span>Soal Sebelumnya</span>
                  </button>

                  {currentIndex < questions.length - 1 ? (
                    <button
                      type="button"
                      onClick={() =>
                        setCurrentIndex((i) => Math.min(questions.length - 1, i + 1))
                      }
                      className="min-h-[44px] inline-flex items-center gap-2 px-6 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold rounded-xl cursor-pointer"
                    >
                      <span>Soal Berikutnya</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setShowFinishConfirm(true)}
                      className="min-h-[44px] inline-flex items-center gap-2 px-6 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold rounded-xl cursor-pointer"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Selesai & Kumpulkan</span>
                    </button>
                  )}
                </div>
              </div>
            )
          )}
        </main>

        {/* Desktop Question Number Navigator Sidebar */}
        {!loadingQuestions && questions.length > 0 && (
          <aside className="hidden lg:flex w-72 shrink-0 bg-white border-l border-slate-200 flex-col p-5 space-y-5 overflow-y-auto">
            <div className="space-y-1">
              <h2 className="text-sm font-bold text-slate-900">Navigasi Nomor Soal</h2>
              <p className="text-xs text-slate-500 font-mono tabular-nums">
                {answeredCount}/{questions.length} terjawab · {flaggedCount} ragu
              </p>
            </div>

            <div className="grid grid-cols-5 gap-2">
              {questions.map((q, idx) => {
                const isCurrent = idx === currentIndex;
                const answered = isQuestionAnswered(q, answers[q.id], schoolLevel);
                const flagged = Boolean(flaggedIds[q.id]);

                let cellStyle =
                  'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100';
                if (flagged) {
                  cellStyle = 'bg-amber-50 border-amber-400 text-amber-900';
                } else if (answered) {
                  cellStyle = 'bg-emerald-700 border-emerald-700 text-white';
                }

                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => setCurrentIndex(idx)}
                    className={`h-10 rounded-lg border font-mono text-xs font-bold transition-all cursor-pointer ${cellStyle} ${
                      isCurrent ? 'ring-2 ring-slate-900 ring-offset-1' : ''
                    }`}
                  >
                    {idx + 1}
                  </button>
                );
              })}
            </div>

            <div className="pt-4 border-t border-slate-100 space-y-2 text-xs text-slate-600">
              <div className="flex items-center gap-2">
                <span className="w-4 h-4 rounded bg-emerald-700 inline-block" />
                <span>Sudah dijawab</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-4 h-4 rounded bg-amber-50 border border-amber-400 inline-block" />
                <span>Ditandai ragu-ragu</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-4 h-4 rounded bg-slate-50 border border-slate-200 inline-block" />
                <span>Belum dijawab</span>
              </div>
            </div>

            {briefNoticeCount > 0 && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-[11px] text-amber-900">
                Mode DND / Silent disarankan aktif ({briefNoticeCount}x gangguan HP).
              </div>
            )}
          </aside>
        )}
      </div>

      {/* Mobile Sticky Bottom Bar */}
      {!loadingQuestions && questions.length > 0 && (
        <div className="lg:hidden bg-white border-t border-slate-200 px-3 py-2.5 flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            disabled={currentIndex === 0}
            onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
            className="min-h-[42px] px-3 py-2 bg-slate-100 disabled:opacity-40 rounded-lg text-xs font-semibold text-slate-800 inline-flex items-center gap-1 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Prev</span>
          </button>

          <button
            type="button"
            onClick={() => setShowMobileNav(true)}
            className="min-h-[42px] px-3.5 py-2 bg-white border border-slate-200 rounded-lg text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <LayoutGrid className="w-3.5 h-3.5 text-emerald-700" />
            <span className="font-mono tabular-nums">
              No. {currentIndex + 1}/{questions.length}
            </span>
          </button>

          {currentIndex < questions.length - 1 ? (
            <button
              type="button"
              onClick={() => setCurrentIndex((i) => Math.min(questions.length - 1, i + 1))}
              className="min-h-[42px] px-4 py-2 bg-emerald-700 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              <span>Next</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setShowFinishConfirm(true)}
              className="min-h-[42px] px-4 py-2 bg-emerald-700 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Kumpul</span>
            </button>
          )}
        </div>
      )}

      {/* Mobile Number Grid Drawer */}
      {showMobileNav && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-end sm:items-center justify-center p-0 sm:p-4 lg:hidden"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl p-5 space-y-4 max-h-[80vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Daftar Nomor Soal</h3>
                <p className="text-xs text-slate-500 font-mono tabular-nums">
                  {answeredCount}/{questions.length} terjawab · {flaggedCount} ragu
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowMobileNav(false)}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-5 gap-2">
              {questions.map((q, idx) => {
                const isCurrent = idx === currentIndex;
                const answered = isQuestionAnswered(q, answers[q.id], schoolLevel);
                const flagged = Boolean(flaggedIds[q.id]);
                let cellStyle = 'bg-slate-50 border-slate-200 text-slate-700';
                if (flagged) cellStyle = 'bg-amber-50 border-amber-400 text-amber-900';
                else if (answered) cellStyle = 'bg-emerald-700 border-emerald-700 text-white';
                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => {
                      setCurrentIndex(idx);
                      setShowMobileNav(false);
                    }}
                    className={`h-11 rounded-lg border font-mono text-xs font-bold cursor-pointer ${cellStyle} ${
                      isCurrent ? 'ring-2 ring-slate-900 ring-offset-1' : ''
                    }`}
                  >
                    {idx + 1}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Warning Modal (Brief Interruption or Violation) */}
      {warningModal && !isLocked && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-w-md w-full bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                  warningModal.kind === 'brief'
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-rose-100 text-rose-700'
                }`}
              >
                {warningModal.kind === 'brief' ? (
                  <BellOff className="w-5 h-5" />
                ) : (
                  <AlertTriangle className="w-5 h-5" />
                )}
              </div>
              <div className="space-y-1">
                <h2 className="text-base font-bold text-slate-900">
                  {warningModal.kind === 'brief'
                    ? 'Gangguan Layar Singkat Terdeteksi'
                    : 'Peringatan Anti-Curang'}
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed">{warningModal.message}</p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                setWarningModal(null);
                if (portal.antiCheat.requireFullscreen && deviceType === 'desktop') {
                  requestEnterFullscreen();
                }
              }}
              className={`w-full min-h-[44px] px-4 py-2.5 text-sm font-semibold rounded-lg text-white transition-colors cursor-pointer ${
                warningModal.kind === 'brief'
                  ? 'bg-amber-600 hover:bg-amber-700'
                  : 'bg-rose-700 hover:bg-rose-800'
              }`}
            >
              Saya Mengerti, Lanjutkan Soal
            </button>
          </div>
        </div>
      )}

      {/* Locked Out Modal */}
      {isLocked && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleUnlockWithPin}
            className="max-w-md w-full bg-white border border-slate-200 rounded-2xl p-6 space-y-5 shadow-2xl"
          >
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-xl bg-rose-100 text-rose-700 flex items-center justify-center shrink-0">
                <ShieldAlert className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h2 className="text-lg font-bold text-slate-900">
                  Akses Soal Terkunci Sementara
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Terdeteksi keluar dari halaman ujian sebanyak{' '}
                  <span className="font-semibold text-rose-700 tabular-nums">
                    {violationCount}/{portal.antiCheat.maxViolations}
                  </span>{' '}
                  kali. Aktivitas ini telah dicatat untuk pengawas.
                </p>
              </div>
            </div>

            {portal.antiCheat.proctorPinHash ? (
              <div className="space-y-2">
                <label htmlFor="cbt-unlock-pin" className="block text-xs font-semibold text-slate-700">
                  Masukkan PIN Pengawas untuk Membuka Kunci
                </label>
                <input
                  id="cbt-unlock-pin"
                  type="password"
                  value={pinInput}
                  onChange={(e) => setPinInput(e.target.value)}
                  placeholder="PIN Pengawas"
                  className="w-full min-h-[44px] px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm font-mono text-slate-900 focus:outline-none focus:border-emerald-700"
                  required
                />
                {pinError && <p className="text-xs font-medium text-rose-700">{pinError}</p>}
                <button
                  type="submit"
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
                >
                  <Lock className="w-4 h-4" />
                  <span>Buka Kunci & Lanjutkan</span>
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-xs text-slate-500">
                  Pastikan mode Silent / Jangan Ganggu HP aktif dan tidak membuka tab lain.
                </p>
                <button
                  type="submit"
                  disabled={cooldownLeft > 0}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>
                    {cooldownLeft > 0
                      ? `Tunggu ${cooldownLeft} detik...`
                      : 'Lanjutkan Mengerjakan dengan Jujur'}
                  </span>
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={handleExitBackToMenu}
              className="w-full text-center text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
            >
              Kembali ke Menu Utama Daftar Soal
            </button>
          </form>
        </div>
      )}

      {/* Submit Confirmation Modal */}
      {showFinishConfirm && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-w-md w-full bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-xl">
            <div className="space-y-1.5">
              <h2 className="text-lg font-bold text-slate-900">
                Kumpulkan Jawaban {link.name}?
              </h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                Anda telah menjawab{' '}
                <strong className="font-mono tabular-nums">
                  {answeredCount} dari {questions.length}
                </strong>{' '}
                soal
                {flaggedCount > 0 ? ` (${flaggedCount} soal masih ditandai ragu-ragu)` : ''}.
              </p>
            </div>

            {submitError && (
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
                {submitError}
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setShowFinishConfirm(false)}
                className="flex-1 min-h-[44px] px-4 py-2 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-sm font-medium rounded-lg cursor-pointer"
              >
                Periksa Lagi
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => submitFinalAnswers(false)}
                className="flex-1 min-h-[44px] px-4 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-400 text-white text-sm font-semibold rounded-lg cursor-pointer"
              >
                {submitting ? 'Mengirim...' : 'Ya, Kumpulkan Sekarang'}
              </button>
            </div>

            <button
              type="button"
              disabled={submitting}
              onClick={handleExitBackToMenu}
              className="w-full text-center text-xs text-slate-500 hover:text-slate-800 pt-1 cursor-pointer"
            >
              Keluar sementara ke Menu Utama (tanpa mengumpulkan)
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
