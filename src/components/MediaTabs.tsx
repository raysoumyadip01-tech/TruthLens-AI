import React from 'react';

export type ScanTabType = 'image' | 'video' | 'audio' | 'text';

interface MediaTabsProps {
  activeTab: ScanTabType;
  onChange: (tab: ScanTabType) => void;
}

const TABS: Array<{ id: ScanTabType; label: string }> = [
  { id: 'image', label: 'Image' },
  { id: 'video', label: 'Video' },
  { id: 'audio', label: 'Audio' },
  { id: 'text', label: 'Text & URL' },
];

export function MediaTabs({ activeTab, onChange }: MediaTabsProps) {
  return (
    <div
      role="tablist"
      aria-label="Select media or text type"
      className="grid grid-cols-4 gap-1 p-1 rounded-lg border"
      style={{
        backgroundColor: 'var(--tl-bg)',
        borderColor: 'var(--tl-border)',
      }}
    >
      {TABS.map((tab) => {
        const active = activeTab === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(tab.id)}
            className="px-2 py-2 min-h-[38px] rounded-md text-xs transition-colors whitespace-nowrap truncate"
            style={{
              backgroundColor: active ? 'var(--tl-surface)' : 'transparent',
              color: active ? 'var(--tl-text)' : 'var(--tl-text-muted)',
              fontWeight: active ? 600 : 500,
              boxShadow: active ? '0 1px 2px rgba(41, 41, 33, 0.06)' : 'none',
            }}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}
