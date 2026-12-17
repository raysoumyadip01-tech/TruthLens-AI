import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Check, RefreshCw, RotateCcw, SwitchCamera, Upload } from 'lucide-react';

interface CameraCapturePanelProps {
  onPhotoReady: (file: File) => void;
}

export function CameraCapturePanel({ onPhotoReady }: CameraCapturePanelProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraState, setCameraState] = useState<'idle' | 'starting' | 'active' | 'captured' | 'fallback'>('idle');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [capturedBlob, setCapturedBlob] = useState<Blob | null>(null);
  const [capturedPreviewUrl, setCapturedPreviewUrl] = useState<string | null>(null);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      stopStream();
    };
  }, [stopStream]);

  useEffect(() => {
    return () => {
      if (capturedPreviewUrl) {
        URL.revokeObjectURL(capturedPreviewUrl);
      }
    };
  }, [capturedPreviewUrl]);

  const startCamera = useCallback(
    async (mode: 'environment' | 'user' = facingMode) => {
      setCameraError(null);
      stopStream();

      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        setCameraState('fallback');
        setCameraError(
          'Live camera preview is unavailable in this browser or context. Use the device camera upload button below.',
        );
        return;
      }

      setCameraState('starting');
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: mode },
            width: { ideal: 1280 },
            height: { ideal: 960 },
          },
          audio: false,
        });
        streamRef.current = stream;
        setCameraState('active');
        // Wait briefly for video element ref if just mounted
        requestAnimationFrame(() => {
          if (videoRef.current) {
            videoRef.current.srcObject = stream;
            void videoRef.current.play().catch(() => {});
          }
        });
      } catch (err) {
        stopStream();
        setCameraState('fallback');
        const msg = err instanceof Error ? err.message : 'Camera permission denied or unavailable.';
        setCameraError(
          `Could not open live camera (${msg}). You can still capture or select a photo directly below.`,
        );
      }
    },
    [facingMode, stopStream],
  );

  const handleToggleFacing = () => {
    const next = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(next);
    if (cameraState === 'active') {
      void startCamera(next);
    }
  };

  const handleCaptureFrame = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        stopStream();
        setCapturedBlob(blob);
        const url = URL.createObjectURL(blob);
        setCapturedPreviewUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return url;
        });
        setCameraState('captured');
      },
      'image/jpeg',
      0.92,
    );
  };

  const handleUsePhoto = () => {
    if (!capturedBlob) return;
    const capturedFile = new File(
      [capturedBlob],
      `truthlens_capture_${Date.now()}.jpg`,
      { type: 'image/jpeg' },
    );
    onPhotoReady(capturedFile);
  };

  const handleNativeCaptureInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0];
    if (picked) {
      onPhotoReady(picked);
    }
  };

  return (
    <div
      className="rounded-lg border p-4 sm:p-5 space-y-4"
      style={{ backgroundColor: 'var(--tl-bg)', borderColor: 'var(--tl-border)' }}
    >
      {cameraState === 'idle' && (
        <div className="text-center space-y-3 py-4">
          <Camera className="w-7 h-7 mx-auto" style={{ color: 'var(--tl-accent)' }} aria-hidden="true" />
          <div className="space-y-1">
            <p className="text-sm font-medium">Capture a photo directly for verification</p>
            <p className="text-xs max-w-md mx-auto" style={{ color: 'var(--tl-text-muted)' }}>
              Camera permission is only requested when you tap Start Camera. Your captured JPEG goes
              straight through the same cryptographic &amp; forensic pipeline.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => void startCamera(facingMode)}
              className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-md text-xs font-semibold"
              style={{
                backgroundColor: 'var(--tl-accent)',
                color: 'var(--tl-accent-contrast)',
              }}
            >
              <Camera className="w-4 h-4" aria-hidden="true" />
              <span>Start Camera</span>
            </button>
            <label
              className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-md border text-xs font-medium cursor-pointer"
              style={{
                backgroundColor: 'var(--tl-surface)',
                borderColor: 'var(--tl-border)',
                color: 'var(--tl-text)',
              }}
            >
              <Upload className="w-4 h-4" aria-hidden="true" />
              <span>Native Mobile Camera</span>
              <input
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handleNativeCaptureInput}
                className="sr-only"
              />
            </label>
          </div>
        </div>
      )}

      {cameraState === 'starting' && (
        <div className="py-8 text-center text-xs" style={{ color: 'var(--tl-text-muted)' }}>
          Requesting camera access...
        </div>
      )}

      {cameraState === 'active' && (
        <div className="space-y-3">
          <div className="relative rounded-lg overflow-hidden bg-black">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="w-full max-h-80 object-contain mx-auto"
            />
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={handleToggleFacing}
              className="inline-flex items-center gap-2 px-3.5 py-2.5 min-h-[44px] rounded-md border text-xs font-medium"
              style={{
                backgroundColor: 'var(--tl-surface)',
                borderColor: 'var(--tl-border)',
                color: 'var(--tl-text)',
              }}
            >
              <SwitchCamera className="w-4 h-4" aria-hidden="true" />
              <span>{facingMode === 'environment' ? 'Switch to Front' : 'Switch to Rear'}</span>
            </button>
            <button
              type="button"
              onClick={handleCaptureFrame}
              className="inline-flex items-center gap-2 px-5 py-2.5 min-h-[44px] rounded-md text-xs font-semibold"
              style={{
                backgroundColor: 'var(--tl-accent)',
                color: 'var(--tl-accent-contrast)',
              }}
            >
              <Camera className="w-4 h-4" aria-hidden="true" />
              <span>Take Photo</span>
            </button>
          </div>
        </div>
      )}

      {cameraState === 'captured' && capturedPreviewUrl && (
        <div className="space-y-3">
          <img
            src={capturedPreviewUrl}
            alt="Captured camera photo preview"
            className="max-h-72 rounded-lg object-contain mx-auto border"
            style={{ borderColor: 'var(--tl-border)' }}
          />
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => void startCamera(facingMode)}
              className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-md border text-xs font-medium"
              style={{
                backgroundColor: 'var(--tl-surface)',
                borderColor: 'var(--tl-border)',
                color: 'var(--tl-text)',
              }}
            >
              <RotateCcw className="w-4 h-4" aria-hidden="true" />
              <span>Retake</span>
            </button>
            <button
              type="button"
              onClick={handleUsePhoto}
              className="inline-flex items-center gap-2 px-5 py-2.5 min-h-[44px] rounded-md text-xs font-semibold"
              style={{
                backgroundColor: 'var(--tl-accent)',
                color: 'var(--tl-accent-contrast)',
              }}
            >
              <Check className="w-4 h-4" aria-hidden="true" />
              <span>Use This Photo</span>
            </button>
          </div>
        </div>
      )}

      {cameraState === 'fallback' && (
        <div className="space-y-3 py-2 text-center">
          {cameraError && (
            <p className="text-xs leading-relaxed" style={{ color: 'var(--tl-unverified)' }}>
              {cameraError}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => void startCamera(facingMode)}
              className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-md border text-xs font-medium"
              style={{
                backgroundColor: 'var(--tl-surface)',
                borderColor: 'var(--tl-border)',
                color: 'var(--tl-text)',
              }}
            >
              <RefreshCw className="w-4 h-4" aria-hidden="true" />
              <span>Try Camera Again</span>
            </button>
            <label
              className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-md text-xs font-semibold cursor-pointer"
              style={{
                backgroundColor: 'var(--tl-accent)',
                color: 'var(--tl-accent-contrast)',
              }}
            >
              <Camera className="w-4 h-4" aria-hidden="true" />
              <span>Capture / Pick Photo</span>
              <input
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handleNativeCaptureInput}
                className="sr-only"
              />
            </label>
          </div>
        </div>
      )}
    </div>
  );
}
