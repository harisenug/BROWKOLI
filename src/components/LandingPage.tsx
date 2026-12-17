import { useState, type FormEvent } from 'react';
import { ArrowRight, Lock, ShieldCheck, Smartphone, Link2, RotateCcw } from 'lucide-react';
import { normalizePortalCode } from '../utils/examUtils';

interface LandingPageProps {
  onOpenStudentCode: (code: string) => void;
  onOpenTeacherPortal: () => void;
  lookupError: string | null;
  isLookingUp: boolean;
}

export function LandingPage({
  onOpenStudentCode,
  onOpenTeacherPortal,
  lookupError,
  isLookingUp,
}: LandingPageProps) {
  const [codeInput, setCodeInput] = useState('');
  const [imgFailed, setImgFailed] = useState(false);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const normalized = normalizePortalCode(codeInput);
    if (!normalized) return;
    onOpenStudentCode(normalized);
  };

  return (
    <div className="w-full">
      {/* Hero Section */}
      <section className="max-w-6xl mx-auto px-6 pt-10 pb-14 lg:pt-14 lg:pb-20">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
          <div className="lg:col-span-7 flex flex-col justify-center space-y-6">
            <div className="flex items-center gap-2 text-xs font-medium text-emerald-800">
              <span>BROWKOLI</span>
              <span aria-hidden="true">·</span>
              <span>Browser Soal Nyaman Sekali</span>
              <span aria-hidden="true">·</span>
              <span>Tanpa Instalasi SEB</span>
            </div>

            <h1 className="text-3xl sm:text-4xl lg:text-[42px] font-bold tracking-tight text-slate-900 leading-[1.15] text-balance">
              Asesmen Google Form Terkunci Rapi, Setting Sekali di Server Sekolah.
            </h1>

            <p className="text-base text-slate-600 leading-relaxed max-w-xl">
              Cukup atur daftar link soal, pengantar, dan logo sekolah dari satu tempat. Siswa tinggal membuka satu link pendek yang mudah diingat dari PC atau HP—dilengkapi pengingat mode hening HP dan deteksi pindah tab anti-curang.
            </p>

            {/* Student Short Code Entry */}
            <form
              onSubmit={handleSubmit}
              className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 max-w-xl space-y-3"
            >
              <label
                htmlFor="student-portal-code"
                className="block text-sm font-semibold text-slate-800"
              >
                Masuk Ruang Asesmen Siswa
              </label>
              <div className="flex flex-col sm:flex-row gap-3">
                <input
                  id="student-portal-code"
                  type="text"
                  value={codeInput}
                  onChange={(e) => setCodeInput(e.target.value)}
                  placeholder="Masukkan kode pendek (contoh: uts-2026)"
                  className="flex-1 min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700 font-mono"
                  autoComplete="off"
                  spellCheck={false}
                />
                <button
                  type="submit"
                  disabled={isLookingUp || codeInput.trim().length < 3}
                  className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <span>{isLookingUp ? 'Membuka...' : 'Buka Soal'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
              {lookupError && (
                <p className="text-xs font-medium text-rose-700" role="alert">
                  {lookupError}
                </p>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-slate-500">
                <span>Guru atau proktor ingin membuat link ujian baru?</span>
                <button
                  type="button"
                  onClick={onOpenTeacherPortal}
                  className="font-semibold text-emerald-800 hover:text-emerald-900 underline underline-offset-4 cursor-pointer"
                >
                  Masuk Panel Konfigurasi Guru
                </button>
              </div>
            </form>
          </div>

          {/* Editorial Hero Visual */}
          <div className="lg:col-span-5 flex">
            <div className="w-full rounded-2xl overflow-hidden border border-slate-200 bg-white flex flex-col">
              {!imgFailed ? (
                <img
                  src="/src/assets/images/hero_exam_workspace_1797224331060.jpg"
                  alt="Ruang ujian digital menggunakan laptop dan ponsel dalam mode fokus jangan ganggu"
                  referrerPolicy="no-referrer"
                  onError={() => setImgFailed(true)}
                  className="w-full h-64 sm:h-80 lg:h-full object-cover"
                />
              ) : (
                <div className="w-full h-64 sm:h-80 lg:h-full bg-gradient-to-br from-emerald-50 to-slate-100 flex flex-col items-center justify-center p-8 text-center space-y-3">
                  <ShieldCheck className="w-10 h-10 text-emerald-700" />
                  <p className="text-sm font-semibold text-slate-800">
                    BROWKOLI Safe Assessment Workspace
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Architectural Workflow Breakdown */}
      <section
        id="cara-kerja"
        className="border-t border-slate-200 bg-white py-14 lg:py-16"
      >
        <div className="max-w-6xl mx-auto px-6 space-y-10">
          <div className="max-w-2xl space-y-2">
            <h2 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight text-balance">
              Dirancang untuk Kenyamanan Siswa dan Ketenangan Pengawas
            </h2>
            <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
              Menggantikan konfigurasi Safe Exam Browser di tiap komputer dengan satu pusat kendali berbasis cloud.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-8">
            <div className="space-y-3">
              <div className="w-10 h-10 rounded-lg bg-emerald-50 border border-emerald-200/70 flex items-center justify-center text-emerald-800">
                <Link2 className="w-5 h-5" />
              </div>
              <h3 className="text-base font-semibold text-slate-900">
                01. Setting Sekali, Link Pendek
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Guru mengunggah logo sekolah, menulis pengantar, dan menyusun daftar link Google Form beserta nama mata pelajarannya. Siswa cukup akses kode pendek.
              </p>
            </div>

            <div className="space-y-3">
              <div className="w-10 h-10 rounded-lg bg-emerald-50 border border-emerald-200/70 flex items-center justify-center text-emerald-800">
                <Lock className="w-5 h-5" />
              </div>
              <h3 className="text-base font-semibold text-slate-900">
                02. Deteksi Pindah Tab & Aplikasi
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Memantau perpindahan tab browser, klik di luar jendela ujian, keluar dari layar penuh, serta mencegah salin-tempel selama sesi berlangsung.
              </p>
            </div>

            <div className="space-y-3">
              <div className="w-10 h-10 rounded-lg bg-amber-50 border border-amber-200/70 flex items-center justify-center text-amber-700">
                <Smartphone className="w-5 h-5" />
              </div>
              <h3 className="text-base font-semibold text-slate-900">
                03. Ramah HP & Anti-Pop-Up
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Siswa diingatkan mengaktifkan mode Silent / Jangan Ganggu (DND) sebelum mulai. Jeda toleransi pintar membedakan notifikasi singkat HP dengan kecurangan nyata.
              </p>
            </div>

            <div className="space-y-3">
              <div className="w-10 h-10 rounded-lg bg-emerald-50 border border-emerald-200/70 flex items-center justify-center text-emerald-800">
                <RotateCcw className="w-5 h-5" />
              </div>
              <h3 className="text-base font-semibold text-slate-900">
                04. Kembali ke Menu Soal
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Setelah mengirim jawaban pada satu mata pelajaran, siswa dapat langsung kembali ke daftar soal utama untuk mengerjakan mata pelajaran berikutnya.
              </p>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
