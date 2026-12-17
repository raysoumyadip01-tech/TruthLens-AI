import React from 'react';
import {
  LayoutGrid,
  Image as ImageIcon,
  Video,
  AudioLines,
  ShieldCheck,
  History,
  Settings,
  type LucideIcon,
} from 'lucide-react';
import { useTheme } from '../context/ThemeContext.tsx';
import type { ThemePreference } from '../types/truthlens.ts';
import { TruthLensLogo } from './TruthLensLogo.tsx';

export interface NavItem {
  id: string;
  path: string;
  label: string;
  icon: LucideIcon;
}

export function getNavItems(isGuest: boolean): NavItem[] {
  const prefix = isGuest ? '/demo' : '';
  return [
    {
      id: 'dashboard',
      path: '/',
      label: 'Dashboard',
      icon: LayoutGrid,
    },
    {
      id: 'image',
      path: `${prefix}/scanner/image`,
      label: 'Image Scan',
      icon: ImageIcon,
    },
    {
      id: 'video',
      path: `${prefix}/scanner/video`,
      label: 'Video Scan',
      icon: Video,
    },
    {
      id: 'audio',
      path: `${prefix}/scanner/audio`,
      label: 'Audio Scan',
      icon: AudioLines,
    },
    {
      id: 'fact-check',
      path: `${prefix}/scanner/text`,
      label: 'Fact Check',
      icon: ShieldCheck,
    },
    {
      id: 'history',
      path: `${prefix}/history`,
      label: 'History',
      icon: History,
    },
    {
      id: 'settings',
      path: `${prefix}/settings`,
      label: 'Settings',
      icon: Settings,
    },
  ];
}

export function isNavItemActive(itemId: string, itemPath: string, currentPath: string): boolean {
  if (itemId === 'dashboard') {
    return currentPath === '/' || currentPath === '/dashboard' || currentPath === '/demo';
  }
  if (itemId === 'history') {
    return (
      currentPath === '/history' ||
      currentPath === '/demo/history' ||
      currentPath.startsWith('/reports') ||
      currentPath.startsWith('/demo/reports')
    );
  }
  const normalized = currentPath.replace(/^\/demo/, '') || '/';
  const targetNormalized = itemPath.replace(/^\/demo/, '') || '/';
  return normalized === targetNormalized || normalized.startsWith(`${targetNormalized}/`);
}

const THEME_SWATCHES: Array<{
  id: ThemePreference;
  label: string;
  bg: string;
  accent?: string;
}> = [
  { id: 'light-professional', label: 'Warm Cream', bg: '#FFFFFF' },
  { id: 'coffee', label: 'Warm Sand', bg: '#E9DFD0' },
  { id: 'dark-forensic', label: 'Charcoal Dark', bg: '#25251F' },
  { id: 'system', label: 'Match Device', bg: '#849184' },
];

interface SidebarProps {
  currentPath: string;
  isGuest: boolean;
  onNavigate: (path: string) => void;
}

export function Sidebar({ currentPath, isGuest, onNavigate }: SidebarProps) {
  const { preference, setThemePreference } = useTheme();
  const items = getNavItems(isGuest);

  return (
    <aside
      aria-label="Primary sidebar"
      className="hidden md:flex md:w-56 lg:w-60 md:shrink-0 md:flex-col md:justify-between border-r sticky top-0 h-screen overflow-y-auto"
      style={{
        backgroundColor: 'var(--tl-sidebar)',
        borderColor: 'var(--tl-border)',
      }}
    >
      <div>
        {/* Top Stacked Brand Mark matching reference */}
        <div className="px-5 pt-7 pb-6 flex items-center justify-center">
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="focus-visible:outline-2 rounded-lg p-1.5 transition-opacity hover:opacity-85"
            aria-label="TruthLens Dashboard"
          >
            <TruthLensLogo size="md" stacked label="TruthLens" />
          </button>
        </div>

        {/* 7 Exact Navigation Items */}
        <nav aria-label="Main workspace navigation" className="px-3 space-y-1">
          {items.map((item) => {
            const Icon = item.icon;
            const active = isNavItemActive(item.id, item.path, currentPath);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.path)}
                aria-current={active ? 'page' : undefined}
                className="w-full flex items-center gap-3 px-3.5 py-2.5 min-h-[42px] rounded-lg text-[13px] text-left transition-colors"
                style={{
                  backgroundColor: active ? 'var(--tl-surface)' : 'transparent',
                  color: active ? 'var(--tl-text)' : 'var(--tl-text-muted)',
                  fontWeight: active ? 600 : 500,
                  boxShadow: active ? '0 1px 2px rgba(41, 41, 33, 0.05)' : 'none',
                }}
              >
                <Icon
                  className="w-4 h-4 shrink-0"
                  style={{ color: active ? 'var(--tl-text)' : 'var(--tl-text-muted)' }}
                  aria-hidden="true"
                />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Compact Theme Selector Card */}
      <div className="p-4">
        <div
          className="rounded-xl border p-3.5 space-y-2.5"
          style={{
            backgroundColor: 'var(--tl-bg)',
            borderColor: 'var(--tl-border)',
          }}
        >
          <p
            className="text-[10px] font-semibold uppercase tracking-wider"
            style={{ color: 'var(--tl-text-muted)' }}
          >
            Theme
          </p>
          <div className="grid grid-cols-4 gap-2" role="group" aria-label="Color theme">
            {THEME_SWATCHES.map((swatch) => {
              const selected = preference === swatch.id;
              return (
                <button
                  key={swatch.id}
                  type="button"
                  onClick={() => setThemePreference(swatch.id)}
                  title={swatch.label}
                  aria-label={`${swatch.label} theme`}
                  aria-pressed={selected}
                  className="h-7 w-full rounded-md border transition-transform hover:scale-105"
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
      </div>
    </aside>
  );
}
