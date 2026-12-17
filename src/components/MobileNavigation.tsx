import React from 'react';
import { LogIn, LogOut, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { useTheme } from '../context/ThemeContext.tsx';
import type { ThemePreference } from '../types/truthlens.ts';
import { TruthLensLogo } from './TruthLensLogo.tsx';
import { getNavItems, isNavItemActive } from './Sidebar.tsx';

interface MobileNavigationProps {
  open: boolean;
  currentPath: string;
  isGuest: boolean;
  onClose: () => void;
  onNavigate: (path: string) => void;
}

const THEME_OPTIONS: Array<{ id: ThemePreference; label: string; bg: string }> = [
  { id: 'light-professional', label: 'Warm Cream', bg: '#FFFFFF' },
  { id: 'coffee', label: 'Warm Sand', bg: '#E9DFD0' },
  { id: 'dark-forensic', label: 'Charcoal Dark', bg: '#25251F' },
  { id: 'system', label: 'Match Device', bg: '#849184' },
];

export function MobileNavigation({
  open,
  currentPath,
  isGuest,
  onClose,
  onNavigate,
}: MobileNavigationProps) {
  const { signOutUser } = useAuth();
  const { preference, setThemePreference } = useTheme();
  const items = getNavItems(isGuest);
  const quickBarItems = items.slice(0, 5);

  const handleNav = (path: string) => {
    onClose();
    onNavigate(path);
  };

  return (
    <>
      {/* Slide-out mobile drawer */}
      {open && (
        <div className="fixed inset-0 z-50 md:hidden flex" role="dialog" aria-modal="true" aria-label="Navigation menu">
          <div
            className="fixed inset-0 bg-black/45"
            onClick={onClose}
            aria-hidden="true"
          />
          <aside
            className="relative w-72 max-w-[85vw] h-full border-r z-10 overflow-y-auto flex flex-col justify-between"
            style={{
              backgroundColor: 'var(--tl-sidebar)',
              borderColor: 'var(--tl-border)',
            }}
          >
            <div>
              <div
                className="px-4 py-4 border-b flex items-center justify-between"
                style={{ borderColor: 'var(--tl-border)' }}
              >
                <TruthLensLogo size="sm" label="TruthLens" />
                <button
                  type="button"
                  onClick={onClose}
                  className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg"
                  aria-label="Close navigation menu"
                  style={{ color: 'var(--tl-text-muted)' }}
                >
                  <X className="w-5 h-5" aria-hidden="true" />
                </button>
              </div>

              <nav aria-label="Mobile drawer navigation" className="p-3 space-y-1">
                {items.map((item) => {
                  const Icon = item.icon;
                  const active = isNavItemActive(item.id, item.path, currentPath);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleNav(item.path)}
                      className="w-full flex items-center gap-3 px-3.5 py-2.5 min-h-[44px] rounded-lg text-sm text-left transition-colors"
                      style={{
                        backgroundColor: active ? 'var(--tl-surface)' : 'transparent',
                        color: active ? 'var(--tl-text)' : 'var(--tl-text-muted)',
                        fontWeight: active ? 600 : 500,
                      }}
                    >
                      <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </nav>
            </div>

            <div className="p-4 border-t space-y-3" style={{ borderColor: 'var(--tl-border)' }}>
              <div className="space-y-2">
                <p
                  className="text-[10px] font-semibold uppercase tracking-wider"
                  style={{ color: 'var(--tl-text-muted)' }}
                >
                  Theme
                </p>
                <div className="grid grid-cols-4 gap-2">
                  {THEME_OPTIONS.map((swatch) => {
                    const selected = preference === swatch.id;
                    return (
                      <button
                        key={swatch.id}
                        type="button"
                        onClick={() => setThemePreference(swatch.id)}
                        aria-label={`${swatch.label} theme`}
                        className="h-8 w-full rounded-md border"
                        style={{
                          backgroundColor: swatch.bg,
                          borderColor: selected ? 'var(--tl-accent)' : 'var(--tl-border-strong)',
                          boxShadow: selected ? '0 0 0 1.5px var(--tl-accent)' : 'none',
                        }}
                      />
                    );
                  })}
                </div>
              </div>

              {isGuest ? (
                <button
                  type="button"
                  onClick={() => handleNav('/login')}
                  className="w-full inline-flex items-center justify-center gap-2 px-3 py-2.5 min-h-[44px] rounded-lg text-xs font-semibold"
                  style={{
                    backgroundColor: 'var(--tl-accent)',
                    color: 'var(--tl-accent-contrast)',
                  }}
                >
                  <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Sign In</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={async () => {
                    await signOutUser();
                    handleNav('/');
                  }}
                  className="w-full inline-flex items-center justify-center gap-2 px-3 py-2.5 min-h-[44px] rounded-lg border text-xs font-semibold"
                  style={{
                    backgroundColor: 'var(--tl-surface)',
                    borderColor: 'var(--tl-border)',
                    color: 'var(--tl-text)',
                  }}
                >
                  <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Sign Out</span>
                </button>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* Compact Mobile Bottom Bar */}
      <nav
        aria-label="Mobile quick navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 border-t grid grid-cols-5"
        style={{
          backgroundColor: 'var(--tl-surface)',
          borderColor: 'var(--tl-border)',
        }}
      >
        {quickBarItems.map((item) => {
          const Icon = item.icon;
          const active = isNavItemActive(item.id, item.path, currentPath);
          const shortLabel =
            item.id === 'dashboard'
              ? 'Home'
              : item.id === 'image'
                ? 'Image'
                : item.id === 'video'
                  ? 'Video'
                  : item.id === 'audio'
                    ? 'Audio'
                    : 'Facts';
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleNav(item.path)}
              className="flex flex-col items-center justify-center gap-0.5 py-2 min-h-[54px] text-[11px]"
              style={{
                color: active ? 'var(--tl-text)' : 'var(--tl-text-muted)',
                fontWeight: active ? 600 : 500,
              }}
            >
              <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="truncate max-w-full px-1">{shortLabel}</span>
            </button>
          );
        })}
      </nav>
    </>
  );
}
