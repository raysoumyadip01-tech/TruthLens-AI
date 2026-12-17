import React, { Component, Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { ThemeProvider } from './context/ThemeContext.tsx';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { ApplicationShell } from './components/ApplicationShell.tsx';
import { CookieConsent } from './components/CookieConsent.tsx';
import { TruthLensLogo } from './components/TruthLensLogo.tsx';
import { AuthPage } from './pages/AuthPage.tsx';
import { LegalPage } from './pages/LegalPages.tsx';
import { NotFoundPage } from './pages/NotFoundPage.tsx';
import { AnalysisResultPage } from './pages/AnalysisResultPage.tsx';
import type { InvestigationDetail } from './types/truthlens.ts';

function lazyWithRetry<T extends React.ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
) {
  return lazy(() =>
    factory().catch(async () => {
      await new Promise((resolve) => setTimeout(resolve, 250));
      return factory();
    }),
  );
}

const DashboardPage = lazyWithRetry(() =>
  import('./pages/DashboardPage.tsx').then((m) => ({ default: m.DashboardPage })),
);
const FactCheckPage = lazyWithRetry(() =>
  import('./pages/FactCheckPage.tsx').then((m) => ({ default: m.FactCheckPage })),
);
const ImageAnalysisPage = lazyWithRetry(() =>
  import('./pages/ImageAnalysisPage.tsx').then((m) => ({ default: m.ImageAnalysisPage })),
);
const VideoAnalysisPage = lazyWithRetry(() =>
  import('./pages/VideoAnalysisPage.tsx').then((m) => ({ default: m.VideoAnalysisPage })),
);
const AudioAnalysisPage = lazyWithRetry(() =>
  import('./pages/AudioAnalysisPage.tsx').then((m) => ({ default: m.AudioAnalysisPage })),
);
const EvidenceExplorerPage = lazyWithRetry(() =>
  import('./pages/EvidenceExplorerPage.tsx').then((m) => ({ default: m.EvidenceExplorerPage })),
);
const ReportsPage = lazyWithRetry(() =>
  import('./pages/ReportsPage.tsx').then((m) => ({ default: m.ReportsPage })),
);
const HistoryPage = lazyWithRetry(() =>
  import('./pages/HistoryPage.tsx').then((m) => ({ default: m.HistoryPage })),
);
const ProfilePage = lazyWithRetry(() =>
  import('./pages/ProfilePage.tsx').then((m) => ({ default: m.ProfilePage })),
);
const SettingsPage = lazyWithRetry(() =>
  import('./pages/SettingsPage.tsx').then((m) => ({ default: m.SettingsPage })),
);

class AppErrorBoundary extends Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message || 'An unexpected interface error occurred.' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          className="min-h-screen flex items-center justify-center px-4"
          style={{ backgroundColor: 'var(--tl-bg)', color: 'var(--tl-text)' }}
        >
          <div
            className="max-w-md w-full rounded-xl border p-6 space-y-4"
            style={{ backgroundColor: 'var(--tl-surface)', borderColor: 'var(--tl-border)' }}
          >
            <TruthLensLogo size="sm" label="TruthLens" />
            <h1 className="font-display text-lg font-bold">Application Error</h1>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--tl-text-muted)' }}>
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.assign('/')}
              className="px-4 py-2 rounded-lg text-xs font-semibold"
              style={{ backgroundColor: 'var(--tl-accent)', color: 'var(--tl-accent-contrast)' }}
            >
              Reload TruthLens
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const ROUTE_TITLES: Record<string, string> = {
  '/': 'TruthLens – Verify Reality',
  '/dashboard': 'TruthLens – Dashboard',
  '/demo': 'TruthLens – Dashboard',
  '/scanner/image': 'Image Scan – TruthLens',
  '/scanner/video': 'Video Scan – TruthLens',
  '/scanner/audio': 'Audio Scan – TruthLens',
  '/scanner/text': 'Fact Check – TruthLens',
  '/demo/scanner/image': 'Image Scan – TruthLens',
  '/demo/scanner/video': 'Video Scan – TruthLens',
  '/demo/scanner/audio': 'Audio Scan – TruthLens',
  '/demo/scanner/text': 'Fact Check – TruthLens',
  '/history': 'History – TruthLens',
  '/demo/history': 'History – TruthLens',
  '/reports': 'Saved Reports – TruthLens',
  '/demo/reports': 'Saved Reports – TruthLens',
  '/evidence': 'Source Explorer – TruthLens',
  '/demo/evidence': 'Source Explorer – TruthLens',
  '/settings': 'Settings – TruthLens',
  '/demo/settings': 'Settings – TruthLens',
  '/profile': 'Account Profile – TruthLens',
  '/login': 'Sign In – TruthLens',
  '/register': 'Create Account – TruthLens',
  '/privacy': 'Privacy Policy – TruthLens',
  '/terms': 'Terms & Conditions – TruthLens',
};

