import {
  Suspense,
  lazy,
  useEffect,
  useMemo,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import {
  Award,
  BookOpen,
  CalendarClock,
  Check,
  Copy,
  CreditCard,
  ExternalLink,
  Eye,
  LogIn,
  LogOut,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import { auth, googleProvider, signInWithPopup, signOut, type User } from '../firebase';
import {
  clearPortalEvents,
  deletePortal,
  deleteStudentSession,
  listTeacherPortals,
  resetStudentSessionLogin,
  savePortal,
  subscribePortalEvents,
  subscribePortalSessions,
  togglePortalActive,
  togglePortalParticipantPassword,
} from '../services/portalService';
import {
  BLUEPRINT_LIMITS,
  DEFAULT_CBT_SETTINGS,
  DEFAULT_EXAM_SCHEDULE,
  type AssessmentPortal,
  type CbtSettings,
  type ExamEvent,
  type ExamLink,
  type ExamMode,
  type ExamSchedule,
  type SchoolLevel,
  type StudentSession,
} from '../types';
import {
  buildShortUrl,
  compressSchoolLogo,
  DAY_OPTIONS,
  formatScheduleSummary,
  hashProctorPin,
  isShortGoogleFormUrl,
  isValidPortalCode,
  normalizePortalCode,
} from '../utils/examUtils';
const CbtGradesTab = lazy(() =>
  import('./CbtGradesTab').then((m) => ({ default: m.CbtGradesTab })),
);
const CbtQuestionBankModal = lazy(() =>
  import('./CbtQuestionBankModal').then((m) => ({ default: m.CbtQuestionBankModal })),
);
const ParticipantCardManager = lazy(() =>
  import('./ParticipantCardManager').then((m) => ({ default: m.ParticipantCardManager })),
);

interface TeacherDashboardProps {
  user: User | null;
  authReady: boolean;
  onPreviewPortal: (code: string) => void;
}

const DEFAULT_CREST_URL = '/src/assets/images/default_school_crest_1797224328607.jpg';

function createEmptyLink(index: number): ExamLink {
  return {
    id: `soal-${Date.now().toString(36)}-${index}`,
    name: '',
    url: '',
    mode: 'gform',
    cbtSettings: { ...DEFAULT_CBT_SETTINGS },
  };
}

function formatTimestampShort(ts: unknown): string {
  if (!ts || typeof ts !== 'object') return '-';
  const maybe = ts as { toDate?: () => Date };
  if (typeof maybe.toDate !== 'function') return '-';
  const d = maybe.toDate();
  return d.toLocaleString('id-ID', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function TeacherDashboard({
  user,
  authReady,
  onPreviewPortal,
}: TeacherDashboardProps) {
  const [portals, setPortals] = useState<AssessmentPortal[]>([]);
  const [loadingPortals, setLoadingPortals] = useState(false);
  const [activeTab, setActiveTab] = useState<
    'config' | 'participants' | 'sessions' | 'monitor' | 'grades'
  >('config');

  // Form states
  const [isNewPortal, setIsNewPortal] = useState(true);
  const [code, setCode] = useState('');
  const [schoolName, setSchoolName] = useState('');
  const [schoolLevel, setSchoolLevel] = useState<SchoolLevel>('SMP');
  const [requireParticipantPassword, setRequireParticipantPassword] = useState(false);
  const [title, setTitle] = useState('');
  const [intro, setIntro] = useState('');
  const [schoolLogoDataUrl, setSchoolLogoDataUrl] = useState('');
  const [links, setLinks] = useState<ExamLink[]>([
    {
      id: 'matematika',
      name: 'Matematika',
      url: '',
      mode: 'gform',
      cbtSettings: { ...DEFAULT_CBT_SETTINGS },
    },
  ]);
  const [isActive, setIsActive] = useState(true);
  const [maxViolations, setMaxViolations] = useState(3);
  const [mobileGraceSeconds, setMobileGraceSeconds] = useState(3);
  const [requireFullscreen, setRequireFullscreen] = useState(true);
  const [blockCopyPaste, setBlockCopyPaste] = useState(true);
  const [proctorPinInput, setProctorPinInput] = useState('');
  const [existingPinHash, setExistingPinHash] = useState('');
  const [schedule, setSchedule] = useState<ExamSchedule>(DEFAULT_EXAM_SCHEDULE);

  // UI feedback states
  const [saving, setSaving] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [confirmDeleteCode, setConfirmDeleteCode] = useState<string | null>(null);
  const [questionModalLink, setQuestionModalLink] = useState<ExamLink | null>(null);
  const [savedQuestionCounts, setSavedQuestionCounts] = useState<Record<string, number>>({});

  // Student Login Sessions Monitor
  const [sessions, setSessions] = useState<StudentSession[]>([]);
  const [sessionsError, setSessionsError] = useState<string | null>(null);
  const [sessionFilter, setSessionFilter] = useState<'all' | 'active' | 'locked' | 'reset'>('all');
  const [searchSession, setSearchSession] = useState('');
  const [resettingSessionId, setResettingSessionId] = useState<string | null>(null);

  // Anti-cheat Events Monitor
  const [events, setEvents] = useState<ExamEvent[]>([]);
  const [eventsError, setEventsError] = useState<string | null>(null);
  const [eventFilter, setEventFilter] = useState<'all' | 'violation' | 'brief_interruption' | 'completed'>('all');
  const [searchStudent, setSearchStudent] = useState('');

  const loadPortals = async (uid: string) => {
    setLoadingPortals(true);
    try {
      const list = await listTeacherPortals(uid);
      setPortals(list);
      if (list.length > 0 && isNewPortal && !code) {
        selectPortalForEdit(list[0]);
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal memuat daftar portal.',
      });
    } finally {
      setLoadingPortals(false);
    }
  };

  useEffect(() => {
    if (authReady && user) {
      loadPortals(user.uid);
    } else {
      setPortals([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, user?.uid]);

  // Subscribe to student login sessions when sessions or participants tab is active
  useEffect(() => {
    if (
      (activeTab !== 'sessions' && activeTab !== 'participants') ||
      isNewPortal ||
      !isValidPortalCode(code) ||
      !user
    ) {
      setSessions([]);
      return;
    }
    setSessionsError(null);
    const unsub = subscribePortalSessions(
      code,
      (list) => setSessions(list),
      (err) => setSessionsError(err.message),
    );
    return unsub;
  }, [activeTab, isNewPortal, code, user]);

  // Subscribe to anti-cheat events when monitor tab is active
  useEffect(() => {
    if (activeTab !== 'monitor' || isNewPortal || !isValidPortalCode(code) || !user) {
      setEvents([]);
      return;
    }
    setEventsError(null);
    const unsub = subscribePortalEvents(
      code,
      (list) => setEvents(list),
      (err) => setEventsError(err.message),
    );
    return unsub;
  }, [activeTab, isNewPortal, code, user]);

  const selectPortalForEdit = (portal: AssessmentPortal) => {
    setIsNewPortal(false);
    setCode(portal.code);
    setSchoolName(portal.schoolName);
    setSchoolLevel(portal.schoolLevel === 'SMA' ? 'SMA' : 'SMP');
    setRequireParticipantPassword(Boolean(portal.requireParticipantPassword));
    setTitle(portal.title);
    setIntro(portal.intro);
    setSchoolLogoDataUrl(portal.schoolLogoDataUrl || '');
    setLinks(
      portal.links.length > 0
        ? portal.links.map((l) => ({
            ...l,
            mode: l.mode === 'cbt' ? 'cbt' : 'gform',
            cbtSettings: l.cbtSettings || { ...DEFAULT_CBT_SETTINGS },
          }))
        : [createEmptyLink(1)],
    );
    setIsActive(portal.isActive);
    setMaxViolations(portal.antiCheat.maxViolations);
    setMobileGraceSeconds(portal.antiCheat.mobileGraceSeconds);
    setRequireFullscreen(portal.antiCheat.requireFullscreen);
    setBlockCopyPaste(portal.antiCheat.blockCopyPaste);
    setExistingPinHash(portal.antiCheat.proctorPinHash || '');
    setProctorPinInput('');
    setSchedule(portal.schedule || DEFAULT_EXAM_SCHEDULE);
    setFeedback(null);
    setConfirmDeleteCode(null);
    setQuestionModalLink(null);
  };

  const startNewPortal = () => {
    setIsNewPortal(true);
    setActiveTab('config');
    setCode('');
    setSchoolName('');
    setSchoolLevel('SMP');
    setRequireParticipantPassword(false);
    setTitle('');
    setIntro(
      '1. Pastikan perangkat terhubung ke internet yang stabil.\n2. Untuk pengguna HP, aktifkan Mode Jangan Ganggu (DND) / Silent dan matikan notifikasi pop-up.\n3. Dilarang membuka tab baru atau berpindah aplikasi selama mengerjakan soal.\n4. Jika sudah menekan tombol Kirim pada Google Form, klik "Selesai" untuk kembali ke menu utama.',
    );
    setSchoolLogoDataUrl('');
    setLinks([createEmptyLink(1)]);
    setIsActive(true);
    setMaxViolations(3);
    setMobileGraceSeconds(3);
    setRequireFullscreen(true);
    setBlockCopyPaste(true);
    setExistingPinHash('');
    setProctorPinInput('');
    setSchedule(DEFAULT_EXAM_SCHEDULE);
    setFeedback(null);
    setConfirmDeleteCode(null);
  };

  const handleSignIn = async () => {
    setFeedback(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal masuk dengan akun Google.';
      if (msg.includes('auth/unauthorized-domain')) {
        const host = typeof window !== 'undefined' ? window.location.hostname : '';
        setFeedback({
          type: 'error',
          text: `Domain "${host}" belum terdaftar di Firebase Authorized Domains. Tambahkan "${host}" di Firebase Console -> Authentication -> Settings -> Authorized domains.`,
        });
        return;
      }
      setFeedback({ type: 'error', text: msg });
    }
  };

  const handleLogoUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingLogo(true);
    setFeedback(null);
    try {
      const compressed = await compressSchoolLogo(file);
      setSchoolLogoDataUrl(compressed);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal memproses logo sekolah.',
      });
    } finally {
      setUploadingLogo(false);
      e.target.value = '';
    }
  };

  const handleAddLink = () => {
    if (links.length >= BLUEPRINT_LIMITS.LINKS_MAX) return;
    setLinks((prev) => [...prev, createEmptyLink(prev.length + 1)]);
  };

  const handleRemoveLink = (index: number) => {
    if (links.length <= 1) {
      setFeedback({
        type: 'error',
        text: 'Minimal harus ada 1 baris link soal pada portal asesmen.',
      });
      return;
    }
    setLinks((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleLinkChange = (index: number, field: 'name' | 'url', value: string) => {
    setLinks((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, [field]: value } : item)),
    );
  };

  const handleLinkModeChange = (index: number, mode: ExamMode) => {
    setLinks((prev) =>
      prev.map((item, idx) => {
        if (idx !== index) return item;
        return {
          ...item,
          mode,
          url: mode === 'cbt' ? 'cbt://native' : item.url === 'cbt://native' ? '' : item.url,
          cbtSettings: item.cbtSettings || { ...DEFAULT_CBT_SETTINGS },
        };
      }),
    );
  };

  const handleCbtSettingChange = (
    index: number,
    patch: Partial<CbtSettings>,
  ) => {
    setLinks((prev) =>
      prev.map((item, idx) => {
        if (idx !== index) return item;
        return {
          ...item,
          cbtSettings: {
            ...(item.cbtSettings || DEFAULT_CBT_SETTINGS),
            ...patch,
          },
        };
      }),
    );
  };

  const toggleAllowedDay = (day: number) => {
    setSchedule((prev) => {
      const exists = prev.allowedDays.includes(day);
      const nextDays = exists
        ? prev.allowedDays.filter((d) => d !== day)
        : [...prev.allowedDays, day];
      return { ...prev, allowedDays: nextDays };
    });
  };

  const handleSavePortal = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setFeedback(null);

    const normalizedCode = normalizePortalCode(code);
    if (!isValidPortalCode(normalizedCode)) {
      setFeedback({
        type: 'error',
        text: 'Kode link pendek harus 3–32 karakter (huruf kecil, angka, tanda hubung - atau _).',
      });
      return;
    }

    if (!schoolName.trim() || !title.trim()) {
      setFeedback({
        type: 'error',
        text: 'Nama sekolah dan judul asesmen wajib diisi.',
      });
      return;
    }

    const validLinks = links.filter(
      (l) => l.name.trim() && (l.mode === 'cbt' || l.url.trim()),
    );
    if (validLinks.length === 0) {
      setFeedback({
        type: 'error',
        text: 'Isi minimal satu nama soal dan link Google Form atau mode CBT Native.',
      });
      return;
    }

    if (schedule.enabled) {
      if (schedule.startDate && schedule.endDate && schedule.startDate > schedule.endDate) {
        setFeedback({
          type: 'error',
          text: 'Tanggal mulai akses ujian tidak boleh lebih akhir daripada tanggal selesai.',
        });
        return;
      }
      if (schedule.startTime && schedule.endTime && schedule.startTime >= schedule.endTime) {
        setFeedback({
          type: 'error',
          text: 'Jam mulai akses ujian harus lebih awal daripada jam tutup.',
        });
        return;
      }
      if (schedule.allowedDays.length === 0) {
        setFeedback({
          type: 'error',
          text: 'Pilih minimal 1 hari aktif pada pengaturan jadwal akses ujian.',
        });
        return;
      }
    }

    setSaving(true);
    try {
      let finalPinHash = existingPinHash;
      if (proctorPinInput.trim()) {
        finalPinHash = await hashProctorPin(proctorPinInput.trim(), normalizedCode);
      }

      await savePortal(
        {
          code: normalizedCode,
          ownerId: user.uid,
          schoolName: schoolName.trim(),
          schoolLevel,
          requireParticipantPassword,
          title: title.trim(),
          intro: intro.trim(),
          schoolLogoDataUrl,
          links: validLinks,
          antiCheat: {
            maxViolations,
            mobileGraceSeconds,
            requireFullscreen,
            blockCopyPaste,
            proctorPinHash: finalPinHash,
          },
          schedule,
          isActive,
        },
        isNewPortal,
      );

      setCode(normalizedCode);
      setIsNewPortal(false);
      setExistingPinHash(finalPinHash);
      setProctorPinInput('');
      await loadPortals(user.uid);
      setFeedback({
        type: 'success',
        text: `Portal "${normalizedCode}" berhasil disimpan ke server. Pengaturan dan jadwal ujian langsung aktif.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal menyimpan konfigurasi portal.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleCopyShortUrl = async () => {
    const clean = normalizePortalCode(code);
    if (!isValidPortalCode(clean)) return;
    try {
      await navigator.clipboard.writeText(buildShortUrl(clean));
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      setFeedback({
        type: 'error',
        text: 'Gagal menyalin ke clipboard. Silakan salin alamat link secara manual.',
      });
    }
  };

  const handleToggleActive = async (portal: AssessmentPortal) => {
    if (!user) return;
    try {
      await togglePortalActive(portal.code, !portal.isActive);
      if (portal.code === code) {
        setIsActive(!portal.isActive);
      }
      await loadPortals(user.uid);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal mengubah status aktif portal.',
      });
    }
  };

  const handleDeletePortal = async (portalCode: string) => {
    if (!user) return;
    try {
      await deletePortal(portalCode);
      setConfirmDeleteCode(null);
      await loadPortals(user.uid);
      if (code === portalCode) {
        startNewPortal();
      }
      setFeedback({
        type: 'success',
        text: `Portal "${portalCode}" telah dihapus.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal menghapus portal.',
      });
    }
  };

  const handleResetLogin = async (session: StudentSession) => {
    if (!code) return;
    setResettingSessionId(session.sessionId);
    setSessionsError(null);
    try {
      await resetStudentSessionLogin(code, session.sessionId);
      setFeedback({
        type: 'success',
        text: `Login siswa "${session.studentName}" berhasil di-reset. Progres soal yang sudah selesai tetap tersimpan, dan siswa dapat masuk kembali di HP/PC.`,
      });
    } catch (err) {
      setSessionsError(
        err instanceof Error ? err.message : 'Gagal mereset login siswa.',
      );
    } finally {
      setResettingSessionId(null);
    }
  };

  const sessionStats = useMemo(() => {
    const total = sessions.length;
    const active = sessions.filter(
      (s) => s.status === 'online' || s.status === 'in_exam',
    ).length;
    const locked = sessions.filter((s) => s.status === 'locked').length;
    const reset = sessions.filter((s) => s.status === 'reset').length;
    return { total, active, locked, reset };
  }, [sessions]);

  const handleToggleRequirePassword = async (next: boolean) => {
    if (!code) return;
    await togglePortalParticipantPassword(code, next);
    setRequireParticipantPassword(next);
    setPortals((prev) =>
      prev.map((p) => (p.code === code ? { ...p, requireParticipantPassword: next } : p)),
    );
  };

  const filteredSessions = useMemo(() => {
    return sessions.filter((s) => {
      if (sessionFilter === 'active' && s.status !== 'online' && s.status !== 'in_exam') {
        return false;
      }
      if (sessionFilter === 'locked' && s.status !== 'locked') return false;
      if (sessionFilter === 'reset' && s.status !== 'reset') return false;
      if (searchSession.trim()) {
        const q = searchSession.toLowerCase();
        return (
          s.studentName.toLowerCase().includes(q) ||
          s.studentClass.toLowerCase().includes(q) ||
          (s.studentNumber || '').toLowerCase().includes(q) ||
          s.currentSubjectName.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [sessions, sessionFilter, searchSession]);

  const filteredEvents = useMemo(() => {
    return events.filter((ev) => {
      if (eventFilter !== 'all' && ev.eventType !== eventFilter) return false;
      if (searchStudent.trim()) {
        const q = searchStudent.toLowerCase();
        return (
          ev.studentName.toLowerCase().includes(q) ||
          ev.studentClass.toLowerCase().includes(q) ||
          (ev.studentNumber || '').toLowerCase().includes(q) ||
          ev.subjectName.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [events, eventFilter, searchStudent]);

  if (!authReady) {
    return (
      <div className="max-w-6xl mx-auto px-6 py-16">
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-600">
          Memeriksa sesi pengelola server...
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="max-w-xl mx-auto px-6 py-16">
        <div className="bg-white border border-slate-200 rounded-2xl p-8 space-y-6">
          <div className="space-y-2">
            <p className="text-xs font-medium text-emerald-800">
              Panel Konfigurasi Server Sekolah
            </p>
            <h1 className="text-2xl font-bold text-slate-900">
              Masuk sebagai Guru / Proktor
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              Masuk dengan akun Google untuk mengatur pengantar asesmen, jadwal akses ujian, mengunggah logo sekolah, menyusun daftar link soal, serta memantau siswa yang login.
            </p>
          </div>

          {feedback && (
            <div className="p-3 rounded-lg border border-rose-200 bg-rose-50 text-xs text-rose-800 leading-relaxed">
              {feedback.text}
            </div>
          )}

          <button
            type="button"
            onClick={handleSignIn}
            className="w-full min-h-[44px] inline-flex items-center justify-center gap-2.5 px-5 py-3 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
          >
            <LogIn className="w-4 h-4" />
            <span>Masuk dengan Akun Google</span>
          </button>
        </div>
      </div>
    );
  }

  const normalizedPreviewCode = normalizePortalCode(code);
  const shortUrlPreview = isValidPortalCode(normalizedPreviewCode)
    ? buildShortUrl(normalizedPreviewCode)
    : '';

  return (
    <div className="w-full max-w-[1480px] mx-auto px-3 sm:px-5 py-4 lg:py-5 space-y-4 print:max-w-none print:p-0 print:space-y-0">
      {/* Top Workspace Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200 print:hidden">
        <div className="space-y-0.5">
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
            Konfigurasi Server BROWKOLI
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span>{user.displayName || 'Guru / Proktor'}</span>
            <span aria-hidden="true">·</span>
            <span>{user.email}</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">{portals.length} portal tersimpan</span>
          </div>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={startNewPortal}
            className="min-h-[38px] inline-flex items-center gap-2 px-3.5 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Buat Portal Baru</span>
          </button>
          <button
            type="button"
            onClick={() => signOut(auth)}
            className="min-h-[38px] inline-flex items-center gap-2 px-3 py-1.5 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>Keluar</span>
          </button>
        </div>
      </div>

      {/* Main 2-Column Layout */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-4 lg:gap-5 items-start print:block">
        {/* Left Sidebar: Vertical Main Menu + Saved Portals */}
        <aside className="md:col-span-4 lg:col-span-3 space-y-4 print:hidden">
          {/* Vertical Main Menu (Left) */}
          <div className="bg-white border border-slate-200 rounded-xl p-1.5 space-y-0.5">
            <p className="px-2.5 pt-1 pb-0.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Menu Utama
            </p>
            <nav className="space-y-0.5" aria-label="Menu Panel Guru">
              <button
                type="button"
                onClick={() => setActiveTab('config')}
                className={`w-full flex items-center gap-2 px-2.5 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors text-left cursor-pointer ${
                  activeTab === 'config'
                    ? 'bg-emerald-50 text-emerald-900 font-semibold border border-emerald-200/80'
                    : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900 border border-transparent'
                }`}
              >
                <SlidersHorizontal
                  className={`w-4 h-4 shrink-0 ${
                    activeTab === 'config' ? 'text-emerald-700' : 'text-slate-400'
                  }`}
                />
                <span>Pengaturan &amp; Jadwal</span>
              </button>

              <button
                type="button"
                disabled={isNewPortal}
                onClick={() => setActiveTab('participants')}
                className={`w-full flex items-center gap-2 px-2.5 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors text-left ${
                  isNewPortal
                    ? 'text-slate-400 cursor-not-allowed border border-transparent'
                    : activeTab === 'participants'
                      ? 'bg-emerald-50 text-emerald-900 font-semibold border border-emerald-200/80 cursor-pointer'
                      : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900 border border-transparent cursor-pointer'
                }`}
              >
                <CreditCard
                  className={`w-4 h-4 shrink-0 ${
                    activeTab === 'participants' && !isNewPortal
                      ? 'text-emerald-700'
                      : 'text-slate-400'
                  }`}
                />
                <span>Kartu &amp; Peserta</span>
              </button>

              <button
                type="button"
                disabled={isNewPortal}
                onClick={() => setActiveTab('sessions')}
                className={`w-full flex items-center gap-2 px-2.5 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors text-left ${
                  isNewPortal
                    ? 'text-slate-400 cursor-not-allowed border border-transparent'
                    : activeTab === 'sessions'
                      ? 'bg-emerald-50 text-emerald-900 font-semibold border border-emerald-200/80 cursor-pointer'
                      : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900 border border-transparent cursor-pointer'
                }`}
              >
                <Users
                  className={`w-4 h-4 shrink-0 ${
                    activeTab === 'sessions' && !isNewPortal
                      ? 'text-emerald-700'
                      : 'text-slate-400'
                  }`}
                />
                <span>Pengawasan Login</span>
              </button>

              <button
                type="button"
                disabled={isNewPortal}
                onClick={() => setActiveTab('monitor')}
                className={`w-full flex items-center gap-2 px-2.5 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors text-left ${
                  isNewPortal
                    ? 'text-slate-400 cursor-not-allowed border border-transparent'
                    : activeTab === 'monitor'
                      ? 'bg-emerald-50 text-emerald-900 font-semibold border border-emerald-200/80 cursor-pointer'
                      : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900 border border-transparent cursor-pointer'
                }`}
              >
                <ShieldAlert
                  className={`w-4 h-4 shrink-0 ${
                    activeTab === 'monitor' && !isNewPortal
                      ? 'text-emerald-700'
                      : 'text-slate-400'
                  }`}
                />
                <span>Log Anti-Curang</span>
              </button>

              <button
                type="button"
                disabled={isNewPortal}
                onClick={() => setActiveTab('grades')}
                className={`w-full flex items-center gap-2 px-2.5 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors text-left ${
                  isNewPortal
                    ? 'text-slate-400 cursor-not-allowed border border-transparent'
                    : activeTab === 'grades'
                      ? 'bg-emerald-50 text-emerald-900 font-semibold border border-emerald-200/80 cursor-pointer'
                      : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900 border border-transparent cursor-pointer'
                }`}
              >
                <Award
                  className={`w-4 h-4 shrink-0 ${
                    activeTab === 'grades' && !isNewPortal
                      ? 'text-emerald-700'
                      : 'text-slate-400'
                  }`}
                />
                <span>Rekap Nilai</span>
              </button>
            </nav>
            {isNewPortal && (
              <p className="px-3 pt-1 pb-1.5 text-[11px] text-slate-400 leading-snug">
                Simpan atau pilih portal dahulu untuk membuka menu peserta, pengawasan, &amp; nilai.
              </p>
            )}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="text-xs sm:text-sm font-semibold text-slate-900">
                Daftar Portal Asesmen
              </h2>
              <button
                type="button"
                onClick={() => loadPortals(user.uid)}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingPortals ? 'animate-spin' : ''}`} />
                <span>Segarkan</span>
              </button>
            </div>

            {portals.length === 0 && !loadingPortals ? (
              <div className="bg-white border border-slate-200 rounded-xl p-4 text-sm text-slate-600 space-y-1.5">
                <p className="font-medium text-slate-900">Belum ada portal asesmen</p>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Lengkapi formulir di sebelah kanan untuk membuat link akses pendek pertama bagi siswa.
                </p>
              </div>
            ) : (
              <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200 overflow-hidden">
                {portals.map((p) => {
                  const selected = !isNewPortal && p.code === code;
                  return (
                    <div
                      key={p.code}
                      className={`p-3 transition-colors ${
                        selected ? 'bg-emerald-50/70' : 'hover:bg-slate-50'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => selectPortalForEdit(p)}
                        className="w-full text-left space-y-0.5 cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-slate-900 truncate">
                            {p.title}
                          </span>
                          <span
                            className={`text-xs font-medium shrink-0 ${
                              p.isActive ? 'text-emerald-700' : 'text-slate-400'
                            }`}
                          >
                            {p.isActive ? 'Aktif' : 'Nonaktif'}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                          <span className="font-mono text-emerald-800">{p.code}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{p.links.length} soal</span>
                          {p.schedule?.enabled && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>Terjadwal</span>
                            </>
                          )}
                        </div>
                      </button>

                      <div className="flex items-center justify-between gap-2 pt-2 mt-1.5 border-t border-slate-100 text-xs">
                        <button
                          type="button"
                          onClick={() => handleToggleActive(p)}
                          className="font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                        >
                          {p.isActive ? 'Nonaktifkan' : 'Aktifkan'}
                        </button>

                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => onPreviewPortal(p.code)}
                            className="inline-flex items-center gap-1 font-medium text-emerald-800 hover:text-emerald-900 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Uji Tampilan</span>
                          </button>

                          {confirmDeleteCode === p.code ? (
                            <button
                              type="button"
                              onClick={() => handleDeletePortal(p.code)}
                              className="font-semibold text-rose-700 hover:text-rose-800 cursor-pointer"
                            >
                              Konfirmasi Hapus
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteCode(p.code)}
                              className="text-slate-400 hover:text-rose-700 cursor-pointer"
                              aria-label={`Hapus portal ${p.code}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </aside>

        {/* Right Main Content */}
        <div className="md:col-span-8 lg:col-span-9 space-y-4">
          {/* Quick Actions Bar */}
          <div className="flex items-center justify-between gap-3 flex-wrap print:hidden">
            <div className="text-sm font-semibold text-slate-800">
              {activeTab === 'config' && 'Pengaturan & Jadwal'}
              {activeTab === 'participants' && 'Kartu & Peserta'}
              {activeTab === 'sessions' && 'Pengawasan Login'}
              {activeTab === 'monitor' && 'Log Anti-Curang'}
              {activeTab === 'grades' && 'Rekap Nilai'}
              {!isNewPortal && normalizedPreviewCode && (
                <span className="ml-2 font-mono text-xs font-medium text-emerald-800">
                  · {normalizedPreviewCode}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {activeTab === 'config' && (
                <button
                  type="submit"
                  form="portal-config-form"
                  disabled={saving}
                  className="min-h-[36px] inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-400 text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{saving ? 'Menyimpan...' : 'Simpan Portal'}</span>
                </button>
              )}

              {shortUrlPreview && !isNewPortal && (
                <>
                  <button
                    type="button"
                    onClick={handleCopyShortUrl}
                    className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium text-slate-700 transition-colors cursor-pointer"
                  >
                    {copiedCode ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-700" />
                        <span>Link Tersalin</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Salin Link Pendek</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => onPreviewPortal(normalizedPreviewCode)}
                    className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg text-xs font-semibold text-emerald-800 transition-colors cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Buka Portal Siswa</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {feedback && (
            <div
              className={`p-3.5 rounded-xl border text-sm print:hidden ${
                feedback.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-rose-50 border-rose-200 text-rose-900'
              }`}
              role="status"
            >
              {feedback.text}
            </div>
          )}

          {activeTab === 'config' && (
            <form
              id="portal-config-form"
              onSubmit={handleSavePortal}
              className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-5"
            >
              {/* Section 1: Short Code & Identity */}
              <div className="space-y-3">
                <h2 className="text-base sm:text-lg font-semibold text-slate-900 pb-1.5 border-b border-slate-100">
                  01. Identitas Asesmen & Link Pendek Siswa
                </h2>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="space-y-1">
                    <label htmlFor="portal-code" className="block text-sm font-medium text-slate-700">
                      Kode Link Pendek (Mudah Diingat)
                    </label>
                    <input
                      id="portal-code"
                      type="text"
                      value={code}
                      disabled={!isNewPortal}
                      onChange={(e) => setCode(e.target.value.toLowerCase())}
                      placeholder="contoh: uts-2026 atau pas-smp1"
                      className="w-full min-h-[38px] px-3 py-1.5 bg-slate-50 disabled:bg-slate-100 disabled:text-slate-500 border border-slate-200 rounded-lg text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700"
                      required
                    />
                    <p className="text-xs text-slate-500">
                      {shortUrlPreview ? (
                        <>
                          Link akses siswa:{' '}
                          <span className="font-mono text-emerald-800 break-all">
                            {shortUrlPreview}
                          </span>
                        </>
                      ) : (
                        '3–32 karakter huruf kecil, angka, atau tanda hubung (-).'
                      )}
                    </p>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="school-name" className="block text-sm font-medium text-slate-700">
                      Nama Sekolah / Institusi
                    </label>
                    <input
                      id="school-name"
                      type="text"
                      value={schoolName}
                      maxLength={BLUEPRINT_LIMITS.SCHOOL_NAME_MAX}
                      onChange={(e) => setSchoolName(e.target.value)}
                      placeholder="contoh: SMA Negeri 1 Nusantara"
                      className="w-full min-h-[38px] px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700"
                      required
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 items-start">
                  <div className="sm:col-span-2 space-y-1">
                    <label htmlFor="exam-title" className="block text-sm font-medium text-slate-700">
                      Judul Asesmen
                    </label>
                    <input
                      id="exam-title"
                      type="text"
                      value={title}
                      maxLength={BLUEPRINT_LIMITS.TITLE_MAX}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="contoh: Asesmen Sumatif Tengah Semester Genap"
                      className="w-full min-h-[38px] px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700"
                      required
                    />
                  </div>

                  <div className="space-y-1">
                    <span className="block text-sm font-medium text-slate-700">
                      Status Portal
                    </span>
                    <label className="min-h-[38px] flex items-center gap-2.5 px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg cursor-pointer">
                      <input
                        type="checkbox"
                        checked={isActive}
                        onChange={(e) => setIsActive(e.target.checked)}
                        className="w-4 h-4 accent-emerald-700 rounded cursor-pointer"
                      />
                      <span className="text-sm text-slate-800">
                        {isActive ? 'Aktif (Bisa Diakses)' : 'Nonaktif'}
                      </span>
                    </label>
                  </div>
                </div>

                {/* School Level (SMP vs SMA PGK) & Optional Participant Password */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="space-y-1">
                    <label htmlFor="school-level" className="block text-sm font-medium text-slate-700">
                      Jenjang Sekolah (Format PG Kompleks)
                    </label>
                    <select
                      id="school-level"
                      value={schoolLevel}
                      onChange={(e) => setSchoolLevel(e.target.value as SchoolLevel)}
                      className="w-full min-h-[38px] px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700"
                    >
                      <option value="SMP">SMP / MTs — PG Kompleks = Multi Jawaban</option>
                      <option value="SMA">SMA / MA / SMK — PG Kompleks = Pernyataan 1–4 (A–E)</option>
                    </select>
                    <p className="text-xs text-slate-500">
                      Menentukan perilaku tag <span className="font-mono">[PGK]</span> dan petunjuk menjawabnya pada CBT Native.
                    </p>
                  </div>

                  <div className="space-y-1">
                    <span className="block text-sm font-medium text-slate-700">
                      Verifikasi Password Kartu Ujian (Opsional)
                    </span>
                    <label className="min-h-[38px] flex items-start gap-2.5 px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg cursor-pointer">
                      <input
                        type="checkbox"
                        checked={requireParticipantPassword}
                        onChange={(e) => setRequireParticipantPassword(e.target.checked)}
                        className="mt-0.5 w-4 h-4 accent-emerald-700 rounded cursor-pointer"
                      />
                      <span className="text-xs sm:text-sm text-slate-800 leading-snug">
                        Wajibkan No. Peserta &amp; Password Kartu Ujian saat siswa masuk portal
                      </span>
                    </label>
                  </div>
                </div>

                {/* School Logo Upload */}
                <div className="space-y-1">
                  <span className="block text-sm font-medium text-slate-700">
                    Logo Sekolah
                  </span>
                  <div className="flex flex-col sm:flex-row sm:items-center gap-3 p-3 bg-slate-50 border border-slate-200 rounded-xl">
                    <div className="w-14 h-14 rounded-lg bg-white border border-slate-200 overflow-hidden flex items-center justify-center shrink-0">
                      <img
                        src={schoolLogoDataUrl || DEFAULT_CREST_URL}
                        alt="Pratinjau logo sekolah"
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-contain p-1"
                      />
                    </div>
                    <div className="flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg text-xs font-semibold text-slate-800 cursor-pointer transition-colors">
                          <Upload className="w-3.5 h-3.5" />
                          <span>{uploadingLogo ? 'Memproses...' : 'Unggah Logo Sekolah'}</span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp,image/svg+xml"
                            onChange={handleLogoUpload}
                            className="sr-only"
                          />
                        </label>
                        {schoolLogoDataUrl && (
                          <button
                            type="button"
                            onClick={() => setSchoolLogoDataUrl('')}
                            className="min-h-[34px] px-2.5 py-1 text-xs font-medium text-rose-700 hover:text-rose-800 cursor-pointer"
                          >
                            Hapus Logo
                          </button>
                        )}
                      </div>
                      <p className="text-xs text-slate-500">
                        Format PNG, JPG, WebP, atau SVG. Otomatis dikompresi agar cepat dibuka di HP siswa.
                      </p>
                    </div>
                  </div>
                </div>

                {/* Assessment Intro / Description */}
                <div className="space-y-1">
                  <label htmlFor="exam-intro" className="block text-sm font-medium text-slate-700">
                    Pengantar / Keterangan Asesmen
                  </label>
                  <textarea
                    id="exam-intro"
                    rows={3}
                    value={intro}
                    maxLength={BLUEPRINT_LIMITS.INTRO_MAX}
                    onChange={(e) => setIntro(e.target.value)}
                    placeholder="Tuliskan petunjuk pengerjaan, tata tertib, waktu ujian, atau pesan untuk siswa sebelum memulai soal..."
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-900 leading-relaxed focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700"
                  />
                </div>
              </div>

              {/* Section 2: Dynamic Exam Links (Hybrid Google Form / Native CBT) */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2.5 pb-1.5 border-b border-slate-100">
                  <div>
                    <h2 className="text-base sm:text-lg font-semibold text-slate-900">
                      02. Daftar Mata Pelajaran & Sumber Soal (Hybrid)
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                      Pilih <strong>Google Form</strong> (pakai URL <span className="font-mono">docs.google.com/forms/.../viewform</span> — matikan <em>Batasi ke 1 tanggapan</em> agar siswa tidak diminta login Google) atau <strong>CBT Native (Import Word)</strong> untuk tampil 1 soal per layar + acak + nilai otomatis.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleAddLink}
                    disabled={links.length >= BLUEPRINT_LIMITS.LINKS_MAX}
                    className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Tambah Mata Pelajaran</span>
                  </button>
                </div>

                <div className="space-y-2.5">
                  {links.map((item, idx) => {
                    const isCbt = item.mode === 'cbt';
                    const cbtCfg = item.cbtSettings || DEFAULT_CBT_SETTINGS;
                    const savedCount = savedQuestionCounts[item.id];
                    return (
                      <div
                        key={item.id || idx}
                        className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5"
                      >
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-start">
                          <div className="sm:col-span-5 space-y-1">
                            <label
                              htmlFor={`link-name-${idx}`}
                              className="block text-xs font-medium text-slate-600"
                            >
                              Nama Mata Pelajaran ({idx + 1})
                            </label>
                            <input
                              id={`link-name-${idx}`}
                              type="text"
                              value={item.name}
                              maxLength={BLUEPRINT_LIMITS.LINK_NAME_MAX}
                              onChange={(e) => handleLinkChange(idx, 'name', e.target.value)}
                              placeholder="misal: Matematika / IPA Terpadu"
                              className="w-full min-h-[40px] px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700"
                              required
                            />
                          </div>

                          <div className="sm:col-span-6 space-y-1">
                            <span className="block text-xs font-medium text-slate-600">
                              Sumber & Mode Soal
                            </span>
                            <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-200/70 rounded-lg">
                              <button
                                type="button"
                                onClick={() => handleLinkModeChange(idx, 'gform')}
                                className={`min-h-[32px] px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                                  !isCbt
                                    ? 'bg-white text-slate-900 shadow-xs'
                                    : 'text-slate-600 hover:text-slate-900'
                                }`}
                              >
                                Google Form
                              </button>
                              <button
                                type="button"
                                onClick={() => handleLinkModeChange(idx, 'cbt')}
                                className={`min-h-[32px] px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                                  isCbt
                                    ? 'bg-emerald-700 text-white shadow-xs'
                                    : 'text-slate-600 hover:text-slate-900'
                                }`}
                              >
                                CBT Native (Word)
                              </button>
                            </div>
                          </div>

                          <div className="sm:col-span-1 flex sm:justify-end sm:pt-6">
                            <button
                              type="button"
                              onClick={() => handleRemoveLink(idx)}
                              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white hover:bg-rose-50 hover:border-rose-200 text-slate-500 hover:text-rose-700 transition-colors cursor-pointer"
                              title="Hapus baris soal ini"
                              aria-label={`Hapus soal ${idx + 1}`}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>

                        {!isCbt ? (
                          <div className="space-y-1">
                            <label
                              htmlFor={`link-url-${idx}`}
                              className="block text-xs font-medium text-slate-600"
                            >
                              Link Google Form (URL Lengkap)
                            </label>
                            <input
                              id={`link-url-${idx}`}
                              type="url"
                              value={item.url === 'cbt://native' ? '' : item.url}
                              maxLength={BLUEPRINT_LIMITS.LINK_URL_MAX}
                              onChange={(e) => handleLinkChange(idx, 'url', e.target.value)}
                              placeholder="https://docs.google.com/forms/d/e/.../viewform"
                              className="w-full min-h-[40px] px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700"
                              required
                            />
                            {isShortGoogleFormUrl(item.url) && (
                              <p className="text-xs text-amber-700">
                                Tip: Link <span className="font-mono">forms.gle</span> sering memblokir tampilan dalam frame. Buka link tersebut lalu salin URL panjang <span className="font-mono">docs.google.com/forms/...</span> agar selalu lancar.
                              </p>
                            )}
                          </div>
                        ) : (
                          <div className="pt-2 border-t border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
                              <label className="inline-flex items-center gap-2 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={cbtCfg.shuffleQuestions}
                                  onChange={(e) =>
                                    handleCbtSettingChange(idx, {
                                      shuffleQuestions: e.target.checked,
                                    })
                                  }
                                  className="w-4 h-4 accent-emerald-700 rounded cursor-pointer"
                                />
                                <span>Acak Soal</span>
                              </label>
                              <label className="inline-flex items-center gap-2 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={cbtCfg.shuffleOptions}
                                  onChange={(e) =>
                                    handleCbtSettingChange(idx, {
                                      shuffleOptions: e.target.checked,
                                    })
                                  }
                                  className="w-4 h-4 accent-emerald-700 rounded cursor-pointer"
                                />
                                <span>Acak Opsi PG</span>
                              </label>
                              <label className="inline-flex items-center gap-1.5">
                                <span>Durasi (menit):</span>
                                <input
                                  type="number"
                                  min={0}
                                  max={300}
                                  value={cbtCfg.durationMinutes}
                                  onChange={(e) =>
                                    handleCbtSettingChange(idx, {
                                      durationMinutes: Math.max(0, Math.min(300, Number(e.target.value) || 0)),
                                    })
                                  }
                                  className="w-16 min-h-[32px] px-2 py-1 bg-white border border-slate-200 rounded-md font-mono text-xs text-slate-900"
                                />
                              </label>
                            </div>

                            <button
                              type="button"
                              onClick={() => {
                                if (isNewPortal || !isValidPortalCode(normalizePortalCode(code))) {
                                  setFeedback({
                                    type: 'error',
                                    text: 'Simpan Pengaturan Portal terlebih dahulu sebelum mengelola bank soal dan mengimpor file Word.',
                                  });
                                  return;
                                }
                                setQuestionModalLink(item);
                              }}
                              className="min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 bg-white hover:bg-emerald-50 border border-emerald-300 text-emerald-800 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              <BookOpen className="w-3.5 h-3.5" />
                              <span>
                                Kelola Bank Soal & Import Word
                                {typeof savedCount === 'number' ? ` (${savedCount})` : ''}
                              </span>
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Section 3: Anti-Cheat & Mobile Notification Guard */}
              <div className="space-y-3">
                <h2 className="text-base sm:text-lg font-semibold text-slate-900 pb-1.5 border-b border-slate-100">
                  03. Pengaturan Anti-Curang & Perlindungan HP
                </h2>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="space-y-1">
                    <label htmlFor="max-violations" className="block text-sm font-medium text-slate-700">
                      Batas Maksimal Pelanggaran Pindah Tab
                    </label>
                    <select
                      id="max-violations"
                      value={maxViolations}
                      onChange={(e) => setMaxViolations(Number(e.target.value))}
                      className="w-full min-h-[38px] px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700"
                    >
                      <option value={1}>1 kali (Langsung Kunci)</option>
                      <option value={2}>2 kali peringatan</option>
                      <option value={3}>3 kali peringatan (Disarankan)</option>
                      <option value={5}>5 kali peringatan</option>
                      <option value={10}>10 kali peringatan (Longgar)</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="mobile-grace" className="block text-sm font-medium text-slate-700">
                      Toleransi Pop-Up Notifikasi HP
                    </label>
                    <select
                      id="mobile-grace"
                      value={mobileGraceSeconds}
                      onChange={(e) => setMobileGraceSeconds(Number(e.target.value))}
                      className="w-full min-h-[38px] px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700"
                    >
                      <option value={0}>0 detik (Ketat — langsung hitung pelanggaran)</option>
                      <option value={3}>3 detik (Cerdas — abaikan pop-up kilat HP)</option>
                      <option value={5}>5 detik (Toleransi gangguan notifikasi HP)</option>
                    </select>
                    <p className="text-xs text-slate-500">
                      Jika HP memunculkan pesan pop-up sesaat lalu siswa langsung kembali dalam batas detik ini, hanya dicatat sebagai peringatan ringan tanpa mengunci soal.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <label className="flex items-start gap-2.5 p-3 bg-slate-50 border border-slate-200 rounded-xl cursor-pointer">
                    <input
                      type="checkbox"
                      checked={requireFullscreen}
                      onChange={(e) => setRequireFullscreen(e.target.checked)}
                      className="mt-0.5 w-4 h-4 accent-emerald-700 rounded cursor-pointer"
                    />
                    <div className="space-y-0.5">
                      <span className="block text-sm font-medium text-slate-900">
                        Aktifkan Mode Layar Penuh (Fullscreen)
                      </span>
                      <span className="block text-xs text-slate-500">
                        Meminta perangkat masuk layar penuh saat mengerjakan soal dan memberi peringatan jika keluar.
                      </span>
                    </div>
                  </label>

                  <label className="flex items-start gap-2.5 p-3 bg-slate-50 border border-slate-200 rounded-xl cursor-pointer">
                    <input
                      type="checkbox"
                      checked={blockCopyPaste}
                      onChange={(e) => setBlockCopyPaste(e.target.checked)}
                      className="mt-0.5 w-4 h-4 accent-emerald-700 rounded cursor-pointer"
                    />
                    <div className="space-y-0.5">
                      <span className="block text-sm font-medium text-slate-900">
                        Blokir Klik Kanan & Pintasan Copy/DevTools
                      </span>
                      <span className="block text-xs text-slate-500">
                        Menonaktifkan klik kanan, Ctrl+C, Ctrl+V, dan F12 pada area browser soal.
                      </span>
                    </div>
                  </label>
                </div>

                <div className="space-y-1 max-w-sm">
                  <label htmlFor="proctor-pin" className="block text-sm font-medium text-slate-700">
                    PIN Pengawas untuk Buka Kunci (Opsional)
                  </label>
                  <input
                    id="proctor-pin"
                    type="password"
                    value={proctorPinInput}
                    onChange={(e) => setProctorPinInput(e.target.value)}
                    placeholder={
                      existingPinHash
                        ? 'Biarkan kosong jika tidak mengubah PIN'
                        : 'misal: 123456'
                    }
                    className="w-full min-h-[38px] px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700"
                    autoComplete="new-password"
                  />
                  <p className="text-xs text-slate-500">
                    Jika diisi, siswa yang terkunci karena melewati batas pelanggaran memerlukan PIN ini dari pengawas untuk melanjutkan ujian.
                  </p>
                </div>
              </div>

              {/* Section 4: Exam Access Schedule (Hari, Tanggal, Jam) */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2.5 pb-1.5 border-b border-slate-100">
                  <div className="flex items-center gap-2">
                    <CalendarClock className="w-5 h-5 text-emerald-700" />
                    <h2 className="text-base sm:text-lg font-semibold text-slate-900">
                      04. Pengaturan Waktu Akses Ujian (Hari, Tanggal, Jam)
                    </h2>
                  </div>
                </div>

                <label className="flex items-start gap-2.5 p-3 bg-slate-50 border border-slate-200 rounded-xl cursor-pointer">
                  <input
                    type="checkbox"
                    checked={schedule.enabled}
                    onChange={(e) =>
                      setSchedule((prev) => ({ ...prev, enabled: e.target.checked }))
                    }
                    className="mt-0.5 w-4 h-4 accent-emerald-700 rounded cursor-pointer"
                  />
                  <div className="space-y-0.5">
                    <span className="block text-sm font-semibold text-slate-900">
                      Batasi Waktu Akses Portal Berdasarkan Jadwal
                    </span>
                    <span className="block text-xs text-slate-500">
                      Jika aktif, siswa hanya dapat masuk dan mengerjakan soal pada hari, rentang tanggal, dan jam yang ditentukan.
                    </span>
                  </div>
                </label>

                {schedule.enabled && (
                  <div className="p-3 sm:p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                      <div className="space-y-1.5">
                        <label
                          htmlFor="schedule-start-date"
                          className="block text-xs font-medium text-slate-700"
                        >
                          Tanggal Mulai
                        </label>
                        <input
                          id="schedule-start-date"
                          type="date"
                          value={schedule.startDate}
                          onChange={(e) =>
                            setSchedule((prev) => ({ ...prev, startDate: e.target.value }))
                          }
                          className="w-full min-h-[40px] px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 focus:outline-none focus:border-emerald-700"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label
                          htmlFor="schedule-end-date"
                          className="block text-xs font-medium text-slate-700"
                        >
                          Tanggal Selesai
                        </label>
                        <input
                          id="schedule-end-date"
                          type="date"
                          value={schedule.endDate}
                          onChange={(e) =>
                            setSchedule((prev) => ({ ...prev, endDate: e.target.value }))
                          }
                          className="w-full min-h-[40px] px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 focus:outline-none focus:border-emerald-700"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label
                          htmlFor="schedule-start-time"
                          className="block text-xs font-medium text-slate-700"
                        >
                          Jam Buka Akses
                        </label>
                        <input
                          id="schedule-start-time"
                          type="time"
                          value={schedule.startTime}
                          onChange={(e) =>
                            setSchedule((prev) => ({ ...prev, startTime: e.target.value }))
                          }
                          className="w-full min-h-[40px] px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm font-mono text-slate-900 focus:outline-none focus:border-emerald-700"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label
                          htmlFor="schedule-end-time"
                          className="block text-xs font-medium text-slate-700"
                        >
                          Jam Tutup Akses
                        </label>
                        <input
                          id="schedule-end-time"
                          type="time"
                          value={schedule.endTime}
                          onChange={(e) =>
                            setSchedule((prev) => ({ ...prev, endTime: e.target.value }))
                          }
                          className="w-full min-h-[40px] px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm font-mono text-slate-900 focus:outline-none focus:border-emerald-700"
                        />
                      </div>
                    </div>

                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-medium text-slate-700">
                          Hari Akses yang Diizinkan
                        </span>
                        <div className="flex items-center gap-3 text-xs">
                          <button
                            type="button"
                            onClick={() =>
                              setSchedule((prev) => ({
                                ...prev,
                                allowedDays: [1, 2, 3, 4, 5],
                              }))
                            }
                            className="text-emerald-800 hover:underline cursor-pointer"
                          >
                            Senin–Jumat
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setSchedule((prev) => ({
                                ...prev,
                                allowedDays: [1, 2, 3, 4, 5, 6, 0],
                              }))
                            }
                            className="text-emerald-800 hover:underline cursor-pointer"
                          >
                            Semua Hari
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {DAY_OPTIONS.map((opt) => {
                          const selected = schedule.allowedDays.includes(opt.day);
                          return (
                            <button
                              key={opt.day}
                              type="button"
                              onClick={() => toggleAllowedDay(opt.day)}
                              className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                                selected
                                  ? 'bg-emerald-700 border-emerald-700 text-white'
                                  : 'bg-white border-slate-200 text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="pt-2 border-t border-slate-200 text-xs text-slate-600">
                      <span className="font-semibold text-slate-800">Ringkasan Jadwal: </span>
                      <span>{formatScheduleSummary(schedule)}</span>
                    </div>
                  </div>
                )}
              </div>

              {/* Submit Button */}
              <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-slate-500">
                  Perubahan langsung aktif pada link pendek siswa setelah disimpan.
                </p>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[40px] inline-flex items-center gap-2 px-5 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-400 text-white text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Save className="w-4 h-4" />
                  <span>{saving ? 'Menyimpan...' : 'Simpan Pengaturan Portal'}</span>
                </button>
              </div>
            </form>
          )}

          {activeTab === 'sessions' && (
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
                <div>
                  <h2 className="text-lg font-semibold text-slate-900">
                    Pengawasan Siswa Login — {code}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                    Pantau siswa yang sedang login. Jika HP/PC siswa hang atau error, klik <strong>Reset Login</strong> agar siswa bisa masuk kembali tanpa kehilangan daftar soal yang sudah selesai.
                  </p>
                </div>
              </div>

              {/* Summary Strip (clean unboxed metrics with hairline dividers) */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 py-3 px-4 bg-slate-50 border border-slate-200 rounded-xl text-xs">
                <div>
                  <span className="text-slate-500 block">Total Login</span>
                  <span className="text-lg font-bold text-slate-900 font-mono tabular-nums">
                    {sessionStats.total}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Sedang Aktif</span>
                  <span className="text-lg font-bold text-emerald-700 font-mono tabular-nums">
                    {sessionStats.active}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Terkunci</span>
                  <span className="text-lg font-bold text-rose-700 font-mono tabular-nums">
                    {sessionStats.locked}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Siap Login Ulang</span>
                  <span className="text-lg font-bold text-amber-700 font-mono tabular-nums">
                    {sessionStats.reset}
                  </span>
                </div>
              </div>

              {/* Filters */}
              <div className="flex flex-col sm:flex-row gap-3 justify-between">
                <input
                  type="search"
                  value={searchSession}
                  onChange={(e) => setSearchSession(e.target.value)}
                  placeholder="Cari nama siswa, kelas, atau mata pelajaran..."
                  className="flex-1 min-h-[38px] px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-900 focus:outline-none focus:border-emerald-700"
                />
                <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
                  {(
                    [
                      ['all', 'Semua'],
                      ['active', 'Aktif'],
                      ['locked', 'Terkunci'],
                      ['reset', 'Di-reset'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setSessionFilter(val)}
                      className={`px-3 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                        sessionFilter === val
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {sessionsError && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
                  {sessionsError}
                </div>
              )}

              {filteredSessions.length === 0 ? (
                <div className="py-12 text-center space-y-2">
                  <Users className="w-8 h-8 text-slate-300 mx-auto" />
                  <p className="text-sm font-medium text-slate-700">
                    Belum ada siswa yang tercatat login pada portal ini
                  </p>
                  <p className="text-xs text-slate-500">
                    Saat siswa masuk menggunakan link pendek, status login dan progres soalnya akan tampil real-time di sini.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                        <th className="py-2.5 pr-4">Siswa</th>
                        <th className="py-2.5 px-3">Status & Mapel</th>
                        <th className="py-2.5 px-3 text-right">Progres</th>
                        <th className="py-2.5 px-3 text-right">Pelanggaran</th>
                        <th className="py-2.5 px-3">Aktivitas</th>
                        <th className="py-2.5 pl-3 text-right">Aksi Pengawas</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {filteredSessions.map((s) => {
                        const statusText =
                          s.status === 'in_exam'
                            ? `Mengerjakan: ${s.currentSubjectName || '-'}`
                            : s.status === 'online'
                              ? 'Di Menu Soal'
                              : s.status === 'locked'
                                ? 'Terkunci'
                                : s.status === 'reset'
                                  ? 'Di-reset (Siap Login Ulang)'
                                  : 'Selesai';

                        const statusColor =
                          s.status === 'locked'
                            ? 'text-rose-700 font-semibold'
                            : s.status === 'reset'
                              ? 'text-amber-700 font-semibold'
                              : s.status === 'in_exam' || s.status === 'online'
                                ? 'text-emerald-700 font-semibold'
                                : 'text-slate-600 font-medium';

                        const isAlreadyReset = s.status === 'reset' && !s.activeDeviceToken;

                        return (
                          <tr key={s.sessionId} className="hover:bg-slate-50/80">
                            <td className="py-3 pr-4">
                              <div className="font-semibold text-slate-900">{s.studentName}</div>
                              <div className="text-slate-500">
                                {s.studentClass || '-'}
                                {s.studentNumber ? ` · No. ${s.studentNumber}` : ''} ·{' '}
                                {s.deviceType === 'mobile' ? 'HP' : 'PC'} · Login {s.loginCount || 1}x
                              </div>
                            </td>
                            <td className="py-3 px-3">
                              <div className={statusColor}>{statusText}</div>
                              <div className="text-slate-500 truncate max-w-[200px]">
                                {s.lastDetail}
                              </div>
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                              {s.completedLinkIds?.length || 0}/{links.length} soal
                            </td>
                            <td
                              className={`py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap ${
                                s.violationCount > 0 ? 'text-rose-700 font-semibold' : 'text-slate-600'
                              }`}
                            >
                              {s.violationCount || 0}x
                            </td>
                            <td className="py-3 px-3 text-slate-500 whitespace-nowrap tabular-nums">
                              {formatTimestampShort(s.lastSeenAt)}
                            </td>
                            <td className="py-3 pl-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  disabled={isAlreadyReset || resettingSessionId === s.sessionId}
                                  onClick={() => handleResetLogin(s)}
                                  className="min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 bg-amber-50 hover:bg-amber-100 disabled:bg-slate-100 disabled:text-slate-400 border border-amber-200 disabled:border-slate-200 text-amber-900 text-xs font-semibold rounded-md transition-colors cursor-pointer disabled:cursor-not-allowed"
                                  title="Reset status login siswa jika perangkat hang/error tanpa menghapus progres"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  <span>
                                    {resettingSessionId === s.sessionId
                                      ? 'Mereset...'
                                      : isAlreadyReset
                                        ? 'Sudah Direset'
                                        : 'Reset Login'}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => deleteStudentSession(code, s.sessionId)}
                                  className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-md text-slate-400 hover:text-rose-700 hover:bg-rose-50 cursor-pointer"
                                  title="Hapus baris sesi"
                                  aria-label={`Hapus sesi ${s.studentName}`}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {activeTab === 'monitor' && (
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100">
                <div>
                  <h2 className="text-lg font-semibold text-slate-900">
                    Log Aktivitas & Anti-Curang — {code}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Pembaruan otomatis secara real-time saat siswa membuka atau keluar dari soal.
                  </p>
                </div>

                {events.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      clearPortalEvents(
                        code,
                        events.map((e) => e.id).filter((id): id is string => Boolean(id)),
                      )
                    }
                    className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-rose-50 border border-slate-200 hover:border-rose-200 rounded-lg text-xs font-medium text-rose-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Bersihkan Log</span>
                  </button>
                )}
              </div>

              {/* Filters */}
              <div className="flex flex-col sm:flex-row gap-3 justify-between">
                <input
                  type="search"
                  value={searchStudent}
                  onChange={(e) => setSearchStudent(e.target.value)}
                  placeholder="Cari nama siswa, kelas, atau mata pelajaran..."
                  className="flex-1 min-h-[38px] px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-900 focus:outline-none focus:border-emerald-700"
                />
                <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
                  {(
                    [
                      ['all', 'Semua'],
                      ['violation', 'Pelanggaran'],
                      ['brief_interruption', 'Gangguan HP'],
                      ['completed', 'Selesai'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setEventFilter(val)}
                      className={`px-3 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                        eventFilter === val
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {eventsError && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
                  {eventsError}
                </div>
              )}

              {filteredEvents.length === 0 ? (
                <div className="py-12 text-center space-y-2">
                  <ShieldAlert className="w-8 h-8 text-slate-300 mx-auto" />
                  <p className="text-sm font-medium text-slate-700">
                    Belum ada catatan aktivitas untuk filter ini
                  </p>
                  <p className="text-xs text-slate-500">
                    Saat siswa membuka link pendek dan mulai mengerjakan soal, aktivitasnya akan tercatat di sini.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                        <th className="py-2.5 pr-4">Siswa</th>
                        <th className="py-2.5 px-3">Mapel</th>
                        <th className="py-2.5 px-3">Status</th>
                        <th className="py-2.5 px-3">Keterangan</th>
                        <th className="py-2.5 pl-3 text-right">Hitungan</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {filteredEvents.map((ev) => {
                        const statusLabel =
                          ev.eventType === 'violation'
                            ? 'Pelanggaran'
                            : ev.eventType === 'locked'
                              ? 'Terkunci'
                              : ev.eventType === 'brief_interruption'
                                ? 'Gangguan Singkat'
                                : ev.eventType === 'completed'
                                  ? 'Selesai'
                                  : 'Mulai';

                        const statusColor =
                          ev.eventType === 'violation' || ev.eventType === 'locked'
                            ? 'text-rose-700 font-semibold'
                            : ev.eventType === 'brief_interruption'
                              ? 'text-amber-700 font-semibold'
                              : ev.eventType === 'completed'
                                ? 'text-emerald-700 font-semibold'
                                : 'text-slate-600';

                        return (
                          <tr key={ev.id} className="hover:bg-slate-50/80">
                            <td className="py-3 pr-4">
                              <div className="font-semibold text-slate-900">{ev.studentName}</div>
                              <div className="text-slate-500">
                                {ev.studentClass || '-'}
                                {ev.studentNumber ? ` · No. ${ev.studentNumber}` : ''} ·{' '}
                                {ev.deviceType === 'mobile' ? 'HP' : 'PC'}
                              </div>
                            </td>
                            <td className="py-3 px-3 text-slate-700 font-medium">
                              {ev.subjectName}
                            </td>
                            <td className={`py-3 px-3 whitespace-nowrap ${statusColor}`}>
                              {statusLabel}
                            </td>
                            <td className="py-3 px-3 text-slate-600 max-w-xs">
                              {ev.detail}
                            </td>
                            <td className="py-3 pl-3 text-right font-mono tabular-nums text-slate-700">
                              {ev.violationCount}x
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {activeTab === 'participants' && !isNewPortal && isValidPortalCode(code) && (
            <Suspense
              fallback={
                <div className="bg-white border border-slate-200 rounded-xl p-6 text-sm text-slate-500">
                  Memuat daftar kartu &amp; peserta...
                </div>
              }
            >
              <ParticipantCardManager
                portalCode={code}
                schoolName={schoolName}
                schoolLogoDataUrl={schoolLogoDataUrl}
                portalTitle={title}
                totalSubjectsCount={links.length}
                requireParticipantPassword={requireParticipantPassword}
                onToggleRequirePassword={handleToggleRequirePassword}
                sessions={sessions}
              />
            </Suspense>
          )}

          {activeTab === 'grades' && !isNewPortal && isValidPortalCode(code) && (
            <Suspense
              fallback={
                <div className="bg-white border border-slate-200 rounded-xl p-6 text-sm text-slate-500">
                  Memuat rekap nilai CBT...
                </div>
              }
            >
              <CbtGradesTab portalCode={code} links={links} schoolLevel={schoolLevel} />
            </Suspense>
          )}
        </div>
      </div>

      {questionModalLink && !isNewPortal && isValidPortalCode(code) && (
        <Suspense
          fallback={
            <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
              <div className="bg-white rounded-xl px-5 py-4 text-sm font-medium text-slate-700 shadow-lg">
                Memuat editor bank soal...
              </div>
            </div>
          }
        >
          <CbtQuestionBankModal
            portalCode={code}
            examId={questionModalLink.id}
            examName={questionModalLink.name || questionModalLink.id}
            schoolLevel={schoolLevel}
            onClose={() => setQuestionModalLink(null)}
            onSaved={(count) =>
              setSavedQuestionCounts((prev) => ({
                ...prev,
                [questionModalLink.id]: count,
              }))
            }
          />
        </Suspense>
      )}
    </div>
  );
}
