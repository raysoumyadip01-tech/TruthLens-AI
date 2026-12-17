import React, { useState } from 'react';
import { Sidebar } from './Sidebar.tsx';
import { Header } from './Header.tsx';
import { MobileNavigation } from './MobileNavigation.tsx';

interface ApplicationShellProps {
  currentPath: string;
  isGuest: boolean;
  onNavigate: (path: string) => void;
  children: React.ReactNode;
}

export function ApplicationShell({
  currentPath,
  isGuest,
  onNavigate,
  children,
}: ApplicationShellProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div
      className="min-h-screen flex overflow-x-clip"
      style={{ backgroundColor: 'var(--tl-bg)', color: 'var(--tl-text)' }}
    >
      <Sidebar currentPath={currentPath} isGuest={isGuest} onNavigate={onNavigate} />

      <div className="flex-1 min-w-0 flex flex-col">
        <Header
          isGuest={isGuest}
          onNavigate={onNavigate}
          onOpenMobileMenu={() => setMobileOpen(true)}
        />

        <MobileNavigation
          open={mobileOpen}
          currentPath={currentPath}
          isGuest={isGuest}
          onClose={() => setMobileOpen(false)}
          onNavigate={onNavigate}
        />

        <main className="flex-1 px-4 sm:px-8 py-6 sm:py-8 pb-24 md:pb-10 max-w-6xl w-full mx-auto">
          <div className="tl-enter">{children}</div>
        </main>
      </div>
    </div>
  );
}