function WorkspaceContent({
  isGuest,
  subPath,
  fullPath,
  onNavigate,
}: {
  isGuest: boolean;
  subPath: string;
  fullPath: string;
  onNavigate: (to: string) => void;
}) {
  const [activeResult, setActiveResult] = useState<{
    detail: InvestigationDetail;
    previewUrl?: string | null;
  } | null>(null);

  useEffect(() => {
    setActiveResult(null);
  }, [fullPath]);

  const base = isGuest ? '/demo' : '';
  let content: React.ReactNode = null;

  if (subPath === '' || subPath === '/' || subPath === '/dashboard') {
    if (activeResult) {
      content = (
        <AnalysisResultPage
          detail={activeResult.detail}
          liveMediaPreviewUrl={activeResult.previewUrl}
          isGuest={isGuest}
          onBackToDashboard={() => setActiveResult(null)}
          onAnalyzeAnother={() => setActiveResult(null)}
          onOpenSavedReport={(id) => {
            setActiveResult(null);
            onNavigate(`${base}/reports/${id}`);
          }}
        />
      );
    } else {
      content = (
        <DashboardPage
          isDemo={isGuest}
          onNavigate={onNavigate}
          onOpenResult={(detail, previewUrl) => setActiveResult({ detail, previewUrl })}
        />
      );
    }
  } else if (subPath === '/scanner/text') {
    content = <FactCheckPage isDemo={isGuest} onNavigate={onNavigate} />;
  } else if (subPath === '/scanner/image') {
    content = <ImageAnalysisPage isDemo={isGuest} onNavigate={onNavigate} />;
  } else if (subPath === '/scanner/video') {
    content = <VideoAnalysisPage isDemo={isGuest} onNavigate={onNavigate} />;
  } else if (subPath === '/scanner/audio') {
    content = <AudioAnalysisPage isDemo={isGuest} onNavigate={onNavigate} />;
  } else if (subPath === '/evidence') {
    content = <EvidenceExplorerPage isDemo={isGuest} onNavigate={onNavigate} />;
  } else if (subPath === '/reports') {
    content = <ReportsPage isDemo={isGuest} onNavigate={onNavigate} />;
  } else if (subPath.startsWith('/reports/')) {
    const id = Number(subPath.slice('/reports/'.length));
    if (!Number.isInteger(id) || id <= 0) {
      return <NotFoundPage onNavigate={onNavigate} />;
    }
    content = <ReportsPage reportId={id} isDemo={isGuest} onNavigate={onNavigate} />;
  } else if (subPath === '/history') {
    content = <HistoryPage isDemo={isGuest} onNavigate={onNavigate} />;
  } else if (subPath === '/profile') {
    if (isGuest) {
      return <AuthPage initialMode="login" onNavigate={onNavigate} />;
    }
    content = <ProfilePage onNavigate={onNavigate} />;
  } else if (subPath === '/settings') {
    content = <SettingsPage isDemo={isGuest} onNavigate={onNavigate} />;
  } else {
    return <NotFoundPage onNavigate={onNavigate} />;
  }

  return (
    <ApplicationShell currentPath={fullPath} isGuest={isGuest} onNavigate={onNavigate}>
      <Suspense
        fallback={
          <div
            className="h-64 rounded-xl border animate-pulse"
            style={{ backgroundColor: 'var(--tl-surface)', borderColor: 'var(--tl-border)' }}
          />
        }
      >
        {content}
      </Suspense>
    </ApplicationShell>
  );
}

