import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  BellOff,
  CheckCircle2,
  Clock,
  Lock,
  Maximize2,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {
  logExamEvent,
  subscribeSingleStudentSession,
  updateStudentSessionState,
} from '../services/portalService';
import type { AssessmentPortal, ExamLink, StudentSession } from '../types';
import {
  detectDeviceType,
  evaluateScheduleAccess,
  formatDuration,
  hashProctorPin,
  toEmbeddedExamUrl,
} from '../utils/examUtils';

interface ExamSessionViewProps {
  portal: AssessmentPortal;
  link: ExamLink;
  session: StudentSession;
  deviceToken: string;
  onCompleteAndReturn: (linkId: string) => void;
  onExitWithoutComplete: () => void;
  onForceResetReturn: () => void;
}

const DEFAULT_CREST_URL = '/src/assets/images/default_school_crest_1797224328607.jpg';

export function ExamSessionView({
  portal,
  link,
  session,
  deviceToken,
  onCompleteAndReturn,
  onExitWithoutComplete,
  onForceResetReturn,
}: ExamSessionViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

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
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const [scheduleClosedNotice, setScheduleClosedNotice] = useState<string | null>(null);

  // Unlock states when locked
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [cooldownLeft, setCooldownLeft] = useState(
    session.status === 'locked' && !portal.antiCheat.proctorPinHash ? 15 : 0,
  );

  const deviceType = detectDeviceType();
  const embedUrl = toEmbeddedExamUrl(link.url);

  // Refs for accurate event handlers without stale closures
  const awayStartRef = useRef<number | null>(null);
  const awayEscalationTimerRef = useRef<number | null>(null);
  const awayAlreadyEscalatedRef = useRef(false);
  const violationCountRef = useRef(session.violationCount || 0);
  const briefCountRef = useRef(0);
  const isLockedRef = useRef(session.status === 'locked');
  const lastBlurCheckTimerRef = useRef<number | null>(null);

  useEffect(() => {
    violationCountRef.current = violationCount;
  }, [violationCount]);

  useEffect(() => {
    isLockedRef.current = isLocked;
  }, [isLocked]);

  // Mark student session as in_exam and log exam start once
  useEffect(() => {
    logExamEvent(portal.code, {
      studentName: session.studentName,
      studentClass: session.studentClass,
      studentNumber: session.studentNumber || '',
      subjectName: link.name,
      eventType: 'start',
      detail: `Membuka soal ${link.name}`,
      violationCount: violationCountRef.current,
      deviceType,
    });

    updateStudentSessionState(portal.code, session.sessionId, deviceToken, {
      status: isLockedRef.current ? 'locked' : 'in_exam',
      currentSubjectName: link.name,
      studentNumber: session.studentNumber || '',
      completedLinkIds: session.completedLinkIds,
      violationCount: violationCountRef.current,
      loginCount: session.loginCount,
      lastDetail: `Sedang mengerjakan ${link.name}`,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [portal.code, session.sessionId, link.name]);

  // Listen for teacher Reset Login while inside exam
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

  // Periodically check if schedule closed during exam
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

  // Elapsed timer
  useEffect(() => {
    const id = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  // Cooldown timer if locked without PIN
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
      // Fullscreen may be blocked on some iOS Safari browsers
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
          studentNumber: session.studentNumber || '',
          subjectName: link.name,
          eventType: 'locked',
          detail: `Terkunci otomatis (${nextCount}/${portal.antiCheat.maxViolations}): ${reason}`,
          violationCount: nextCount,
          deviceType,
        });
        updateStudentSessionState(portal.code, session.sessionId, deviceToken, {
          status: 'locked',
          currentSubjectName: link.name,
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
          studentNumber: session.studentNumber || '',
          subjectName: link.name,
          eventType: 'violation',
          detail: reason,
          violationCount: nextCount,
          deviceType,
        });
        updateStudentSessionState(portal.code, session.sessionId, deviceToken, {
          status: 'in_exam',
          currentSubjectName: link.name,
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
      session.studentNumber,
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
        recordViolation(
          `Terlalu sering keluar layar singkat (${nextBrief} kali gangguan)`,
        );
      } else {
        setWarningModal({
          kind: 'brief',
          message: `Terdeteksi layar sempat keluar selama ~${secs} detik. Jika disebabkan oleh pop-up notifikasi HP, segera aktifkan Mode Jangan Ganggu (DND) / Silent agar tidak dihitung sebagai pelanggaran.`,
        });
        logExamEvent(portal.code, {
          studentName: session.studentName,
          studentClass: session.studentClass,
          studentNumber: session.studentNumber || '',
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
    session.studentNumber,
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
        const activeEl = document.activeElement;
        if (activeEl === iframeRef.current) {
          return;
        }
        if (!document.hasFocus()) {
          startAwayTracking('Fokus keluar dari jendela browser ujian');
        }
      }, 80);
    };

    const handleWindowFocus = () => {
      if (lastBlurCheckTimerRef.current !== null) {
        window.clearTimeout(lastBlurCheckTimerRef.current);
      }
      finishAwayTracking();
    };

    const handleContextMenu = (e: MouseEvent) => {
      if (portal.antiCheat.blockCopyPaste) {
        e.preventDefault();
      }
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
      if (portal.antiCheat.blockCopyPaste) {
        e.preventDefault();
      }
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
        lastDetail: `Melanjutkan ${link.name} setelah cooldown`,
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
      lastDetail: `Dibuka pengawas dengan PIN pada ${link.name}`,
    });
  };

  const handleConfirmFinished = async () => {
    const nextCompleted = session.completedLinkIds.includes(link.id)
      ? session.completedLinkIds
      : [...session.completedLinkIds, link.id];

    await logExamEvent(portal.code, {
      studentName: session.studentName,
      studentClass: session.studentClass,
      studentNumber: session.studentNumber || '',
      subjectName: link.name,
      eventType: 'completed',
      detail: `Menyelesaikan ${link.name} dalam ${formatDuration(elapsedSeconds)}`,
      violationCount: violationCountRef.current,
      deviceType,
    });

    await updateStudentSessionState(portal.code, session.sessionId, deviceToken, {
      status: 'online',
      currentSubjectName: '',
      completedLinkIds: nextCompleted,
      violationCount: violationCountRef.current,
      loginCount: session.loginCount,
      lastDetail: `Menyelesaikan ${link.name}`,
    });

    onCompleteAndReturn(link.id);
  };

  const handleExitBackToMenu = async () => {
    await updateStudentSessionState(portal.code, session.sessionId, deviceToken, {
      status: isLockedRef.current ? 'locked' : 'online',
      currentSubjectName: '',
      completedLinkIds: session.completedLinkIds,
      violationCount: violationCountRef.current,
      loginCount: session.loginCount,
      lastDetail: `Kembali ke menu dari ${link.name}`,
    });
    onExitWithoutComplete();
  };

  return (
    <div
      ref={containerRef}
      className="fixed inset-0 z-40 bg-[#F7F9F8] flex flex-col overflow-hidden"
    >
      {/* Compact Sticky Header (<= 15% mobile height: 56px) */}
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
              {session.studentNumber ? ` · No. ${session.studentNumber}` : ''}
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
            <span className="font-mono tabular-nums">{formatDuration(elapsedSeconds)}</span>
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
            <span>{formatDuration(elapsedSeconds)}</span>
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
            onClick={() => setShowFinishConfirm(true)}
            className="min-h-[36px] inline-flex items-center gap-1.5 px-3 sm:px-4 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>Selesai</span>
          </button>
        </div>
      </header>

      {/* Schedule Ended Banner (if time ran out mid-exam) */}
      {scheduleClosedNotice && (
        <div className="bg-rose-50 border-b border-rose-200 px-4 py-2 text-xs text-rose-900 flex items-center justify-center gap-2 shrink-0">
          <Clock className="w-3.5 h-3.5 shrink-0 text-rose-700" />
          <span>
            Waktu jadwal akses ujian telah berakhir. Segera tekan Kirim pada Google Form lalu klik Selesai.
          </span>
        </div>
      )}

      {/* Main Embedded Exam Area */}
      <main className="relative flex-1 w-full bg-white overflow-hidden">
        {!iframeLoaded && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#F7F9F8] p-6 text-center space-y-2 z-10 pointer-events-none">
            <p className="text-sm font-semibold text-slate-800">
              Memuat lembar soal {link.name}...
            </p>
            <p className="text-xs text-slate-500">
              Mohon tunggu sebentar, tetap berada di halaman ini.
            </p>
          </div>
        )}

        <iframe
          ref={iframeRef}
          src={embedUrl}
          title={`Soal ${link.name}`}
          onLoad={() => setIframeLoaded(true)}
          className="w-full h-full border-0 bg-white"
          allow="fullscreen"
        />

        {briefNoticeCount > 0 && !warningModal && !isLocked && (
          <div className="absolute bottom-3 left-3 right-3 sm:left-auto sm:right-4 sm:max-w-sm bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 text-xs text-amber-900 flex items-center justify-between gap-2 shadow-sm">
            <div className="flex items-center gap-2 min-w-0">
              <BellOff className="w-3.5 h-3.5 shrink-0 text-amber-700" />
              <span className="truncate">
                Mode DND / Silent disarankan aktif ({briefNoticeCount}x gangguan HP)
              </span>
            </div>
          </div>
        )}
      </main>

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
                <p className="text-sm text-slate-600 leading-relaxed">
                  {warningModal.message}
                </p>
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

      {/* Locked Out Modal (Exceeded Max Violations) */}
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
                  Terdeteksi keluar dari halaman asesmen sebanyak{' '}
                  <span className="font-semibold text-rose-700 tabular-nums">
                    {violationCount}/{portal.antiCheat.maxViolations}
                  </span>{' '}
                  kali. Aktivitas ini telah dicatat untuk pengawas.
                </p>
              </div>
            </div>

            {portal.antiCheat.proctorPinHash ? (
              <div className="space-y-2">
                <label htmlFor="unlock-pin" className="block text-xs font-semibold text-slate-700">
                  Masukkan PIN Pengawas untuk Membuka Kunci
                </label>
                <input
                  id="unlock-pin"
                  type="password"
                  value={pinInput}
                  onChange={(e) => setPinInput(e.target.value)}
                  placeholder="PIN Pengawas"
                  className="w-full min-h-[44px] px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm font-mono text-slate-900 focus:outline-none focus:border-emerald-700"
                  required
                />
                {pinError && (
                  <p className="text-xs font-medium text-rose-700">{pinError}</p>
                )}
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

      {/* Finish & Return to Main Menu Confirmation Modal */}
      {showFinishConfirm && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-w-md w-full bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-xl">
            <div className="space-y-1.5">
              <h2 className="text-lg font-bold text-slate-900">
                Selesai Mengerjakan {link.name}?
              </h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                Pastikan Anda sudah menekan tombol <strong>Kirim (Submit)</strong> di bagian paling bawah Google Form sebelum kembali ke menu utama untuk mengerjakan soal lainnya.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setShowFinishConfirm(false)}
                className="flex-1 min-h-[44px] px-4 py-2 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-sm font-medium rounded-lg transition-colors cursor-pointer"
              >
                Belum, Kembali ke Soal
              </button>
              <button
                type="button"
                onClick={handleConfirmFinished}
                className="flex-1 min-h-[44px] px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
              >
                Sudah Dikirim, ke Menu Utama
              </button>
            </div>

            <button
              type="button"
              onClick={handleExitBackToMenu}
              className="w-full text-center text-xs text-slate-500 hover:text-slate-800 pt-1 cursor-pointer"
            >
              Keluar tanpa menandai selesai
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
