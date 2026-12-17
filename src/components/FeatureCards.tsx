import React from 'react';
import { Camera, PlaySquare, AudioLines, BadgeCheck } from 'lucide-react';

interface FeatureCardsProps {
  isGuest: boolean;
  onNavigate: (path: string) => void;
}

export function FeatureCards({ isGuest, onNavigate }: FeatureCardsProps) {
  const prefix = isGuest ? '/demo' : '';

  const cards = [
    {
      title: 'Image Verify',
      subtitle: 'AI and image edits.',
      path: `${prefix}/scanner/image`,
      icon: Camera,
    },
    {
      title: 'Video Verify',
      subtitle: 'Deepfake detection.',
      path: `${prefix}/scanner/video`,
      icon: PlaySquare,
    },
    {
      title: 'Audio Verify',
      subtitle: 'Synthetic voice checks.',
      path: `${prefix}/scanner/audio`,
      icon: AudioLines,
    },
    {
      title: 'Fact Check',
      subtitle: 'News and claim evidence.',
      path: `${prefix}/scanner/text`,
      icon: BadgeCheck,
    },
  ];

  return (
    <section aria-label="Verification tools">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {cards.map((card) => {
          const Icon = card.icon;
          return (
            <button
              key={card.title}
              type="button"
              onClick={() => onNavigate(card.path)}
              className="tl-card text-left rounded-xl border p-5 flex flex-col justify-between gap-4 min-h-[126px]"
              style={{
                backgroundColor: 'var(--tl-surface)',
                borderColor: 'var(--tl-border)',
              }}
            >
              <Icon
                className="w-5 h-5 shrink-0"
                style={{ color: 'var(--tl-text)' }}
                aria-hidden="true"
              />
              <div className="space-y-1">
                <h3
                  className="font-display text-sm font-semibold tracking-tight"
                  style={{ color: 'var(--tl-text)' }}
                >
                  {card.title}
                </h3>
                <p
                  className="text-xs leading-relaxed"
                  style={{ color: 'var(--tl-text-muted)' }}
                >
                  {card.subtitle}
                </p>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
