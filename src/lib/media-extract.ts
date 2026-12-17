import type { MediaKeyFrame } from '../types/truthlens.ts';

export function formatSecondsTimestamp(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const total = Math.floor(sec);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export async function createImagePreviewThumbnail(file: File): Promise<string | null> {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    const timer = setTimeout(() => {
      URL.revokeObjectURL(objectUrl);
      resolve(null);
    }, 3000);

    img.onload = () => {
      clearTimeout(timer);
      try {
        const maxWidth = 640;
        const scale = img.width > maxWidth ? maxWidth / img.width : 1;
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
        URL.revokeObjectURL(objectUrl);
        resolve(dataUrl.length <= 120_000 ? dataUrl : null);
      } catch {
        URL.revokeObjectURL(objectUrl);
        resolve(null);
      }
    };

    img.onerror = () => {
      clearTimeout(timer);
      URL.revokeObjectURL(objectUrl);
      resolve(null);
    };

    img.src = objectUrl;
  });
}

export async function extractVideoKeyFrames(file: File, maxFrames = 5): Promise<MediaKeyFrame[]> {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';

    let finished = false;
    const finish = (frames: MediaKeyFrame[]) => {
      if (finished) return;
      finished = true;
      clearTimeout(hardTimer);
      video.src = '';
      URL.revokeObjectURL(objectUrl);
      resolve(frames);
    };

    const hardTimer = setTimeout(() => finish([]), 5000);

    video.onerror = () => finish([]);

    video.onloadedmetadata = async () => {
      const duration = video.duration;
      if (!Number.isFinite(duration) || duration <= 0) {
        finish([]);
        return;
      }

      const ratios =
        maxFrames >= 5 ? [0.05, 0.25, 0.5, 0.75, 0.92] : [0.1, 0.5, 0.88];
      const targets = Array.from(
        new Set(ratios.map((r) => Math.max(0, Math.min(duration - 0.05, duration * r)))),
      );

      const frames: MediaKeyFrame[] = [];
      const canvas = document.createElement('canvas');
      const vw = video.videoWidth || 320;
      const vh = video.videoHeight || 180;
      const targetW = Math.min(320, vw);
      const targetH = Math.max(1, Math.round((vh / vw) * targetW));
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        finish([]);
        return;
      }

      for (const sec of targets) {
        if (finished) break;
        const ok = await new Promise<boolean>((seekResolve) => {
          const seekTimer = setTimeout(() => seekResolve(false), 1200);
          video.onseeked = () => {
            clearTimeout(seekTimer);
            seekResolve(true);
          };
          video.currentTime = sec;
        });
        if (!ok) continue;
        try {
          ctx.drawImage(video, 0, 0, targetW, targetH);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.65);
          if (dataUrl.startsWith('data:image/jpeg;base64,') && dataUrl.length <= 100_000) {
            frames.push({
              timestamp: formatSecondsTimestamp(sec),
              dataUrl,
            });
          }
        } catch {
          // Skip frame if canvas read fails
        }
      }

      finish(frames);
    };

    video.src = objectUrl;
  });
}

export async function readAudioDurationLabel(file: File): Promise<string | null> {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const audio = document.createElement('audio');
    const timer = setTimeout(() => {
      URL.revokeObjectURL(objectUrl);
      resolve(null);
    }, 2500);

    audio.onloadedmetadata = () => {
      clearTimeout(timer);
      const dur = audio.duration;
      URL.revokeObjectURL(objectUrl);
      resolve(Number.isFinite(dur) && dur > 0 ? formatSecondsTimestamp(dur) : null);
    };

    audio.onerror = () => {
      clearTimeout(timer);
      URL.revokeObjectURL(objectUrl);
      resolve(null);
    };

    audio.src = objectUrl;
  });
}
