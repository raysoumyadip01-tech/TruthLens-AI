import React, { useCallback, useState, useEffect } from 'react';
import {
  AlertCircle,
  Camera,
  Loader2,
  Upload,
  X,
} from 'lucide-react';
import { auth, authFetch } from '../lib/firebase.ts';
import { saveDemoInvestigation } from '../lib/demo-store.ts';
import {
  createImagePreviewThumbnail,
  extractVideoKeyFrames,
  readAudioDurationLabel,
} from '../lib/media-extract.ts';
import { SUPPORTED_LANGUAGES } from '../lib/languages.ts';
import { sanitizeUserFacingProse } from '../lib/text-format.ts';
import type { InvestigationDetail } from '../types/truthlens.ts';
import { MediaTabs, type ScanTabType } from './MediaTabs.tsx';
import { CameraCapturePanel } from './CameraCapturePanel.tsx';

interface UploadScanPanelProps {
  isGuest: boolean;
  onAnalysisComplete: (detail: InvestigationDetail, previewUrl?: string | null) => void;
}

const FILE_RULES: Record<
  'image' | 'video' | 'audio',
  {
    accept: string;
    formatsLabel: string;
    maxLabel: string;
    maxBytes: number;
    guestEndpoint: string;
    authEndpoint: string;
  }
> = {
  image: {
    accept: '.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp',
    formatsLabel: 'Supports JPEG, PNG, WebP (up to 10 MB).',
    maxLabel: '10 MB',
    maxBytes: 10 * 1024 * 1024,
    guestEndpoint: '/api/demo/media/image',
    authEndpoint: '/api/scan/image',
  },
  video: {
    accept: '.mp4,.webm,.mov,.avi,video/mp4,video/webm,video/quicktime,video/x-msvideo',
    formatsLabel: 'Supports MP4, WebM, MOV, AVI (up to 30 MB).',
    maxLabel: '30 MB',
    maxBytes: 30 * 1024 * 1024,
    guestEndpoint: '/api/demo/media/video',
    authEndpoint: '/api/scan/video',
  },
  audio: {
    accept: '.wav,.mp3,.ogg,.flac,.m4a,audio/wav,audio/mpeg,audio/ogg,audio/flac,audio/mp4',
    formatsLabel: 'Supports WAV, MP3, OGG, FLAC, M4A (up to 20 MB).',
    maxLabel: '20 MB',
    maxBytes: 20 * 1024 * 1024,
    guestEndpoint: '/api/demo/media/audio',
    authEndpoint: '/api/scan/audio',
  },
};

