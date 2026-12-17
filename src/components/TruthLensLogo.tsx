import React from 'react';

interface TruthLensMarkProps {
  size?: number;
  className?: string;
}

export function TruthLensMark({ size = 32, className = '' }: TruthLensMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`shrink-0 ${className}`}
      aria-hidden="true"
    >
      {/* Rounded architectural badge */}
      <rect
        x="1.5"
        y="1.5"
        width="37"
        height="37"
        rx="10"
        fill="var(--tl-surface)"
        stroke="var(--tl-border-strong)"
        strokeWidth="1.5"
      />
      {/* Optical eye-lens frame */}
      <path
        d="M7.5 20C10.9 13.7 15.3 10.8 20 10.8C24.7 10.8 29.1 13.7 32.5 20C29.1 26.3 24.7 29.2 20 29.2C15.3 29.2 10.9 26.3 7.5 20Z"
        stroke="var(--tl-text)"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Soft sage iris ring */}
      <circle
        cx="20"
        cy="20"
        r="5.7"
        stroke="var(--tl-sage)"
        strokeWidth="1.7"
      />
      {/* Crisp verification checkmark inside the lens */}
      <path
        d="M16.1 20.2L18.8 22.9L24.6 16.9"
        stroke="var(--tl-text)"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

interface TruthLensLogoProps {
  size?: 'sm' | 'md' | 'lg';
  stacked?: boolean;
  label?: string;
  className?: string;
}

export function TruthLensLogo({
  size = 'md',
  stacked = false,
  label = 'TruthLens',
  className = '',
}: TruthLensLogoProps) {
  const markSize = size === 'sm' ? 24 : size === 'lg' ? 38 : 30;
  const textSize =
    size === 'sm' ? 'text-[15px]' : size === 'lg' ? 'text-[19px]' : 'text-[16px]';

  if (stacked) {
    return (
      <span
        className={`inline-flex flex-col items-center gap-1.5 whitespace-nowrap shrink-0 ${className}`}
        style={{ color: 'var(--tl-text)' }}
      >
        <TruthLensMark size={markSize} />
        <span className={`font-display font-bold tracking-tight ${textSize} leading-none`}>
          {label}
        </span>
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 ${className}`}
      style={{ color: 'var(--tl-text)' }}
    >
      <TruthLensMark size={markSize} />
      <span className={`font-display font-bold tracking-tight ${textSize} leading-none`}>
        {label}
      </span>
    </span>
  );
}