function AppRouter() {
  const [path, setPath] = useState<string>(() => window.location.pathname || '/');
  const { firebaseUser, loading, profileError, refreshProfile } = useAuth();

  const navigate = useCallback((to: string) => {
    if (to === window.location.pathname) return;
    window.history.pushState({}, '', to);
    setPath(to);
    window.scrollTo({ top: 0 });
  }, []);

  useEffect(() => {
    const handlePop = () => {
      setPath(window.location.pathname || '/');
    };
    window.addEventListener('popstate', handlePop);
    return () => window.removeEventListener('popstate', handlePop);
  }, []);

  useEffect(() => {
    document.title =
      ROUTE_TITLES[path] ||
      (path.startsWith('/demo/reports/') || path.startsWith('/reports/')
        ? 'Verification Report – TruthLens'
        : 'TruthLens – Verify Reality');
  }, [path]);

  useEffect(() => {
    if (!loading && firebaseUser && (path === '/login' || path === '/register')) {
      navigate('/');
    }
  }, [loading, firebaseUser, path, navigate]);

  const renderRoute = () => {
    if (path === '/login') return <AuthPage initialMode="login" onNavigate={navigate} />;
    if (path === '/register') return <AuthPage initialMode="register" onNavigate={navigate} />;
    if (path === '/privacy') return <LegalPage type="privacy" onNavigate={navigate} />;
    if (path === '/terms') return <LegalPage type="terms" onNavigate={navigate} />;

    const isDemoPrefixed = path === '/demo' || path.startsWith('/demo/');
    const subPath = isDemoPrefixed ? (path === '/demo' ? '' : path.slice('/demo'.length)) : path;

    const workspacePaths = [
      '/',
      '',
      '/dashboard',
      '/scanner/text',
      '/scanner/image',
      '/scanner/video',
      '/scanner/audio',
      '/evidence',
      '/reports',
      '/history',
      '/profile',
      '/settings',
    ];

    const isWorkspaceRoute =
      workspacePaths.includes(subPath) || subPath.startsWith('/reports/');

    if (!isWorkspaceRoute) {
      return <NotFoundPage onNavigate={navigate} />;
    }

    if (loading) {
      return (
        <div
          className="min-h-screen flex flex-col items-center justify-center gap-3 text-xs"
          style={{ backgroundColor: 'var(--tl-bg)', color: 'var(--tl-text-muted)' }}
        >
          <TruthLensLogo size="sm" label="TruthLens" />
          <span>Loading TruthLens...</span>
        </div>
      );
    }

    const isGuest = !firebaseUser || isDemoPrefixed;

    if (!isGuest && profileError) {
      return (
        <div
          className="min-h-screen flex items-center justify-center px-4"
          style={{ backgroundColor: 'var(--tl-bg)', color: 'var(--tl-text)' }}
        >
          <div
            className="max-w-md w-full rounded-xl border p-6 space-y-4"
            style={{ backgroundColor: 'var(--tl-surface)', borderColor: 'var(--tl-border)' }}
          >
            <TruthLensLogo size="sm" label="TruthLens" />
            <h1 className="font-display text-lg font-bold">Session Verification Issue</h1>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--tl-text-muted)' }}>
              {profileError}
            </p>
            <button
              type="button"
              onClick={() => refreshProfile()}
              className="px-4 py-2 rounded-lg text-xs font-semibold"
              style={{ backgroundColor: 'var(--tl-accent)', color: 'var(--tl-accent-contrast)' }}
            >
              Retry Connection
            </button>
          </div>
        </div>
      );
    }

    return (
      <WorkspaceContent
        isGuest={isGuest}
        subPath={subPath}
        fullPath={path}
        onNavigate={navigate}
      />
    );
  };

  return (
    <>
      {renderRoute()}
      <CookieConsent onNavigate={navigate} />
    </>
  );
}

export default function App() {
  return (
    <AppErrorBoundary>
      <ThemeProvider>
        <AuthProvider>
          <AppRouter />
        </AuthProvider>
      </ThemeProvider>
    </AppErrorBoundary>
  );
}
