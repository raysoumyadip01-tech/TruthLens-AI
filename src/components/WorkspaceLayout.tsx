import React from 'react';
import { ApplicationShell } from './ApplicationShell.tsx';

interface WorkspaceLayoutProps {
  mode?: 'auth' | 'demo';
  currentPath: string;
  onNavigate: (path: string) => void;
  title?: string;
  breadcrumb?: string;
  children: React.ReactNode;
}

export function WorkspaceLayout({
  mode = 'auth',
  currentPath,
  onNavigate,
  children,
}: WorkspaceLayoutProps) {
  return (
    <ApplicationShell
      currentPath={currentPath}
      isGuest={mode === 'demo'}
      onNavigate={onNavigate}
    >
      {children}
    </ApplicationShell>
  );
}
