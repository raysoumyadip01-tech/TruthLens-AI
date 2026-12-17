import React from 'react';
import { LogOut, Menu, User } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { TruthLensMark } from './TruthLensLogo.tsx';

interface HeaderProps {
  isGuest: boolean;
  onNavigate: (path: string) => void;
  onOpenMobileMenu: () => void;
}

export function Header({ isGuest, onNavigate, onOpenMobileMenu }: HeaderProps) {
  const { profile, firebaseUser, signOutUser } = useAuth();

  const userDisplayName =
    profile?.displayName ||
    firebaseUser?.displayName ||
    profile?.email?.split('@')[0] ||
    firebaseUser?.email?.split('@')[0] ||
    'Account';

  return (
    <header
      className="border-b px-4 sm:px-8 py-4 sticky top-0 z-20"
      style={{
        backgroundColor: 'var(--tl-bg)',
        borderColor: 'var(--tl-border)',
      }}
    >
      <div className="max-w-6xl mx-auto flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onOpenMobileMenu}
            className="md:hidden inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-lg border shrink-0"
            style={{
              backgroundColor: 'var(--tl-surface)',
              borderColor: 'var(--tl-border)',
              color: 'var(--tl-text)',
            }}
            aria-label="Open navigation menu"
          >
            <Menu className="w-5 h-5" aria-hidden="true" />
          </button>

          <TruthLensMark size={30} className="md:hidden" />

          <div className="min-w-0">
            <h1
              className="font-display text-lg sm:text-[22px] font-bold tracking-tight leading-tight truncate"
              style={{ color: 'var(--tl-text)' }}
            >
              TruthLens
            </h1>
            <p className="text-xs sm:text-[13px] truncate" style={{ color: 'var(--tl-text-muted)' }}>
              Verify reality.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {isGuest ? (
            <>
              <span
                className="hidden sm:inline-block text-xs font-medium whitespace-nowrap"
                style={{ color: 'var(--tl-text-muted)' }}
              >
                Guest Mode
              </span>
              <button
                type="button"
                onClick={() => onNavigate('/login')}
                className="px-4 py-2 min-h-[38px] rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0 transition-colors hover:opacity-90"
                style={{
                  backgroundColor: 'var(--tl-surface)',
                  borderColor: 'var(--tl-border)',
                  color: 'var(--tl-text)',
                }}
              >
                Sign In
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => onNavigate('/profile')}
                className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 transition-colors hover:opacity-90"
                style={{
                  backgroundColor: 'var(--tl-surface)',
                  borderColor: 'var(--tl-border)',
                  color: 'var(--tl-text)',
                }}
              >
                <User className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span className="max-w-[120px] truncate">{userDisplayName}</span>
              </button>
              <button
                type="button"
                onClick={async () => {
                  await signOutUser();
                  onNavigate('/');
                }}
                aria-label="Sign out"
                title="Sign Out"
                className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 transition-colors hover:opacity-90"
                style={{
                  backgroundColor: 'var(--tl-surface)',
                  borderColor: 'var(--tl-border)',
                  color: 'var(--tl-text-muted)',
                }}
              >
                <LogOut className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline">Sign Out</span>
              </button>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
