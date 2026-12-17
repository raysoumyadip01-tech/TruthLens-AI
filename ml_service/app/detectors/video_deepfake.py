import os
import tempfile
from typing import Any, Dict, List, Optional

import cv2
import numpy as np
from PIL import Image


class VideoDeepfakeDetector:
    """
    Dedicated video deepfake & face-swap detector using OpenCV frame sampling + Haar face localization
    followed by a pretrained face-swap / deepfake image/frame classifier (VIDEO_DEEPFAKE_MODEL_ID)
    and temporal score aggregation.

    CRITICAL: Never substitutes general AI-image models (such as TIGAS ViT) for video deepfake claims.
    Returns 'Inconclusive' if no visible faces or insufficient decoded frames exist.
    """

    def __init__(self) -> None:
        self.model_id = os.getenv("VIDEO_DEEPFAKE_MODEL_ID", "").strip()
        self.eval_note = os.getenv("VIDEO_EVAL_METRICS_NOTE", "").strip() or (
            "Evaluate frame/video ROC-AUC and F1 on FaceForensics++ / Celeb-DF before citing benchmarks."
        )
        self._processor: Any = None
        self._model: Any = None
        self._face_cascade = cv2.CascadeClassifier(
            cv2.data.haarcascades + "haarcascade_frontalface_default.xml"
        )
        self._load_error: Optional[str] = None
        self._loaded = False

    def _ensure_loaded(self) -> None:
        if self._loaded:
            return
        self._loaded = True
        if not self.model_id:
            self._load_error = (
                "Video deepfake model is not configured (VIDEO_DEEPFAKE_MODEL_ID unset). "
                "Provide a pretrained FaceForensics++ / DFDC / Celeb-DF deepfake checkpoint."
            )
            return

        try:
            from transformers import AutoImageProcessor, AutoModelForImageClassification

            self._processor = AutoImageProcessor.from_pretrained(self.model_id)
            self._model = AutoModelForImageClassification.from_pretrained(self.model_id)
            self._model.eval()
        except Exception as exc:
            self._load_error = f"Failed to load video deepfake model '{self.model_id}': {exc}"

    def status_info(self) -> Dict[str, Any]:
        self._ensure_loaded()
        return {
            "loaded": self._model is not None,
            "model_id": self.model_id or None,
            "error": self._load_error,
        }

    @staticmethod
    def _fmt_ts(seconds: float) -> str:
        total = max(0, int(seconds))
        return f"{total // 60:02d}:{total % 60:02d}"

    def predict(self, video_bytes: bytes) -> Dict[str, Any]:
        self._ensure_loaded()
        if self._model is None or self._processor is None:
            return {
                "status": "not_configured",
                "label": "Deepfake detection model not connected",
                "summary": self._load_error or "Video deepfake detection model not configured.",
                "modelName": "VIDEO_DEEPFAKE_MODEL_ID",
                "evaluationMetricsNote": self.eval_note,
                "limitations": "Never uses image-only generative models as a fake video classifier.",
            }

        import torch

        with tempfile.TemporaryDirectory(prefix="tl_vid_df_") as tmp_dir:
            vid_path = os.path.join(tmp_dir, "input_video.bin")
            with open(vid_path, "wb") as fh:
                fh.write(video_bytes)

            cap = cv2.VideoCapture(vid_path)
            if not cap.isOpened():
                return {
                    "status": "unavailable",
                    "label": "Invalid Video",
                    "summary": "OpenCV failed to open uploaded video stream.",
                    "modelName": self.model_id,
                }

            fps = float(cap.get(cv2.CAP_PROP_FPS) or 25.0)
            if fps <= 0:
                fps = 25.0
            total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
            step = max(1, int(fps))  # ~1 frame per second
            max_samples = 16

            sampled_scores: List[float] = []
            suspicious_timestamps: List[Dict[str, Any]] = []
            frames_checked = 0
            faces_detected = 0

            try:
                frame_idx = 0
                max_frames_to_scan = 45
                while len(sampled_scores) < max_samples and frames_checked < max_frames_to_scan:
                    if total_frames > 0 and frame_idx >= total_frames:
                        break
                    cap.set(cv2.CAP_PROP_POS_FRAMES, frame_idx)
                    ok, bgr = cap.read()
                    if not ok or bgr is None:
                        break
                    frames_checked += 1

                    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
                    faces = self._face_cascade.detectMultiScale(gray, scaleFactor=1.1, minNeighbors=5, minSize=(48, 48))

                    crop_bgr = bgr
                    if len(faces) > 0:
                        faces_detected += 1
                        x, y, w, h = sorted(faces, key=lambda box: box[2] * box[3], reverse=True)[0]
                        pad = int(0.18 * max(w, h))
                        x0 = max(0, x - pad)
                        y0 = max(0, y - pad)
                        x1 = min(bgr.shape[1], x + w + pad)
                        y1 = min(bgr.shape[0], y + h + pad)
                        crop_bgr = bgr[y0:y1, x0:x1]
                    else:
                        # Skip frames without visible faces when using a face-swap detector
                        frame_idx += step
                        continue

                    rgb_pil = Image.fromarray(cv2.cvtColor(crop_bgr, cv2.COLOR_BGR2RGB))
                    inputs = self._processor(images=rgb_pil, return_tensors="pt")
                    with torch.no_grad():
                        outputs = self._model(**inputs)
                        probs = torch.softmax(outputs.logits[0], dim=-1).cpu().tolist()

                    id2label = getattr(self._model.config, "id2label", {}) or {}
                    fake_idx = 1 if len(probs) > 1 else 0
                    for idx_key, lbl in id2label.items():
                        idx = int(idx_key)
                        if any(tok in str(lbl).lower() for tok in ("fake", "deepfake", "manip", "synth")):
                            fake_idx = idx
                            break

                    fake_prob = float(probs[fake_idx])
                    sampled_scores.append(fake_prob)
                    if fake_prob >= 0.65:
                        suspicious_timestamps.append({
                            "timestamp": self._fmt_ts(frame_idx / fps),
                            "score": round(fake_prob, 3),
                            "note": "Face crop scored above deepfake threshold",
                        })
                    frame_idx += step
            finally:
                cap.release()

        if faces_detected < 2 or len(sampled_scores) < 2:
            return {
                "status": "configured",
                "label": "Inconclusive",
                "summary": (
                    f"Checked {frames_checked} sampled frame(s) and detected faces in {faces_detected}; "
                    "insufficient aligned face samples for temporal deepfake scoring."
                ),
                "modelName": self.model_id,
                "evaluationMetricsNote": self.eval_note,
                "limitations": "Face-swap video deepfake classifiers require >= 2 clear visible face detections.",
            }

        mean_score = float(np.mean(sampled_scores))
        max_score = float(np.max(sampled_scores))
        # Temporal blend of mean and 80th percentile
        agg_score = 0.6 * mean_score + 0.4 * float(np.percentile(sampled_scores, 80))

        if agg_score >= 0.65:
            label = "Potential Manipulation"
        elif agg_score <= 0.35:
            label = "Likely Authentic"
        else:
            label = "Inconclusive"

        return {
            "status": "configured",
            "label": label,
            "summary": (
                f"Temporal face-deepfake aggregation over {len(sampled_scores)} aligned face frames: "
                f"mean={(mean_score * 100):.1f}%, peak={(max_score * 100):.1f}%."
            ),
            "modelName": self.model_id,
            "confidenceNote": f"Temporal deepfake score {(agg_score * 100):.1f}%",
            "evaluationMetricsNote": self.eval_note,
            "suspiciousTimestamps": suspicious_timestamps,
            "limitations": "Sensitive to low bitrate compression, heavy lighting shifts, and non-facial manipulations.",
        }
