import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Camera,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  Upload,
  X,
} from 'lucide-react';
import { auth } from '../lib/firebase.ts';
import { saveDemoInvestigation } from '../lib/demo-store.ts';
import {
  createImagePreviewThumbnail,
  extractVideoKeyFrames,
  readAudioDurationLabel,
} from '../lib/media-extract.ts';
import { SUPPORTED_LANGUAGES } from '../lib/languages.ts';
import { sanitizeUserFacingProse } from '../lib/text-format.ts';
import type { InvestigationDetail } from '../types/truthlens.ts';
import { ProofExplanationView } from '../components/ProofExplanationView.tsx';
import { CameraCapturePanel } from '../components/CameraCapturePanel.tsx';

interface MediaScannerPageProps {
  modality: 'image' | 'video' | 'audio';
  isDemo?: boolean;
  onNavigate: (path: string) => void;
}

const MODALITY_CONFIG = {
  image: {
    title: 'Image Scan',
    subtitle:
      'Upload a JPG, PNG, or WebP photo, or capture one with your camera. Add an optional caption to verify the story shared with the image.',
    accept: '.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp',
    maxLabel: '10 MB',
    maxBytes: 10 * 1024 * 1024,
    authEndpoint: '/api/scan/image',
    demoEndpoint: '/api/demo/media/image',
    buttonLabel: 'Analyze Image',
    formatsLabel: 'Supports JPEG, PNG, WebP up to 10 MB.',
    icon: ImageIcon,
  },
  video: {
    title: 'Video Scan',
    subtitle:
      'Upload an MP4, WebM, MOV, or AVI clip to inspect sampled frames, spoken audio, and optional caption claims.',
    accept: '.mp4,.webm,.mov,.avi,video/mp4,video/webm,video/quicktime,video/x-msvideo',
    maxLabel: '30 MB',
    maxBytes: 30 * 1024 * 1024,
    authEndpoint: '/api/scan/video',
    demoEndpoint: '/api/demo/media/video',
    buttonLabel: 'Analyze Video',
    formatsLabel: 'Supports MP4, WebM, MOV, AVI up to 30 MB.',
    icon: ImageIcon,
  },
  audio: {
    title: 'Audio Scan',
    subtitle:
      'Upload a WAV, MP3, OGG, FLAC, or M4A recording to transcribe speech and review voice authenticity signals.',
    accept: '.wav,.mp3,.ogg,.flac,.m4a,audio/wav,audio/mpeg,audio/ogg,audio/flac,audio/mp4',
    maxLabel: '20 MB',
    maxBytes: 20 * 1024 * 1024,
    authEndpoint: '/api/scan/audio',
    demoEndpoint: '/api/demo/media/audio',
    buttonLabel: 'Analyze Audio',
    formatsLabel: 'Supports WAV, MP3, OGG, FLAC, M4A up to 20 MB.',
    icon: ImageIcon,
  },
};

