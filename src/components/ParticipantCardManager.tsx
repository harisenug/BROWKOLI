import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  KeyRound,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  deletePortalParticipant,
  importPortalParticipants,
  regenerateAllParticipantPasswords,
  subscribePortalParticipants,
  upsertPortalParticipant,
} from '../services/portalService';
import {
  BLUEPRINT_LIMITS,
  type ExamParticipant,
  type StudentSession,
} from '../types';
import {
  buildShortUrl,
  buildStudentSessionId,
  generateExamPassword,
} from '../utils/examUtils';

interface ParticipantCardManagerProps {
  portalCode: string;
  schoolName: string;
  schoolLogoDataUrl: string;
  portalTitle: string;
  totalSubjectsCount: number;
  requireParticipantPassword: boolean;
  onToggleRequirePassword: (next: boolean) => Promise<void>;
  sessions: StudentSession[];
}

const DEFAULT_CREST_URL = '/src/assets/images/default_school_crest_1797224328607.jpg';

function normalizeKey(value: string | undefined): string {
  return (value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function escapeCsvCell(value: string): string {
  const safe = value.replace(/"/g, '""');
  return `"${safe}"`;
}

export function ParticipantCardManager({
  portalCode,
  schoolName,
  schoolLogoDataUrl,
  portalTitle,
  totalSubjectsCount,
  requireParticipantPassword,
  onToggleRequirePassword,
  sessions,
}: ParticipantCardManagerProps) {
  const [participants, setParticipants] = useState<ExamParticipant[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Filters & view state
  const [searchText, setSearchText] = useState('');
  const [crossCheckFilter, setCrossCheckFilter] = useState<
    'all' | 'logged_in' | 'not_logged_in' | 'locked' | 'unregistered'
  >('all');
  const [showPasswords, setShowPasswords] = useState(false);
  const [showCardPreview, setShowCardPreview] = useState(false);
  const [togglingReqPass, setTogglingReqPass] = useState(false);

  // Single participant form (Add / Edit)
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [previousCheckHash, setPreviousCheckHash] = useState<string | undefined>(undefined);
  const [formName, setFormName] = useState('');
  const [formClass, setFormClass] = useState('');
  const [formNumber, setFormNumber] = useState('');
  const [formRoom, setFormRoom] = useState('');
  const [formPassword, setFormPassword] = useState('');
  const [savingForm, setSavingForm] = useState(false);

  // Bulk import paste
  const [showImport, setShowImport] = useState(false);
  const [importText, setImportText] = useState('');
  const [autoGenPassOnImport, setAutoGenPassOnImport] = useState(true);
  const [importing, setImporting] = useState(false);
  const [regeneratingAll, setRegeneratingAll] = useState(false);

  useEffect(() => {
    if (!portalCode) return;
    setLoading(true);
    setError(null);
    const unsub = subscribePortalParticipants(
      portalCode,
      (list) => {
        setParticipants(list);
        setLoading(false);
      },
      (err) => {
        setError(err.message);
        setLoading(false);
      },
    );
    return unsub;
  }, [portalCode]);

  // Match participants with real-time StudentSessions
  const { participantRows, unregisteredSessions, stats } = useMemo(() => {
    const matchedSessionIds = new Set<string>();

    const findMatchingSession = (p: ExamParticipant): StudentSession | null => {
      const targetSessId = buildStudentSessionId(p.studentName, p.studentClass, p.studentNumber);
      const exactById = sessions.find((s) => s.sessionId === targetSessId);
      if (exactById) return exactById;

      const pNum = normalizeKey(p.studentNumber);
      if (pNum) {
        const byNum = sessions.find((s) => normalizeKey(s.studentNumber) === pNum);
        if (byNum) return byNum;
      }

      const pName = normalizeKey(p.studentName);
      const pClass = normalizeKey(p.studentClass);
      const byNameClass = sessions.find(
        (s) =>
          normalizeKey(s.studentName) === pName &&
          (!pClass || !normalizeKey(s.studentClass) || normalizeKey(s.studentClass) === pClass),
      );
      return byNameClass || null;
    };

    const rows = participants.map((p) => {
      const matched = findMatchingSession(p);
      if (matched) matchedSessionIds.add(matched.sessionId);
      return { participant: p, session: matched };
    });

    const unregistered = sessions.filter((s) => !matchedSessionIds.has(s.sessionId));

    const loggedInCount = rows.filter((r) => r.session !== null).length;
    const lockedCount = rows.filter((r) => r.session?.status === 'locked').length;
    const notLoggedInCount = rows.length - loggedInCount;

    return {
      participantRows: rows,
      unregisteredSessions: unregistered,
      stats: {
        total: rows.length,
        loggedIn: loggedInCount,
        notLoggedIn: notLoggedInCount,
        locked: lockedCount,
        unregistered: unregistered.length,
      },
    };
  }, [participants, sessions]);

  const filteredRows = useMemo(() => {
    return participantRows.filter(({ participant: p, session }) => {
      if (crossCheckFilter === 'logged_in' && !session) return false;
      if (crossCheckFilter === 'not_logged_in' && session !== null) return false;
      if (crossCheckFilter === 'locked' && session?.status !== 'locked') return false;
      if (crossCheckFilter === 'unregistered') return false;

      if (searchText.trim()) {
        const q = searchText.toLowerCase();
        return (
          p.studentName.toLowerCase().includes(q) ||
          p.studentClass.toLowerCase().includes(q) ||
          p.studentNumber.toLowerCase().includes(q) ||
          p.room.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [participantRows, crossCheckFilter, searchText]);

  const filteredUnregistered = useMemo(() => {
    if (!searchText.trim()) return unregisteredSessions;
    const q = searchText.toLowerCase();
    return unregisteredSessions.filter(
      (s) =>
        s.studentName.toLowerCase().includes(q) ||
        s.studentClass.toLowerCase().includes(q) ||
        (s.studentNumber || '').toLowerCase().includes(q),
    );
  }, [unregisteredSessions, searchText]);

  const openAddForm = () => {
    setEditingId(undefined);
    setPreviousCheckHash(undefined);
    setFormName('');
    setFormClass('');
    setFormNumber('');
    setFormRoom('');
    setFormPassword(requireParticipantPassword ? generateExamPassword(6) : '');
    setShowForm(true);
    setShowImport(false);
    setError(null);
  };

  const openEditForm = (p: ExamParticipant) => {
    setEditingId(p.id);
    setPreviousCheckHash(p.checkHash || undefined);
    setFormName(p.studentName);
    setFormClass(p.studentClass);
    setFormNumber(p.studentNumber);
    setFormRoom(p.room);
    setFormPassword(p.password);
    setShowForm(true);
    setShowImport(false);
    setError(null);
  };

  const handleSaveParticipant = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (!formName.trim()) {
      setError('Nama lengkap peserta wajib diisi.');
      return;
    }

    if (formPassword.trim() && !formNumber.trim()) {
      setError('No. Peserta / NIS / Absen wajib diisi jika peserta menggunakan Password Ujian.');
      return;
    }

    setSavingForm(true);
    try {
      await upsertPortalParticipant(portalCode, {
        id: editingId,
        studentName: formName,
        studentClass: formClass,
        studentNumber: formNumber,
        room: formRoom,
        password: formPassword,
        previousCheckHash,
      });
      setShowForm(false);
      setNotice(
        editingId
          ? `Data peserta "${formName.trim()}" berhasil diperbarui.`
          : `Peserta "${formName.trim()}" berhasil ditambahkan ke daftar kartu ujian.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan data peserta.');
    } finally {
      setSavingForm(false);
    }
  };

  const handleBulkImport = async () => {
    setError(null);
    setNotice(null);
    const lines = importText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length === 0) {
      setError('Tempelkan daftar peserta terlebih dahulu.');
      return;
    }

    const parsedRows: Array<{
      studentName: string;
      studentClass: string;
      studentNumber: string;
      room: string;
      password: string;
    }> = [];

    lines.forEach((line, idx) => {
      const cols = line.includes('\t')
        ? line.split('\t')
        : line.includes(';')
          ? line.split(';')
          : line.split(',');
      const trimmed = cols.map((c) => c.trim().replace(/^["']|["']$/g, ''));

      // Skip obvious header row
      if (
        idx === 0 &&
        /^(nama|name|no\.?\s*peserta)/i.test(trimmed[0] || '')
      ) {
        return;
      }

      const name = trimmed[0] || '';
      if (!name) return;
      const cls = trimmed[1] || '';
      const num = trimmed[2] || '';
      const room = trimmed[3] || '';
      let pass = trimmed[4] || '';
      if (!pass && autoGenPassOnImport && num) {
        pass = generateExamPassword(6);
      }

      parsedRows.push({
        studentName: name,
        studentClass: cls,
        studentNumber: num,
        room,
        password: pass,
      });
    });

    if (parsedRows.length === 0) {
      setError('Tidak ditemukan baris peserta yang valid. Format: Nama, Kelas, No Peserta, Ruang, Password');
      return;
    }

    setImporting(true);
    try {
      const count = await importPortalParticipants(portalCode, parsedRows);
      setImportText('');
      setShowImport(false);
      setNotice(`${count} peserta berhasil diimpor dan siap dicetak kartunya.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengimpor daftar peserta.');
    } finally {
      setImporting(false);
    }
  };

  const handleRegenerateAllPasswords = async () => {
    if (participants.length === 0) return;
    setError(null);
    setNotice(null);
    setRegeneratingAll(true);
    try {
      await regenerateAllParticipantPasswords(portalCode, participants);
      setNotice(`Password acak baru berhasil dibuat untuk ${participants.length} peserta.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat ulang password peserta.');
    } finally {
      setRegeneratingAll(false);
    }
  };

  const handleDeleteParticipant = async (p: ExamParticipant) => {
    setError(null);
    setNotice(null);
    try {
      await deletePortalParticipant(portalCode, p);
      setNotice(`Peserta "${p.studentName}" dihapus.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus peserta.');
    }
  };

  const handleTogglePasswordReq = async (checked: boolean) => {
    setTogglingReqPass(true);
    setError(null);
    try {
      await onToggleRequirePassword(checked);
      setNotice(
        checked
          ? 'Mode Wajib Password Kartu Ujian diaktifkan. Siswa harus memasukkan No. Peserta & Password saat login.'
          : 'Mode Password Kartu Ujian dinonaktifkan (opsional).',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengubah pengaturan password peserta.');
    } finally {
      setTogglingReqPass(false);
    }
  };

  const handleExportCsv = () => {
    const header = [
      'No. Peserta / NIS / Absen',
      'Nama Lengkap',
      'Kelas',
      'Ruang',
      'Password Kartu',
      'Status Kehadiran',
      'Progres Soal',
      'Pelanggaran',
    ];
    const lines = [header.map(escapeCsvCell).join(',')];

    participantRows.forEach(({ participant: p, session }) => {
      const statusStr = !session
        ? 'Belum Login'
        : session.status === 'locked'
          ? 'Terkunci'
          : session.status === 'reset'
            ? 'Di-reset'
            : session.status === 'in_exam'
              ? `Mengerjakan ${session.currentSubjectName}`
              : 'Sudah Login';
      const progressStr = session
        ? `${session.completedLinkIds?.length || 0}/${totalSubjectsCount}`
        : `0/${totalSubjectsCount}`;
      const violStr = session ? String(session.violationCount || 0) : '0';

      lines.push(
        [
          p.studentNumber,
          p.studentName,
          p.studentClass,
          p.room,
          p.password,
          statusStr,
          progressStr,
          violStr,
        ]
          .map(escapeCsvCell)
          .join(','),
      );
    });

    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `peserta-kroscek-${portalCode}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const portalShortUrl = buildShortUrl(portalCode);

  return (
    <div className="space-y-6">
      {/* Main Screen Controls (hidden when printing A4 cards) */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6 print:hidden">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b border-slate-100">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              Kartu Ujian, Password & Kroscek Peserta — {portalCode}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
              Buat daftar peserta resmi, cetak kartu ujian A4 beserta password opsional, dan kroscek langsung siapa yang sudah atau belum login.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={openAddForm}
              className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Tambah Peserta</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setShowImport((v) => !v);
                setShowForm(false);
              }}
              className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-medium rounded-lg transition-colors cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Import CSV / Excel</span>
            </button>

            <button
              type="button"
              disabled={participants.length === 0}
              onClick={() => window.print()}
              className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer disabled:cursor-not-allowed"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Cetak Kartu (A4)</span>
            </button>
          </div>
        </div>

        {/* Optional Password Enforcement Toggle */}
        <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              disabled={togglingReqPass}
              checked={requireParticipantPassword}
              onChange={(e) => handleTogglePasswordReq(e.target.checked)}
              className="mt-0.5 w-4 h-4 accent-emerald-700 rounded cursor-pointer"
            />
            <div className="space-y-0.5">
              <span className="block text-sm font-semibold text-slate-900">
                Wajibkan Password Kartu Ujian saat Siswa Login (Opsional)
              </span>
              <span className="block text-xs text-slate-500">
                Jika aktif, siswa wajib memasukkan <strong>No. Peserta / NIS</strong> dan <strong>Password</strong> yang tertera di Kartu Ujian agar bisa masuk ruang soal.
              </span>
            </div>
          </label>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={participants.length === 0 || regeneratingAll}
              onClick={handleRegenerateAllPasswords}
              className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-slate-100 disabled:opacity-50 border border-slate-200 rounded-lg text-xs font-medium text-slate-700 transition-colors cursor-pointer"
              title="Buat password acak 6 karakter untuk semua peserta"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${regeneratingAll ? 'animate-spin' : ''}`} />
              <span>Acak Semua Password</span>
            </button>

            <button
              type="button"
              disabled={participants.length === 0}
              onClick={handleExportCsv}
              className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-slate-100 disabled:opacity-50 border border-slate-200 rounded-lg text-xs font-medium text-slate-700 transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Unduh Kroscek (.csv)</span>
            </button>
          </div>
        </div>

        {error && (
          <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
            {error}
          </div>
        )}
        {notice && (
          <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900">
            {notice}
          </div>
        )}

        {/* Add / Edit Single Participant Form */}
        {showForm && (
          <form
            onSubmit={handleSaveParticipant}
            className="p-4 sm:p-5 bg-emerald-50/40 border border-emerald-200 rounded-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                {editingId ? 'Edit Data Peserta' : 'Tambah Peserta Baru'}
              </h3>
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div className="lg:col-span-2 space-y-1">
                <label className="block text-xs font-medium text-slate-700">
                  Nama Lengkap Siswa *
                </label>
                <input
                  type="text"
                  value={formName}
                  maxLength={BLUEPRINT_LIMITS.STUDENT_NAME_MAX}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder="contoh: Ahmad Fauzan"
                  className="w-full min-h-[38px] px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-900"
                  required
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700">Kelas</label>
                <input
                  type="text"
                  value={formClass}
                  maxLength={BLUEPRINT_LIMITS.STUDENT_CLASS_MAX}
                  onChange={(e) => setFormClass(e.target.value)}
                  placeholder="misal: IX-A / XI IPA 1"
                  className="w-full min-h-[38px] px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-900"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700">
                  No. Peserta / NIS / Absen
                </label>
                <input
                  type="text"
                  value={formNumber}
                  maxLength={BLUEPRINT_LIMITS.STUDENT_NUMBER_MAX}
                  onChange={(e) => setFormNumber(e.target.value)}
                  placeholder="misal: 01-0014"
                  className="w-full min-h-[38px] px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-mono text-slate-900"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700">Ruang Ujian</label>
                <input
                  type="text"
                  value={formRoom}
                  maxLength={BLUEPRINT_LIMITS.PARTICIPANT_ROOM_MAX}
                  onChange={(e) => setFormRoom(e.target.value)}
                  placeholder="misal: Ruang 01"
                  className="w-full min-h-[38px] px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-900"
                />
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
              <div className="space-y-1 max-w-xs w-full">
                <label className="block text-xs font-medium text-slate-700">
                  Password Kartu Ujian (Opsional)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={formPassword}
                    maxLength={BLUEPRINT_LIMITS.PARTICIPANT_PASSWORD_MAX}
                    onChange={(e) => setFormPassword(e.target.value)}
                    placeholder="Kosongkan jika tanpa password"
                    className="flex-1 min-h-[38px] px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-mono text-slate-900"
                  />
                  <button
                    type="button"
                    onClick={() => setFormPassword(generateExamPassword(6))}
                    className="min-h-[38px] px-3 py-1.5 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg text-xs font-medium text-slate-700 cursor-pointer shrink-0"
                  >
                    Acak
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowForm(false)}
                  className="min-h-[38px] px-4 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-700 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingForm}
                  className="min-h-[38px] px-4 py-1.5 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-400 text-white rounded-lg text-xs font-semibold cursor-pointer"
                >
                  {savingForm ? 'Menyimpan...' : editingId ? 'Simpan Perubahan' : 'Tambahkan'}
                </button>
              </div>
            </div>
          </form>
        )}

        {/* Bulk CSV / Excel Paste Importer */}
        {showImport && (
          <div className="p-4 sm:p-5 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Import Daftar Peserta dari Excel / CSV
                </h3>
                <p className="text-xs text-slate-500">
                  Salin kolom dari Excel atau ketik dengan urutan:{' '}
                  <span className="font-mono text-slate-700">
                    Nama Lengkap, Kelas, No. Peserta, Ruang, Password (opsional)
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowImport(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <textarea
              rows={6}
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder={`Ahmad Fauzan, IX-A, 01-0001, Ruang 01\nSiti Nurhaliza, IX-A, 01-0002, Ruang 01, ABC123`}
              className="w-full p-3 bg-white border border-slate-200 rounded-lg text-xs font-mono text-slate-900 focus:outline-none focus:border-emerald-700"
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoGenPassOnImport}
                  onChange={(e) => setAutoGenPassOnImport(e.target.checked)}
                  className="w-4 h-4 accent-emerald-700 rounded cursor-pointer"
                />
                <span>Otomatis buat password acak jika kolom password kosong</span>
              </label>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setImportText(
                      'Nama Lengkap, Kelas, No Peserta, Ruang, Password\nAhmad Fauzan, XI IPA 1, 2026-001, Ruang 01, \nBudi Santoso, XI IPA 1, 2026-002, Ruang 01, \nCitra Lestari, XI IPA 2, 2026-003, Ruang 02, ',
                    )
                  }
                  className="min-h-[36px] px-3 py-1.5 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg text-xs font-medium text-slate-700 cursor-pointer"
                >
                  Isi Contoh
                </button>
                <button
                  type="button"
                  disabled={importing}
                  onClick={handleBulkImport}
                  className="min-h-[36px] px-4 py-1.5 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-400 text-white rounded-lg text-xs font-semibold cursor-pointer"
                >
                  {importing ? 'Mengimpor...' : 'Simpan Daftar Peserta'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Cross-Check Stats Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 py-3 px-4 bg-slate-50 border border-slate-200 rounded-xl text-xs">
          <div>
            <span className="text-slate-500 block">Peserta Terdaftar</span>
            <span className="text-lg font-bold text-slate-900 font-mono tabular-nums">
              {stats.total}
            </span>
          </div>
          <div>
            <span className="text-slate-500 block">Sudah Login</span>
            <span className="text-lg font-bold text-emerald-700 font-mono tabular-nums">
              {stats.loggedIn}
            </span>
          </div>
          <div>
            <span className="text-slate-500 block">Belum Login</span>
            <span className="text-lg font-bold text-slate-700 font-mono tabular-nums">
              {stats.notLoggedIn}
            </span>
          </div>
          <div>
            <span className="text-slate-500 block">Terkunci</span>
            <span className="text-lg font-bold text-rose-700 font-mono tabular-nums">
              {stats.locked}
            </span>
          </div>
          <div>
            <span className="text-slate-500 block">Di Luar Daftar</span>
            <span className="text-lg font-bold text-amber-700 font-mono tabular-nums">
              {stats.unregistered}
            </span>
          </div>
        </div>

        {/* Search, Filter & Toggle Password / Card Preview */}
        <div className="flex flex-col lg:flex-row gap-3 justify-between">
          <input
            type="search"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="Cari nama, kelas, no. peserta, atau ruang..."
            className="flex-1 min-h-[38px] px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-900 focus:outline-none focus:border-emerald-700"
          />

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
              {(
                [
                  ['all', 'Semua'],
                  ['logged_in', 'Sudah Login'],
                  ['not_logged_in', 'Belum Login'],
                  ['locked', 'Terkunci'],
                  ['unregistered', `Di Luar Daftar (${stats.unregistered})`],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setCrossCheckFilter(val)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                    crossCheckFilter === val
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setShowPasswords((v) => !v)}
              className="min-h-[34px] inline-flex items-center gap-1.5 px-2.5 py-1 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium text-slate-700 cursor-pointer"
              title="Tampilkan atau sembunyikan password di layar"
            >
              {showPasswords ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              <span>{showPasswords ? 'Sembunyikan' : 'Lihat Password'}</span>
            </button>

            <button
              type="button"
              disabled={participants.length === 0}
              onClick={() => setShowCardPreview((v) => !v)}
              className={`min-h-[34px] inline-flex items-center gap-1.5 px-2.5 py-1 border rounded-lg text-xs font-medium cursor-pointer disabled:opacity-50 ${
                showCardPreview
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-700'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>{showCardPreview ? 'Lihat Tabel Kroscek' : 'Pratinjau Kartu'}</span>
            </button>
          </div>
        </div>

        {/* Participant Table / Unregistered Sessions */}
        {loading ? (
          <div className="py-10 text-center text-xs text-slate-500">
            Memuat daftar peserta...
          </div>
        ) : crossCheckFilter === 'unregistered' ? (
          filteredUnregistered.length === 0 ? (
            <div className="py-10 text-center space-y-1.5">
              <UserCheck className="w-8 h-8 text-emerald-600 mx-auto" />
              <p className="text-sm font-medium text-slate-800">
                Semua siswa yang login cocok dengan daftar peserta
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 font-semibold">
                    <th className="py-2.5 pr-4">Nama & Kelas (Sesi Login)</th>
                    <th className="py-2.5 px-3">No. Peserta Input</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 pl-3 text-right">Catatan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredUnregistered.map((s) => (
                    <tr key={s.sessionId} className="hover:bg-amber-50/40">
                      <td className="py-3 pr-4">
                        <div className="font-semibold text-slate-900">{s.studentName}</div>
                        <div className="text-slate-500">{s.studentClass || '-'}</div>
                      </td>
                      <td className="py-3 px-3 font-mono text-slate-700">
                        {s.studentNumber || '-'}
                      </td>
                      <td className="py-3 px-3 text-amber-800 font-medium">
                        {s.status === 'in_exam'
                          ? `Mengerjakan ${s.currentSubjectName}`
                          : s.status === 'locked'
                            ? 'Terkunci'
                            : 'Sudah Login'}
                      </td>
                      <td className="py-3 pl-3 text-right text-slate-500">
                        Belum ada di daftar kartu peserta
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : !showCardPreview && filteredRows.length === 0 ? (
          <div className="py-12 text-center space-y-2">
            <Users className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-sm font-medium text-slate-700">
              {participants.length === 0
                ? 'Belum ada daftar peserta terdaftar'
                : 'Tidak ada peserta yang cocok dengan filter'}
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Tambahkan peserta satu per satu atau tempelkan dari Excel/CSV untuk membuat Kartu Ujian dan memantau kroscek kehadiran secara real-time.
            </p>
          </div>
        ) : !showCardPreview ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 font-semibold">
                  <th className="py-2.5 pr-3">No. Peserta / Ruang</th>
                  <th className="py-2.5 px-3">Nama & Kelas</th>
                  <th className="py-2.5 px-3">Password Kartu</th>
                  <th className="py-2.5 px-3">Kroscek Kehadiran</th>
                  <th className="py-2.5 pl-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRows.map(({ participant: p, session }) => {
                  const statusBadge = !session ? (
                    <span className="inline-flex items-center gap-1 text-slate-500 font-medium">
                      <AlertCircle className="w-3.5 h-3.5 text-slate-400" />
                      <span>Belum Login</span>
                    </span>
                  ) : session.status === 'locked' ? (
                    <span className="inline-flex items-center gap-1 text-rose-700 font-semibold">
                      <AlertCircle className="w-3.5 h-3.5" />
                      <span>Terkunci ({session.violationCount}x)</span>
                    </span>
                  ) : session.status === 'reset' ? (
                    <span className="inline-flex items-center gap-1 text-amber-700 font-semibold">
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Di-reset Pengawas</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>
                        {session.status === 'in_exam'
                          ? `Mengerjakan ${session.currentSubjectName}`
                          : 'Sudah Login'}
                      </span>
                    </span>
                  );

                  return (
                    <tr key={p.id} className="hover:bg-slate-50/80">
                      <td className="py-3 pr-3">
                        <div className="font-mono font-semibold text-slate-900">
                          {p.studentNumber || '-'}
                        </div>
                        <div className="text-slate-500">{p.room || '-'}</div>
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-semibold text-slate-900">{p.studentName}</div>
                        <div className="text-slate-500">{p.studentClass || '-'}</div>
                      </td>
                      <td className="py-3 px-3 font-mono text-slate-700">
                        {p.password ? (
                          showPasswords ? (
                            <span className="px-2 py-0.5 bg-slate-100 border border-slate-200 rounded text-slate-900">
                              {p.password}
                            </span>
                          ) : (
                            <span className="text-slate-400">••••••</span>
                          )
                        ) : (
                          <span className="text-slate-400 font-sans">Tanpa password</span>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <div>{statusBadge}</div>
                        {session && (
                          <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                            Progres {session.completedLinkIds?.length || 0}/{totalSubjectsCount} soal ·{' '}
                            {session.deviceType === 'mobile' ? 'HP' : 'PC'}
                          </div>
                        )}
                      </td>
                      <td className="py-3 pl-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditForm(p)}
                            className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                            title="Edit peserta"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteParticipant(p)}
                            className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-md text-slate-400 hover:text-rose-700 hover:bg-rose-50 cursor-pointer"
                            title="Hapus peserta"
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
        ) : null}
      </div>

      {/* Printable A4 Exam Cards Grid (visible on print, and on screen when Preview is active) */}
      {participants.length > 0 && (
        <div
          className={`${
            showCardPreview ? 'grid' : 'hidden print:grid'
          } grid-cols-1 sm:grid-cols-2 print:grid-cols-2 gap-4 print:gap-3`}
        >
          {participants.map((p) => (
            <div
              key={p.id}
              className="bg-white border border-slate-400 rounded-lg p-4 space-y-2.5 break-inside-avoid text-slate-900"
            >
              <div className="flex items-center gap-3 pb-2 border-b border-slate-200">
                <div className="w-10 h-10 rounded-md border border-slate-200 bg-slate-50 flex items-center justify-center overflow-hidden shrink-0">
                  {schoolLogoDataUrl ? (
                    <img
                      src={schoolLogoDataUrl || DEFAULT_CREST_URL}
                      alt={schoolName}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-contain p-0.5"
                    />
                  ) : (
                    <ShieldCheck className="w-5 h-5 text-emerald-700" />
                  )}
                </div>
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-800">
                    Kartu Peserta Asesmen
                  </p>
                  <p className="text-xs font-bold text-slate-900 truncate">
                    {schoolName || 'Sekolah Penyelenggara'}
                  </p>
                  <p className="text-[11px] text-slate-600 truncate">{portalTitle}</p>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-y-1 text-xs">
                <span className="text-slate-500">Nama Siswa</span>
                <span className="col-span-2 font-semibold text-slate-900 truncate">
                  : {p.studentName}
                </span>

                <span className="text-slate-500">Kelas</span>
                <span className="col-span-2 text-slate-800">: {p.studentClass || '-'}</span>

                <span className="text-slate-500">No. Peserta</span>
                <span className="col-span-2 font-mono font-bold text-slate-900">
                  : {p.studentNumber || '-'}
                </span>

                <span className="text-slate-500">Ruang</span>
                <span className="col-span-2 text-slate-800">: {p.room || '-'}</span>

                {p.password && (
                  <>
                    <span className="text-slate-500">Password</span>
                    <span className="col-span-2 font-mono font-bold text-emerald-900">
                      : {p.password}
                    </span>
                  </>
                )}
              </div>

              <div className="pt-2 border-t border-dashed border-slate-200 flex items-center justify-between gap-2 text-[10px] text-slate-500">
                <span className="truncate font-mono">{portalShortUrl}</span>
                <span className="shrink-0 font-semibold text-slate-700">
                  Kode: {portalCode}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