export function UploadScanPanel({ isGuest, onAnalysisComplete }: UploadScanPanelProps) {
  const [activeTab, setActiveTab] = useState<ScanTabType>('image');
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [showCamera, setShowCamera] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  const [captionContext, setCaptionContext] = useState('');
  const [textContent, setTextContent] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [resultLanguage, setResultLanguage] = useState('match');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!file) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const handleTabChange = (nextTab: ScanTabType) => {
    setActiveTab(nextTab);
    setFile(null);
    setShowCamera(false);
    setError(null);
  };

  const acceptPickedFile = useCallback(
    (chosen: File | null, modality: 'image' | 'video' | 'audio') => {
      setError(null);
      if (!chosen) {
        setFile(null);
        return;
      }
      const rule = FILE_RULES[modality];
      if (chosen.size > rule.maxBytes) {
        setError(`This file exceeds the ${rule.maxLabel} upload limit.`);
        return;
      }
      setFile(chosen);
      setShowCamera(false);
    },
    [],
  );

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    if (activeTab === 'text') return;
    const dropped = e.dataTransfer.files?.[0] || null;
    acceptPickedFile(dropped, activeTab);
  };

  const handleAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (activeTab === 'text') {
      const trimmedText = textContent.trim();
      const trimmedUrl = sourceUrl.trim();
      const payloadText =
        trimmedText.length >= 12
          ? trimmedText
          : trimmedUrl
            ? `Verify the article or claim at this source: ${trimmedUrl}`
            : '';

      if (payloadText.length < 12) {
        setError('Enter a claim, headline, or URL (at least 12 characters) to analyze.');
        return;
      }

      setSubmitting(true);
      try {
        let json: InvestigationDetail & { error?: string };
        if (isGuest) {
          const resp = await fetch('/api/demo/verify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              content: payloadText,
              sourceUrl: trimmedUrl,
              inputLanguage: 'auto',
              resultLanguage,
            }),
          });
          json = (await resp.json().catch(() => ({}))) as InvestigationDetail & { error?: string };
          if (!resp.ok) throw new Error(json.error || 'Verification failed.');
          json = saveDemoInvestigation(json);
        } else {
          const resp = await authFetch('/api/scan/text', {
            method: 'POST',
            body: JSON.stringify({
              content: payloadText,
              sourceUrl: trimmedUrl,
              inputLanguage: 'auto',
              resultLanguage,
            }),
          });
          json = (await resp.json().catch(() => ({}))) as InvestigationDetail & { error?: string };
          if (!resp.ok) throw new Error(json.error || 'Verification failed.');
        }
        onAnalysisComplete(json, null);
      } catch (err) {
        const raw = err instanceof Error ? err.message : 'Unable to complete verification right now.';
        setError(sanitizeUserFacingProse(raw) || 'Unable to complete verification right now.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!file) {
      setError(`Please select or drop a ${activeTab} file first.`);
      return;
    }

    const rule = FILE_RULES[activeTab];
    setSubmitting(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      if (captionContext.trim()) {
        formData.append('captionContext', captionContext.trim());
      }
      formData.append('resultLanguage', resultLanguage);

      if (activeTab === 'image') {
        const previewDataUrl = await createImagePreviewThumbnail(file);
        if (previewDataUrl) formData.append('previewDataUrl', previewDataUrl);
      } else if (activeTab === 'video') {
        const keyFrames = await extractVideoKeyFrames(file, 5);
        if (keyFrames.length > 0) formData.append('keyFramesJson', JSON.stringify(keyFrames));
      } else if (activeTab === 'audio') {
        const durationLabel = await readAudioDurationLabel(file);
        if (durationLabel) formData.append('durationLabel', durationLabel);
      }

      let resp: Response;
      if (isGuest) {
        resp = await fetch(rule.guestEndpoint, {
          method: 'POST',
          body: formData,
        });
      } else {
        await auth.authStateReady();
        const user = auth.currentUser;
        if (!user) throw new Error('Please sign in to save scans to your cloud account.');
        const token = await user.getIdToken();
        resp = await fetch(rule.authEndpoint, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: formData,
        });
      }

      let json = (await resp.json().catch(() => ({}))) as InvestigationDetail & { error?: string };
      if (!resp.ok) {
        throw new Error(json.error || `Unable to analyze this ${activeTab} file.`);
      }
      if (isGuest) {
        json = saveDemoInvestigation(json);
      }

      onAnalysisComplete(json, previewUrl);
    } catch (err) {
      const raw = err instanceof Error ? err.message : `Unable to analyze this ${activeTab} file.`;
      setError(sanitizeUserFacingProse(raw) || `Unable to analyze this ${activeTab} file.`);
    } finally {
      setSubmitting(false);
    }
  };

  const currentRule = activeTab !== 'text' ? FILE_RULES[activeTab] : null;

  return (
    <section
      aria-label="Upload and scan media"
      className="rounded-xl border p-5 sm:p-6 flex flex-col justify-between gap-4 h-full"
      style={{
        backgroundColor: 'var(--tl-surface)',
        borderColor: 'var(--tl-border)',
      }}
    >
      <form onSubmit={handleAnalyze} className="flex flex-col justify-between gap-4 h-full">
        <div className="space-y-4">
          <h2
            className="font-display text-[17px] font-semibold tracking-tight"
            style={{ color: 'var(--tl-text)' }}
          >
            Upload &amp; Scan Media
          </h2>

          <MediaTabs activeTab={activeTab} onChange={handleTabChange} />

          {error && (
            <div
              role="alert"
              className="rounded-lg border px-3 py-2.5 text-xs flex items-start gap-2"
              style={{
                backgroundColor: 'var(--tl-bg)',
                borderColor: 'var(--tl-contradict)',
                color: 'var(--tl-contradict)',
              }}
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span className="tl-wrap">{error}</span>
            </div>
          )}

          {activeTab !== 'text' && currentRule ? (
            <div className="space-y-3">
              {activeTab === 'image' && showCamera ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium" style={{ color: 'var(--tl-text-muted)' }}>
                      Camera Capture
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowCamera(false)}
                      className="text-xs font-medium hover:underline"
                      style={{ color: 'var(--tl-text)' }}
                    >
                      Back to Upload
                    </button>
                  </div>
                  <CameraCapturePanel
                    onPhotoReady={(captured) => acceptPickedFile(captured, 'image')}
                  />
                </div>
              ) : (
                <>
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragOver(true);
                    }}
                    onDragLeave={() => setDragOver(false)}
                    onDrop={handleDrop}
                    className="relative"
                  >
                    <label
                      htmlFor={`dashboard-file-${activeTab}`}
                      className="flex flex-col items-center justify-center rounded-lg border border-dashed px-4 py-7 min-h-[156px] cursor-pointer transition-colors text-center"
                      style={{
                        backgroundColor: dragOver ? 'var(--tl-surface-elevated)' : 'var(--tl-bg)',
                        borderColor: dragOver ? 'var(--tl-accent)' : 'var(--tl-border-strong)',
                      }}
                    >
                      <Upload
                        className="w-5 h-5 mb-2.5"
                        style={{ color: 'var(--tl-text-muted)' }}
                        aria-hidden="true"
                      />
                      <span
                        className="text-xs sm:text-[13px] font-medium max-w-full truncate px-2"
                        style={{ color: 'var(--tl-text)' }}
                      >
                        {file ? file.name : 'Drop file here or click to browse.'}
                      </span>
                      <span
                        className="text-xs mt-1"
                        style={{ color: 'var(--tl-text-muted)' }}
                      >
                        {file
                          ? `${(file.size / 1024).toFixed(1)} KB selected`
                          : currentRule.formatsLabel}
                      </span>
                      <input
                        id={`dashboard-file-${activeTab}`}
                        type="file"
                        accept={currentRule.accept}
                        onChange={(e) => {
                          acceptPickedFile(e.target.files?.[0] || null, activeTab);
                          e.target.value = '';
                        }}
                        className="sr-only"
                      />
                    </label>

                    {file && (
                      <button
                        type="button"
                        onClick={() => setFile(null)}
                        aria-label="Clear selected file"
                        className="absolute top-2.5 right-2.5 p-1.5 rounded-md border"
                        style={{
                          backgroundColor: 'var(--tl-surface)',
                          borderColor: 'var(--tl-border)',
                          color: 'var(--tl-text-muted)',
                        }}
                      >
                        <X className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>

                  {activeTab === 'image' && (
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setShowCamera(true)}
                        className="inline-flex items-center gap-1.5 text-xs font-medium hover:underline"
                        style={{ color: 'var(--tl-text-muted)' }}
                      >
                        <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Capture with camera</span>
                      </button>
                    </div>
                  )}

                  {previewUrl && (
                    <div
                      className="rounded-lg border p-2.5 flex items-center justify-center"
                      style={{ backgroundColor: 'var(--tl-bg)', borderColor: 'var(--tl-border)' }}
                    >
                      {activeTab === 'image' && (
                        <img
                          src={previewUrl}
                          alt="Selected image preview"
                          className="max-h-32 rounded object-contain"
                        />
                      )}
                      {activeTab === 'video' && (
                        <video src={previewUrl} controls className="max-h-32 w-full rounded" />
                      )}
                      {activeTab === 'audio' && (
                        <audio src={previewUrl} controls className="w-full" />
                      )}
                    </div>
                  )}

                  <div>
                    <label htmlFor={`dashboard-caption-${activeTab}`} className="sr-only">
                      Optional caption or claim shared with this file
                    </label>
                    <input
                      id={`dashboard-caption-${activeTab}`}
                      type="text"
                      value={captionContext}
                      onChange={(e) => setCaptionContext(e.target.value)}
                      placeholder="Optional caption or context to check..."
                      className="w-full rounded-lg border px-3 py-2 text-xs"
                      style={{
                        backgroundColor: 'var(--tl-bg)',
                        borderColor: 'var(--tl-border)',
                        color: 'var(--tl-text)',
                      }}
                    />
                  </div>
                </>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <div>
                <label htmlFor="dashboard-claim-text" className="sr-only">
                  Paste news headline, social post, or claim
                </label>
                <textarea
                  id="dashboard-claim-text"
                  rows={4}
                  value={textContent}
                  onChange={(e) => setTextContent(e.target.value)}
                  placeholder="Paste news text, social post, or factual claim..."
                  className="w-full rounded-lg border px-3 py-2.5 text-xs sm:text-[13px] leading-relaxed"
                  style={{
                    backgroundColor: 'var(--tl-bg)',
                    borderColor: 'var(--tl-border)',
                    color: 'var(--tl-text)',
                  }}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="dashboard-claim-url" className="sr-only">
                    Optional article URL
                  </label>
                  <input
                    id="dashboard-claim-url"
                    type="url"
                    value={sourceUrl}
                    onChange={(e) => setSourceUrl(e.target.value)}
                    placeholder="Optional URL (https://...)"
                    className="w-full rounded-lg border px-3 py-2 text-xs"
                    style={{
                      backgroundColor: 'var(--tl-bg)',
                      borderColor: 'var(--tl-border)',
                      color: 'var(--tl-text)',
                    }}
                  />
                </div>
                <div>
                  <label htmlFor="dashboard-result-lang" className="sr-only">
                    Result language
                  </label>
                  <select
                    id="dashboard-result-lang"
                    value={resultLanguage}
                    onChange={(e) => setResultLanguage(e.target.value)}
                    className="w-full rounded-lg border px-2.5 py-2 text-xs"
                    style={{
                      backgroundColor: 'var(--tl-bg)',
                      borderColor: 'var(--tl-border)',
                      color: 'var(--tl-text)',
                    }}
                  >
                    <option value="match">Match input language</option>
                    {SUPPORTED_LANGUAGES.map((lang) => (
                      <option key={lang.code} value={lang.code}>
                        {lang.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="space-y-2">
          <button
            type="submit"
            disabled={submitting}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 min-h-[44px] rounded-lg text-xs sm:text-[13px] font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
            style={{
              backgroundColor: 'var(--tl-accent)',
              color: 'var(--tl-accent-contrast)',
            }}
          >
            {submitting && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
            <span>
              {submitting
                ? 'Analyzing...'
                : activeTab === 'text'
                  ? 'Analyze Text & URL'
                  : 'Analyze Media'}
            </span>
          </button>
          <p className="text-[11px] leading-snug text-center" style={{ color: 'var(--tl-text-muted)' }}>
            Submitted media and text may be sent to configured verification services solely to run authenticity and source checks.
          </p>
        </div>
      </form>
    </section>
  );
}