export function MediaScannerPage({ modality, isDemo = false, onNavigate }: MediaScannerPageProps) {
  const cfg = MODALITY_CONFIG[modality];
  const base = isDemo ? '/demo' : '';

  const [file, setFile] = useState<File | null>(null);
  const [imageInputMode, setImageInputMode] = useState<'upload' | 'camera'>('upload');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [captionContext, setCaptionContext] = useState('');
  const [resultLanguage, setResultLanguage] = useState('match');
  const [sourceUrl, setSourceUrl] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<InvestigationDetail | null>(null);

  useEffect(() => {
    setFile(null);
    setImageInputMode('upload');
    setCaptionContext('');
    setSourceUrl('');
    setError(null);
    setResult(null);
  }, [modality]);

  useEffect(() => {
    if (!file) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const acceptFile = (chosen: File | null) => {
    setError(null);
    setResult(null);
    if (!chosen) {
      setFile(null);
      return;
    }
    if (chosen.size > cfg.maxBytes) {
      setError(`This file exceeds the ${cfg.maxLabel} upload limit.`);
      return;
    }
    setFile(chosen);
    setImageInputMode('upload');
  };

  const runAnalysis = useCallback(async () => {
    setError(null);
    setResult(null);

    if (!file) {
      setError(`Please select a ${modality} file first.`);
      return;
    }

    setSubmitting(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      if (captionContext.trim()) {
        formData.append('captionContext', captionContext.trim());
      }
      formData.append('resultLanguage', resultLanguage);
      if (sourceUrl.trim()) formData.append('sourceUrl', sourceUrl.trim());

      if (modality === 'image') {
        const previewDataUrl = await createImagePreviewThumbnail(file);
        if (previewDataUrl) formData.append('previewDataUrl', previewDataUrl);
      } else if (modality === 'video') {
        const keyFrames = await extractVideoKeyFrames(file, 5);
        if (keyFrames.length > 0) formData.append('keyFramesJson', JSON.stringify(keyFrames));
      } else if (modality === 'audio') {
        const durationLabel = await readAudioDurationLabel(file);
        if (durationLabel) formData.append('durationLabel', durationLabel);
      }

      let resp: Response;
      if (isDemo) {
        resp = await fetch(cfg.demoEndpoint, {
          method: 'POST',
          body: formData,
        });
      } else {
        await auth.authStateReady();
        const user = auth.currentUser;
        if (!user) throw new Error('Please sign in first.');
        const token = await user.getIdToken();
        resp = await fetch(cfg.authEndpoint, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: formData,
        });
      }

      let json = (await resp.json().catch(() => ({}))) as InvestigationDetail & { error?: string };
      if (!resp.ok) {
        throw new Error(json.error || `${modality} verification failed.`);
      }

      if (isDemo) {
        json = saveDemoInvestigation(json);
      }

      setResult(json);
    } catch (err) {
      const raw = err instanceof Error ? err.message : `Unable to analyze this ${modality} file.`;
      setError(sanitizeUserFacingProse(raw) || `Unable to analyze this ${modality} file.`);
    } finally {
      setSubmitting(false);
    }
  }, [file, modality, captionContext, resultLanguage, sourceUrl, isDemo, cfg]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await runAnalysis();
  };

  return (
    <div className="space-y-6">
      <section
        className="rounded-xl border p-5 sm:p-6 space-y-5"
        style={{ backgroundColor: 'var(--tl-surface)', borderColor: 'var(--tl-border)' }}
      >
        <div>
          <h2 className="font-display text-lg sm:text-xl font-semibold tracking-tight">
            {cfg.title}
          </h2>
          <p className="mt-1 text-xs sm:text-sm leading-relaxed" style={{ color: 'var(--tl-text-muted)' }}>
            {cfg.subtitle}
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-lg border p-3.5 text-xs flex flex-wrap items-center justify-between gap-3"
            style={{
              borderColor: 'var(--tl-contradict)',
              color: 'var(--tl-contradict)',
              backgroundColor: 'var(--tl-bg)',
            }}
          >
            <div className="flex items-start gap-2 min-w-0 flex-1">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span className="tl-wrap">{error}</span>
            </div>
            {file && (
              <button
                type="button"
                onClick={() => void runAnalysis()}
                disabled={submitting}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded border text-xs font-semibold whitespace-nowrap shrink-0"
                style={{
                  borderColor: 'var(--tl-contradict)',
                  backgroundColor: 'var(--tl-surface)',
                  color: 'var(--tl-contradict)',
                }}
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Retry</span>
              </button>
            )}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-5">
          {modality === 'image' && (
            <div
              className="grid grid-cols-2 gap-1 p-1 rounded-lg border max-w-xs"
              style={{ backgroundColor: 'var(--tl-bg)', borderColor: 'var(--tl-border)' }}
            >
              <button
                type="button"
                onClick={() => setImageInputMode('upload')}
                className="inline-flex items-center justify-center gap-2 px-3 py-2 min-h-[40px] rounded-md text-xs font-semibold transition-colors"
                style={{
                  backgroundColor: imageInputMode === 'upload' ? 'var(--tl-surface)' : 'transparent',
                  color: imageInputMode === 'upload' ? 'var(--tl-text)' : 'var(--tl-text-muted)',
                }}
              >
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Upload File</span>
              </button>
              <button
                type="button"
                onClick={() => setImageInputMode('camera')}
                className="inline-flex items-center justify-center gap-2 px-3 py-2 min-h-[40px] rounded-md text-xs font-semibold transition-colors"
                style={{
                  backgroundColor: imageInputMode === 'camera' ? 'var(--tl-surface)' : 'transparent',
                  color: imageInputMode === 'camera' ? 'var(--tl-text)' : 'var(--tl-text-muted)',
                }}
              >
                <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Use Camera</span>
              </button>
            </div>
          )}

          {modality === 'image' && imageInputMode === 'camera' ? (
            <CameraCapturePanel onPhotoReady={(captured) => acceptFile(captured)} />
          ) : (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                acceptFile(e.dataTransfer.files?.[0] || null);
              }}
              className="relative"
            >
              <label
                htmlFor={`media-file-${modality}`}
                className="flex flex-col items-center justify-center rounded-lg border border-dashed p-6 min-h-[140px] cursor-pointer transition-colors text-center"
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
                <span className="text-sm font-medium break-all">
                  {file ? file.name : `Drop ${modality} file here or click to browse`}
                </span>
                <span className="text-xs mt-1" style={{ color: 'var(--tl-text-muted)' }}>
                  {file
                    ? `${(file.size / 1024).toFixed(1)} KB ready to analyze`
                    : cfg.formatsLabel}
                </span>
                <input
                  id={`media-file-${modality}`}
                  type="file"
                  accept={cfg.accept}
                  onChange={(e) => {
                    acceptFile(e.target.files?.[0] || null);
                    e.target.value = '';
                  }}
                  className="sr-only"
                />
              </label>

              {file && (
                <button
                  type="button"
                  onClick={() => setFile(null)}
                  aria-label="Remove selected file"
                  className="absolute top-3 right-3 p-1.5 rounded-md border"
                  style={{
                    backgroundColor: 'var(--tl-surface)',
                    borderColor: 'var(--tl-border)',
                    color: 'var(--tl-text-muted)',
                  }}
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              )}
            </div>
          )}

          {previewUrl && (
            <div
              className="rounded-lg border p-4"
              style={{ backgroundColor: 'var(--tl-bg)', borderColor: 'var(--tl-border)' }}
            >
              <p className="text-xs font-medium mb-2" style={{ color: 'var(--tl-text-muted)' }}>
                Preview ({file?.name})
              </p>
              {modality === 'image' && (
                <img
                  src={previewUrl}
                  alt="Selected media preview"
                  className="max-h-72 rounded object-contain mx-auto"
                />
              )}
              {modality === 'video' && (
                <video src={previewUrl} controls className="max-h-72 w-full rounded" />
              )}
              {modality === 'audio' && <audio src={previewUrl} controls className="w-full" />}
            </div>
          )}

          <div>
            <label htmlFor={`caption-${modality}`} className="block text-xs font-medium mb-1.5">
              Caption, Headline, or Claim Shared With This File (Optional)
            </label>
            <textarea
              id={`caption-${modality}`}
              rows={3}
              value={captionContext}
              onChange={(e) => setCaptionContext(e.target.value)}
              placeholder="Paste any caption or claim made about this file to verify it against trusted sources..."
              className="w-full rounded-lg border px-3.5 py-2.5 text-sm"
              style={{
                backgroundColor: 'var(--tl-bg)',
                borderColor: 'var(--tl-border)',
                color: 'var(--tl-text)',
              }}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor={`result-lang-${modality}`} className="block text-xs font-medium mb-1.5">
                Report Language
              </label>
              <select
                id={`result-lang-${modality}`}
                value={resultLanguage}
                onChange={(e) => setResultLanguage(e.target.value)}
                className="w-full rounded-lg border px-3 py-2 min-h-[42px] text-sm"
                style={{
                  backgroundColor: 'var(--tl-bg)',
                  borderColor: 'var(--tl-border)',
                  color: 'var(--tl-text)',
                }}
              >
                <option value="match">Match caption language automatically</option>
                {SUPPORTED_LANGUAGES.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.name} {lang.nativeName !== lang.name ? `(${lang.nativeName})` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor={`url-${modality}`} className="block text-xs font-medium mb-1.5">
                Source Link (Optional)
              </label>
              <input
                id={`url-${modality}`}
                type="url"
                value={sourceUrl}
                onChange={(e) => setSourceUrl(e.target.value)}
                placeholder="https://example.org/post"
                className="w-full rounded-lg border px-3.5 py-2 min-h-[42px] text-sm"
                style={{
                  backgroundColor: 'var(--tl-bg)',
                  borderColor: 'var(--tl-border)',
                  color: 'var(--tl-text)',
                }}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
            <p className="text-xs" style={{ color: 'var(--tl-text-muted)' }}>
              {isDemo
                ? 'Saved locally in this browser.'
                : 'Saved privately to your account history.'}
            </p>
            <button
              type="submit"
              disabled={submitting || !file}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] rounded-lg text-xs sm:text-[13px] font-semibold whitespace-nowrap shrink-0 transition-opacity hover:opacity-90 disabled:opacity-50"
              style={{
                backgroundColor: 'var(--tl-accent)',
                color: 'var(--tl-accent-contrast)',
              }}
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
              <span>{submitting ? 'Analyzing...' : cfg.buttonLabel}</span>
            </button>
          </div>
        </form>
      </section>

      {result && (
        <section aria-label="Verification result">
          <ProofExplanationView
            detail={result}
            liveMediaPreviewUrl={previewUrl}
            showFullReportButton
            onOpenFullReport={() => onNavigate(`${base}/reports/${result.investigation.id}`)}
            onRetry={() => void runAnalysis()}
          />
        </section>
      )}
    </div>
  );
}
