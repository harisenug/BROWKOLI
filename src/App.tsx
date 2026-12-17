import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LandingPage } from './components/LandingPage';

const CbtExamRunner = lazy(() =>
  import('./components/CbtExamRunner').then((m) => ({ default: m.CbtExamRunner })),
);
const ExamSessionView = lazy(() =>
  import('./components/ExamSessionView').then((m) => ({ default: m.ExamSessionView })),
);
const StudentPortalHub = lazy(() =>
  import('./components/StudentPortalHub').then((m) => ({ default: m.StudentPortalHub })),
);
const TeacherDashboard = lazy(() =>
  import('./components/TeacherDashboard').then((m) => ({ default: m.TeacherDashboard })),
);

function ViewLoadingFallback() {
  return (
    <div className="min-h-[60vh] flex items-center justify-center px-6">
      <div className="text-sm font-medium text-slate-500">Memuat halaman...</div>
    </div>
  );
}
import { auth, onAuthStateChanged, type User } from './firebase';
import { getPortalByCode } from './services/portalService';
import type { AssessmentPortal, ExamLink, StudentSession } from './types';
import { extractPortalCodeFromLocation } from './utils/examUtils';

type ViewMode = 'landing' | 'teacher' | 'student_hub' | 'student_exam';

function BrowkoliApp() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [viewMode, setViewMode] = useState<ViewMode>('landing');
  const [activePortal, setActivePortal] = useState<AssessmentPortal | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [isLookingUp, setIsLookingUp] = useState(false);

  // Active student session & exam state
  const [activeSession, setActiveSession] = useState<StudentSession | null>(null);
  const [activeDeviceToken, setActiveDeviceToken] = useState('');
  const [activeLink, setActiveLink] = useState<ExamLink | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  const openPortalByCode = async (code: string) => {
    setLookupError(null);
    setIsLookingUp(true);
    try {
      const portal = await getPortalByCode(code);
      if (!portal) {
        setLookupError(
          `Portal dengan kode "${code}" tidak ditemukan atau sedang dinonaktifkan oleh guru.`,
        );
        setViewMode('landing');
        return;
      }
      setActivePortal(portal);
      setActiveSession(null);
      setActiveLink(null);
      setViewMode('student_hub');
      const nextUrl = `/?k=${encodeURIComponent(portal.code)}`;
      window.history.replaceState(null, '', nextUrl);
    } catch {
      setLookupError(
        'Gagal membuka portal asesmen. Pastikan kode benar dan portal sedang aktif.',
      );
      setViewMode('landing');
    } finally {
      setIsLookingUp(false);
    }
  };

  useEffect(() => {
    const initialCode = extractPortalCodeFromLocation();
    if (initialCode) {
      openPortalByCode(initialCode);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleBackHome = () => {
    setActivePortal(null);
    setActiveSession(null);
    setActiveLink(null);
    setLookupError(null);
    setViewMode('landing');
    window.history.replaceState(null, '', '/');
  };

  const handleOpenTeacher = () => {
    setLookupError(null);
    setViewMode('teacher');
    window.history.replaceState(null, '', '/');
  };

  const handleSessionReady = useCallback((session: StudentSession, token: string) => {
    setActiveSession(session);
    setActiveDeviceToken(token);
  }, []);

  const handleSessionCleared = useCallback(() => {
    setActiveSession(null);
    setActiveLink(null);
    setViewMode((prev) => (prev === 'student_exam' ? 'student_hub' : prev));
  }, []);

  const handleStartSubject = (link: ExamLink) => {
    if (!activeSession) return;
    setActiveLink(link);
    setViewMode('student_exam');
  };

  const handleCompleteAndReturn = (linkId: string) => {
    setActiveSession((prev) => {
      if (!prev) return prev;
      const nextIds = prev.completedLinkIds.includes(linkId)
        ? prev.completedLinkIds
        : [...prev.completedLinkIds, linkId];
      return {
        ...prev,
        status: 'online',
        currentSubjectName: '',
        completedLinkIds: nextIds,
      };
    });
    setActiveLink(null);
    setViewMode('student_hub');
  };

  const handleExitWithoutComplete = () => {
    setActiveLink(null);
    setViewMode('student_hub');
  };

  const handleForceResetReturn = useCallback(() => {
    setActiveLink(null);
    setActiveSession(null);
    setViewMode('student_hub');
  }, []);

  if (viewMode === 'student_exam' && activePortal && activeLink && activeSession) {
    if (activeLink.mode === 'cbt') {
      return (
        <Suspense fallback={<ViewLoadingFallback />}>
          <CbtExamRunner
            portal={activePortal}
            link={activeLink}
            session={activeSession}
            deviceToken={activeDeviceToken}
            onCompleteAndReturn={handleCompleteAndReturn}
            onExitWithoutComplete={handleExitWithoutComplete}
            onForceResetReturn={handleForceResetReturn}
          />
        </Suspense>
      );
    }
    return (
      <Suspense fallback={<ViewLoadingFallback />}>
        <ExamSessionView
          portal={activePortal}
          link={activeLink}
          session={activeSession}
          deviceToken={activeDeviceToken}
          onCompleteAndReturn={handleCompleteAndReturn}
          onExitWithoutComplete={handleExitWithoutComplete}
          onForceResetReturn={handleForceResetReturn}
        />
      </Suspense>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#F7F9F8] text-slate-900">
      {/* 3-Zone Top Bar Contract */}
      <header className="bg-white border-b border-slate-200 print:hidden">
        <div
          className={`${
            viewMode === 'teacher'
              ? 'w-full max-w-[1480px] mx-auto px-3 sm:px-5'
              : 'max-w-6xl mx-auto px-6'
          } h-16 flex items-center justify-between gap-4 sm:gap-8`}
        >
          {viewMode === 'student_hub' ? (
            <>
              <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
                BROWKOLI
              </span>
              <span className="hidden sm:inline text-xs font-medium text-slate-500 truncate">
                {activePortal?.schoolName || 'Portal Asesmen Siswa'}
              </span>
              <span className="text-xs font-mono font-semibold text-emerald-800 whitespace-nowrap shrink-0">
                {activePortal?.code}
              </span>
            </>
          ) : (
            <>
              <div className="flex items-center gap-5 sm:gap-8 min-w-0">
                <button
                  type="button"
                  onClick={handleBackHome}
                  className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  BROWKOLI
                </button>

                <nav className="flex items-center gap-4 sm:gap-6 text-xs sm:text-sm font-medium text-slate-600">
                  <button
                    type="button"
                    onClick={handleBackHome}
                    className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Beranda
                  </button>
                  <a
                    href="#cara-kerja"
                    onClick={() => {
                      if (viewMode !== 'landing') handleBackHome();
                    }}
                    className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
                  >
                    Cara Kerja
                  </a>
                  <button
                    type="button"
                    onClick={handleOpenTeacher}
                    className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Panel Guru
                  </button>
                </nav>
              </div>

              {viewMode !== 'teacher' && (
                <div className="flex items-center gap-3 shrink-0">
                  <button
                    type="button"
                    onClick={handleOpenTeacher}
                    className="px-3.5 sm:px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Kelola Portal
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </header>

      <main className="flex-1">
        {viewMode === 'landing' && (
          <LandingPage
            onOpenStudentCode={openPortalByCode}
            onOpenTeacherPortal={handleOpenTeacher}
            lookupError={lookupError}
            isLookingUp={isLookingUp}
          />
        )}

        {viewMode === 'teacher' && (
          <Suspense fallback={<ViewLoadingFallback />}>
            <TeacherDashboard
              user={user}
              authReady={authReady}
              onPreviewPortal={openPortalByCode}
            />
          </Suspense>
        )}

        {viewMode === 'student_hub' && activePortal && (
          <Suspense fallback={<ViewLoadingFallback />}>
            <StudentPortalHub
              portal={activePortal}
              activeSession={activeSession}
              onSessionReady={handleSessionReady}
              onSessionCleared={handleSessionCleared}
              onStartSubject={handleStartSubject}
              onBackHome={handleBackHome}
            />
          </Suspense>
        )}
      </main>

      <footer className="border-t border-slate-200 bg-white py-4 print:hidden">
        <div
          className={`${
            viewMode === 'teacher'
              ? 'w-full max-w-[1480px] mx-auto px-3 sm:px-5'
              : 'max-w-6xl mx-auto px-6'
          } flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500`}
        >
          <span>BROWKOLI — Browser Soal Nyaman Sekali</span>
          <span>Asesmen terpusat untuk Google Form &amp; CBT Native di PC dan HP</span>
        </div>
      </footer>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <BrowkoliApp />
    </ErrorBoundary>
  );
}
