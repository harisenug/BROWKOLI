import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BellOff,
  CalendarClock,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  Lock,
  LogIn,
  RotateCcw,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import {
  claimOrResumeStudentSession,
  subscribeSingleStudentSession,
  verifyParticipantLogin,
} from '../services/portalService';
import {
  BLUEPRINT_LIMITS,
  type AssessmentPortal,
  type ExamLink,
  type StudentProgress,
  type StudentSession,
} from '../types';
import {
  detectDeviceType,
  evaluateScheduleAccess,
  formatScheduleSummary,
  getOrCreateDeviceToken,
} from '../utils/examUtils';

interface StudentPortalHubProps {
  portal: AssessmentPortal;
  activeSession: StudentSession | null;
  onSessionReady: (session: StudentSession, deviceToken: string) => void;
  onSessionCleared: () => void;
  onStartSubject: (link: ExamLink) => void;
  onBackHome: () => void;
}

const DEFAULT_CREST_URL = '/src/assets/images/default_school_crest_1797224328607.jpg';

function getStorageKey(code: string) {
  return `browkoli_student_${code}`;
}

export function StudentPortalHub({
  portal,
  activeSession,
  onSessionReady,
  onSessionCleared,
  onStartSubject,
  onBackHome,
}: StudentPortalHubProps) {
  const [studentName, setStudentName] = useState('');
  const [studentClass, setStudentClass] = useState('');
  const [studentNumber, setStudentNumber] = useState('');
  const [participantPassword, setParticipantPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [dndConfirmed, setDndConfirmed] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [resetNotice, setResetNotice] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);
  const [now, setNow] = useState(() => new Date());

  const isMobile = detectDeviceType() === 'mobile';
  const deviceToken = useMemo(() => getOrCreateDeviceToken(portal.code), [portal.code]);

  // Refresh clock every 15s for schedule boundary checks
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 15000);
    return () => window.clearInterval(id);
  }, []);

  const scheduleEval = useMemo(
    () => evaluateScheduleAccess(portal.schedule, now),
    [portal.schedule, now],
  );

  // Restore saved student details & auto-resume if session already claimed on this device
  useEffect(() => {
    let cancelled = false;
    try {
      const saved = localStorage.getItem(getStorageKey(portal.code));
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<StudentProgress>;
        if (parsed.studentName) setStudentName(parsed.studentName);
        if (parsed.studentClass) setStudentClass(parsed.studentClass);
        if (parsed.studentNumber) setStudentNumber(parsed.studentNumber);
        if (typeof parsed.dndConfirmed === 'boolean') {
          setDndConfirmed(parsed.dndConfirmed);
        }

        if (
          !activeSession &&
          parsed.loggedInSessionId &&
          parsed.studentName &&
          parsed.dndConfirmed &&
          scheduleEval.allowed
        ) {
          claimOrResumeStudentSession(
            portal.code,
            parsed.studentName,
            parsed.studentClass || '',
            deviceToken,
            parsed.studentNumber || '',
          )
            .then((res) => {
              if (cancelled) return;
              if (res.ok) {
                onSessionReady(res.session, deviceToken);
                if (res.wasReset) {
                  setResetNotice(
                    'Sesi Anda sebelumnya di-reset oleh pengawas. Progres soal yang sudah selesai tetap tersimpan.',
                  );
                }
              }
            })
            .catch(() => {
              // Require manual login on error
            });
        }
      }
    } catch {
      // Ignore malformed storage
    }
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [portal.code]);

  // Persist local progress mirror
  useEffect(() => {
    try {
      const payload: StudentProgress = {
        studentName,
        studentClass,
        studentNumber,
        dndConfirmed,
        completedLinkIds: activeSession?.completedLinkIds || [],
        loggedInSessionId: activeSession?.sessionId,
      };
      localStorage.setItem(getStorageKey(portal.code), JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }, [portal.code, studentName, studentClass, studentNumber, dndConfirmed, activeSession]);

  // Listen for teacher Reset Login while student is in the hub
  useEffect(() => {
    if (!activeSession?.sessionId) return;
    const unsub = subscribeSingleStudentSession(
      portal.code,
      activeSession.sessionId,
      (latest) => {
        if (!latest) {
          onSessionCleared();
          return;
        }
        if (latest.status === 'reset' || latest.activeDeviceToken === '') {
          setResetNotice(
            'Sesi login Anda di-reset oleh pengawas. Silakan klik Masuk Ruang Soal kembali untuk melanjutkan (data progres tetap tersimpan).',
          );
          onSessionCleared();
          return;
        }
        if (latest.activeDeviceToken && latest.activeDeviceToken !== deviceToken) {
          setFormError(
            'Sesi ini sekarang aktif di perangkat lain setelah di-reset oleh pengawas.',
          );
          onSessionCleared();
        }
      },
    );
    return unsub;
  }, [portal.code, activeSession?.sessionId, deviceToken, onSessionCleared]);

  const handleLoginSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setResetNotice(null);

    if (!scheduleEval.allowed) {
      setFormError(scheduleEval.reason);
      return;
    }

    if (!studentName.trim()) {
      setFormError('Masukkan Nama Lengkap Anda terlebih dahulu.');
      return;
    }

    if (portal.requireParticipantPassword) {
      if (!studentNumber.trim() || !participantPassword.trim()) {
        setFormError(
          'Portal ini mewajibkan Password Kartu Ujian. Isi No. Peserta / NIS dan Password yang tertera di Kartu Ujian.',
        );
        return;
      }
    }

    if (!dndConfirmed) {
      setFormError(
        'Centang pernyataan persiapan perangkat (Mode Jangan Ganggu / Silent & bebas pop-up notifikasi) terlebih dahulu.',
      );
      return;
    }

    setLoggingIn(true);
    try {
      let verifiedNumber = studentNumber.trim();
      let resolvedName = studentName.trim();
      let resolvedClass = studentClass.trim();

      if (portal.requireParticipantPassword) {
        const check = await verifyParticipantLogin(
          portal.code,
          studentNumber.trim(),
          participantPassword.trim(),
        );
        if (!check) {
          setFormError(
            'No. Peserta atau Password Kartu Ujian tidak sesuai. Periksa kembali kartu ujian Anda.',
          );
          return;
        }
        verifiedNumber = check.studentNumber || studentNumber.trim();
        if (!resolvedName) resolvedName = check.studentName;
        if (!resolvedClass && check.studentClass) resolvedClass = check.studentClass;
      }

      const result = await claimOrResumeStudentSession(
        portal.code,
        resolvedName,
        resolvedClass,
        deviceToken,
        verifiedNumber,
      );

      if (!result.ok) {
        setFormError(
          `Siswa "${result.existingSession.studentName}" tercatat masih aktif login di perangkat lain. Jika HP/PC sebelumnya hang atau error, minta Pengawas menekan tombol "Reset Login" di menu Pengawasan Login.`,
        );
        return;
      }

      if (result.wasReset) {
        setResetNotice(
          'Login ulang berhasil setelah di-reset pengawas! Progres soal yang sudah selesai tetap tersimpan.',
        );
      }
      onSessionReady(result.session, deviceToken);
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : 'Gagal masuk ke sesi ujian. Periksa koneksi internet Anda.',
      );
    } finally {
      setLoggingIn(false);
    }
  };

  const handleSwitchIdentity = () => {
    try {
      localStorage.removeItem(getStorageKey(portal.code));
    } catch {
      // Ignore
    }
    setResetNotice(null);
    setFormError(null);
    onSessionCleared();
  };

  const completedLinkIds = activeSession?.completedLinkIds || [];
  const completedCount = portal.links.filter((l) =>
    completedLinkIds.includes(l.id),
  ).length;

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-6">
      {/* Top Back Link */}
      <div className="flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={onBackHome}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Ganti Kode Portal</span>
        </button>

        <div className="flex items-center gap-2 text-xs text-slate-500">
          <span className="font-mono text-emerald-800 font-medium">{portal.code}</span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">
            {completedCount}/{portal.links.length} soal selesai
          </span>
        </div>
      </div>

      {/* School Header & Assessment Intro */}
      <section className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center gap-5 pb-6 border-b border-slate-100">
          <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-xl bg-slate-50 border border-slate-200 overflow-hidden flex items-center justify-center shrink-0">
            {!logoFailed ? (
              <img
                src={portal.schoolLogoDataUrl || DEFAULT_CREST_URL}
                alt={`Logo ${portal.schoolName}`}
                referrerPolicy="no-referrer"
                onError={() => setLogoFailed(true)}
                className="w-full h-full object-contain p-1.5"
              />
            ) : (
              <ShieldCheck className="w-8 h-8 text-emerald-700" />
            )}
          </div>

          <div className="space-y-1">
            <p className="text-xs font-semibold text-emerald-800">
              {portal.schoolName}
            </p>
            <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight text-balance">
              {portal.title}
            </h1>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 pt-1">
              <span>Batas pindah tab: {portal.antiCheat.maxViolations}x</span>
              <span aria-hidden="true">·</span>
              <span>
                Toleransi pop-up HP: {portal.antiCheat.mobileGraceSeconds} detik
              </span>
            </div>
          </div>
        </div>

        {/* Schedule Banner */}
        {portal.schedule?.enabled && (
          <div
            className={`p-4 rounded-xl border flex items-start gap-3 ${
              scheduleEval.allowed
                ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                : 'bg-rose-50 border-rose-200 text-rose-950'
            }`}
          >
            <div
              className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                scheduleEval.allowed
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-rose-100 text-rose-700'
              }`}
            >
              {scheduleEval.allowed ? (
                <CalendarClock className="w-5 h-5" />
              ) : (
                <Clock className="w-5 h-5" />
              )}
            </div>
            <div className="space-y-1">
              <p className="text-sm font-semibold">
                {scheduleEval.allowed
                  ? 'Portal Sedang Dalam Jadwal Akses Ujian'
                  : 'Di Luar Jadwal Akses Ujian'}
              </p>
              <p className="text-xs leading-relaxed opacity-90">
                Jadwal: {formatScheduleSummary(portal.schedule)}
              </p>
              {!scheduleEval.allowed && (
                <p className="text-xs font-semibold pt-0.5">{scheduleEval.reason}</p>
              )}
            </div>
          </div>
        )}

        {/* Assessment Intro / Instructions */}
        {portal.intro && (
          <div className="space-y-2">
            <h2 className="text-sm font-semibold text-slate-900">
              Pengantar & Tata Tertib Asesmen
            </h2>
            <div className="p-4 bg-slate-50 border border-slate-200/80 rounded-xl text-sm text-slate-700 leading-relaxed whitespace-pre-line">
              {portal.intro}
            </div>
          </div>
        )}

        {/* Mobile DND / Silent & Pop-Up Stopper Reminder */}
        {!activeSession && (
          <div className="p-4 sm:p-5 bg-amber-50/70 border border-amber-200 rounded-xl space-y-3">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
                {isMobile ? <Smartphone className="w-5 h-5" /> : <BellOff className="w-5 h-5" />}
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-amber-950">
                  Peringatan Mode Silent / Jangan Ganggu & Stop Notifikasi Pop-Up
                </h3>
                <p className="text-xs sm:text-sm text-amber-900/90 leading-relaxed">
                  Khusus pengguna HP (dan tablet): aktifkan <strong>Mode Jangan Ganggu (Do Not Disturb / Silent)</strong> dan matikan <strong>notifikasi pop-up / floating message</strong> (WhatsApp, Telegram, SMS, atau media sosial). Pesan pop-up yang tidak sengaja tersentuh dan membuat aplikasi keluar akan terdeteksi sebagai perpindahan aplikasi.
                </p>
                {portal.antiCheat.mobileGraceSeconds > 0 && (
                  <p className="text-xs text-amber-800">
                    Jika tiba-tiba muncul notifikasi sistem singkat, segera tutup dan kembali dalam waktu kurang dari{' '}
                    <span className="font-semibold tabular-nums">
                      {portal.antiCheat.mobileGraceSeconds} detik
                    </span>{' '}
                    agar tidak dihitung sebagai pelanggaran penuh.
                  </p>
                )}
              </div>
            </div>

            <label className="flex items-start gap-3 pt-2 border-t border-amber-200/70 cursor-pointer">
              <input
                type="checkbox"
                checked={dndConfirmed}
                onChange={(e) => {
                  setDndConfirmed(e.target.checked);
                  if (e.target.checked) setFormError(null);
                }}
                className="mt-0.5 w-4 h-4 accent-emerald-700 rounded cursor-pointer shrink-0"
              />
              <span className="text-xs sm:text-sm font-medium text-slate-900">
                Saya sudah mengaktifkan Mode Silent / Jangan Ganggu (DND), menghentikan notifikasi pop-up di HP, dan siap mengerjakan soal tanpa membuka tab/aplikasi lain.
              </span>
            </label>
          </div>
        )}

        {resetNotice && (
          <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs sm:text-sm font-medium text-emerald-900 flex items-start gap-2.5">
            <RotateCcw className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
            <span>{resetNotice}</span>
          </div>
        )}

        {/* Student Login Form OR Active Logged-In Identity */}
        {!activeSession ? (
          <form onSubmit={handleLoginSubmit} className="space-y-4 pt-1">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <label htmlFor="student-name" className="block text-sm font-medium text-slate-700">
                  Nama Lengkap Siswa
                </label>
                <input
                  id="student-name"
                  type="text"
                  value={studentName}
                  maxLength={BLUEPRINT_LIMITS.STUDENT_NAME_MAX}
                  onChange={(e) => {
                    setStudentName(e.target.value);
                    if (e.target.value.trim()) setFormError(null);
                  }}
                  placeholder="Ketik nama lengkap Anda"
                  className="w-full min-h-[44px] px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="student-class" className="block text-sm font-medium text-slate-700">
                  Kelas
                </label>
                <input
                  id="student-class"
                  type="text"
                  value={studentClass}
                  maxLength={BLUEPRINT_LIMITS.STUDENT_CLASS_MAX}
                  onChange={(e) => setStudentClass(e.target.value)}
                  placeholder="misal: IX-A / XI IPA 2"
                  className="w-full min-h-[44px] px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="student-number" className="block text-sm font-medium text-slate-700">
                  No. Peserta / NIS / Absen
                  {portal.requireParticipantPassword && (
                    <span className="text-rose-600"> *</span>
                  )}
                </label>
                <input
                  id="student-number"
                  type="text"
                  value={studentNumber}
                  maxLength={BLUEPRINT_LIMITS.STUDENT_NUMBER_MAX}
                  onChange={(e) => {
                    setStudentNumber(e.target.value);
                    setFormError(null);
                  }}
                  placeholder="misal: 01-0014 / 24105"
                  required={Boolean(portal.requireParticipantPassword)}
                  className="w-full min-h-[44px] px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700"
                />
              </div>
            </div>

            {portal.requireParticipantPassword && (
              <div className="space-y-1.5 max-w-sm">
                <label
                  htmlFor="participant-password"
                  className="flex items-center gap-1.5 text-sm font-medium text-slate-700"
                >
                  <KeyRound className="w-4 h-4 text-emerald-700" />
                  <span>Password Kartu Ujian *</span>
                </label>
                <div className="relative">
                  <input
                    id="participant-password"
                    type={showPassword ? 'text' : 'password'}
                    value={participantPassword}
                    maxLength={BLUEPRINT_LIMITS.PARTICIPANT_PASSWORD_MAX}
                    onChange={(e) => {
                      setParticipantPassword(e.target.value);
                      setFormError(null);
                    }}
                    placeholder="Masukkan password dari kartu ujian"
                    required
                    className="w-full min-h-[44px] pl-3.5 pr-10 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                    aria-label={showPassword ? 'Sembunyikan password' : 'Lihat password'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            )}

            {formError && (
              <div
                className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs sm:text-sm font-medium text-rose-800 leading-relaxed"
                role="alert"
              >
                {formError}
              </div>
            )}

            <button
              type="submit"
              disabled={loggingIn || !scheduleEval.allowed}
              className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-2 px-6 py-2.5 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
            >
              <LogIn className="w-4 h-4" />
              <span>
                {loggingIn
                  ? 'Memeriksa Sesi...'
                  : !scheduleEval.allowed
                    ? 'Akses Ditutup Di Luar Jadwal'
                    : 'Masuk Ruang Soal'}
              </span>
            </button>
          </form>
        ) : (
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <p className="text-xs text-slate-500">Peserta Terdaftar di Sesi Ini</p>
              <p className="text-base font-semibold text-slate-900">
                {activeSession.studentName}
                {activeSession.studentClass ? ` · ${activeSession.studentClass}` : ''}
                {activeSession.studentNumber ? ` · No. ${activeSession.studentNumber}` : ''}
              </p>
              <p className="text-xs text-emerald-800">
                Sesi login aktif · Progres tersimpan otomatis di server
              </p>
            </div>
            <button
              type="button"
              onClick={handleSwitchIdentity}
              className="min-h-[38px] px-3.5 py-1.5 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg text-xs font-medium text-slate-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Ganti Peserta
            </button>
          </div>
        )}
      </section>

      {/* Main Subject Menu (unlocked once logged in & within schedule) */}
      {activeSession && (
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold text-slate-900">
              Menu Utama Daftar Soal
            </h2>
            <span className="text-xs text-slate-500">
              Pilih mata pelajaran untuk mulai mengerjakan
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {portal.links.map((link, idx) => {
              const isDone = completedLinkIds.includes(link.id);
              return (
                <div
                  key={link.id}
                  className={`bg-white border rounded-xl p-5 flex items-center justify-between gap-4 transition-colors ${
                    isDone ? 'border-emerald-200 bg-emerald-50/30' : 'border-slate-200'
                  }`}
                >
                  <div className="flex items-start gap-3.5 min-w-0">
                    <div
                      className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${
                        isDone
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {isDone ? (
                        <CheckCircle2 className="w-5 h-5" />
                      ) : (
                        <FileText className="w-5 h-5" />
                      )}
                    </div>
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-base font-semibold text-slate-900 truncate">
                        {link.name}
                      </p>
                      <p className="text-xs text-slate-500">
                        {link.mode === 'cbt'
                          ? `CBT Native${link.cbtSettings?.durationMinutes ? ` · ${link.cbtSettings.durationMinutes} mnt` : ''}`
                          : `Google Form · Soal ${idx + 1}`}{' '}
                        · {isDone ? 'Sudah dikerjakan' : 'Belum dikerjakan'}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={!scheduleEval.allowed}
                    onClick={() => onStartSubject(link)}
                    className={`min-h-[42px] inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed cursor-pointer ${
                      isDone
                        ? 'bg-white hover:bg-slate-50 border border-slate-200 text-slate-800'
                        : 'bg-emerald-700 hover:bg-emerald-800 text-white'
                    }`}
                  >
                    <Lock className="w-3.5 h-3.5" />
                    <span>{isDone ? 'Buka Lagi' : 'Kerjakan'}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
