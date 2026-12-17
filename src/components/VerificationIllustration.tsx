import React, { useState } from 'react';
import { Info } from 'lucide-react';
import realResearchPhoto from '../assets/images/real_person_laptop_research_1797426420136.jpg';

export function VerificationIllustration() {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <section
      aria-label="Truth verification workspace"
      className="rounded-xl border p-5 sm:p-6 flex flex-col justify-between gap-4 h-full"
      style={{
        backgroundColor: 'var(--tl-surface)',
        borderColor: 'var(--tl-border)',
      }}
    >
      <div className="space-y-4">
        <h2
          className="font-display text-[17px] font-semibold tracking-tight"
          style={{ color: 'var(--tl-text)' }}
        >
          Investigate &amp; Find the Truth
        </h2>

        <div
          className="aspect-video w-full rounded-lg border overflow-hidden relative flex items-center justify-center"
          style={{
            backgroundColor: 'var(--tl-bg)',
            borderColor: 'var(--tl-border)',
          }}
        >
          {!imgFailed ? (
            <img
              src={realResearchPhoto}
              alt="Investigative researcher at a laptop using a magnifying loupe to examine photographs and news documents"
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="w-full h-full object-cover"
            />
          ) : (
            <svg
              viewBox="0 0 640 360"
              className="w-full h-full"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              aria-hidden="true"
            >
              <rect width="640" height="360" fill="#F4F1E8" />
              <rect x="170" y="105" width="220" height="140" rx="10" fill="#EAE5D8" stroke="#292921" strokeWidth="2.5" />
              <path d="M140 245H420L445 275H115L140 245Z" fill="#DDD7C9" stroke="#292921" strokeWidth="2.5" />
              <circle cx="410" cy="170" r="46" fill="#FFFFFF" fillOpacity="0.8" stroke="#849184" strokeWidth="3" />
              <path d="M393 170L405 182L430 156" stroke="#292921" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          )}
        </div>
      </div>

      <div
        className="rounded-lg border px-4 py-3 flex items-center gap-2.5 text-xs sm:text-[13px]"
        style={{
          backgroundColor: 'var(--tl-bg)',
          borderColor: 'var(--tl-border)',
          color: 'var(--tl-text-muted)',
        }}
      >
        <Info className="w-4 h-4 shrink-0" style={{ color: 'var(--tl-text-muted)' }} aria-hidden="true" />
        <span>Verify images, videos, audio and information.</span>
      </div>
    </section>
  );
}
