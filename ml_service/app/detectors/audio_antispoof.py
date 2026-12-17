import os
import subprocess
import tempfile
from typing import Any, Dict, Optional

import numpy as np


class AudioAntiSpoofDetector:
    """
    Dedicated voice anti-spoofing detector (Wav2Vec2 / AASIST / RawNet2 via Hugging Face/PyTorch).
    Resamples input audio to 16 kHz mono WAV using ffmpeg before inference.
    Strictly separate from Whisper/Gemini transcription.
    """

    def __init__(self) -> None:
        self.model_id = os.getenv("AUDIO_SPOOF_MODEL_ID", "").strip()
        self.eval_note = os.getenv("AUDIO_EVAL_METRICS_NOTE", "").strip() or (
            "Evaluate EER / F1 on ASVspoof / FakeAVCeleb held-out test sets before reporting metrics."
        )
        self._processor: Any = None
        self._model: Any = None
        self._load_error: Optional[str] = None
        self._loaded = False

    def _ensure_loaded(self) -> None:
        if self._loaded:
            return
        self._loaded = True
        if not self.model_id:
            self._load_error = (
                "Audio deepfake anti-spoofing model is not configured (AUDIO_SPOOF_MODEL_ID unset). "
                "Provide a Wav2Vec2/AASIST/RawNet2 checkpoint trained on ASVspoof to enable synthetic voice scoring."
            )
            return

        try:
            from transformers import AutoFeatureExtractor, AutoModelForAudioClassification

            self._processor = AutoFeatureExtractor.from_pretrained(self.model_id)
            self._model = AutoModelForAudioClassification.from_pretrained(self.model_id)
            self._model.eval()
        except Exception as exc:
            self._load_error = f"Failed to load audio anti-spoofing model '{self.model_id}': {exc}"

    def status_info(self) -> Dict[str, Any]:
        self._ensure_loaded()
        return {
            "loaded": self._model is not None,
            "model_id": self.model_id or None,
            "error": self._load_error,
        }

    def _resample_to_16k_mono(self, audio_bytes: bytes) -> np.ndarray:
        import soundfile as sf

        with tempfile.TemporaryDirectory(prefix="tl_aud_") as tmp_dir:
            in_path = os.path.join(tmp_dir, "in_audio.bin")
            out_path = os.path.join(tmp_dir, "out_16k.wav")
            with open(in_path, "wb") as fh:
                fh.write(audio_bytes)
            subprocess.run(
                [
                    "ffmpeg",
                    "-y",
                    "-i",
                    in_path,
                    "-ac",
                    "1",
                    "-ar",
                    "16000",
                    "-t",
                    "120",
                    "-acodec",
                    "pcm_s16le",
                    out_path,
                ],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                check=True,
                timeout=12,
            )
            waveform, _sr = sf.read(out_path, dtype="float32")
            return np.asarray(waveform, dtype=np.float32)

    def predict(self, audio_bytes: bytes) -> Dict[str, Any]:
        self._ensure_loaded()
        if self._model is None or self._processor is None:
            return {
                "status": "not_configured",
                "label": "Audio deepfake model not connected",
                "summary": self._load_error or "Audio anti-spoofing model not configured.",
                "modelName": "AUDIO_SPOOF_MODEL_ID",
                "evaluationMetricsNote": self.eval_note,
                "limitations": "Speech transcription never proves or disproves synthetic voice cloning.",
            }

        try:
            waveform = self._resample_to_16k_mono(audio_bytes)
        except Exception as exc:
            return {
                "status": "unavailable",
                "label": "Invalid Audio",
                "summary": f"FFmpeg audio decoding/16kHz resampling failed: {exc}",
                "modelName": self.model_id,
            }

        # Trim silence check
        if waveform.size < 4000 or float(np.max(np.abs(waveform))) < 1e-3:
            return {
                "status": "configured",
                "label": "Inconclusive",
                "summary": "Audio clip is silent or shorter than 0.25s after resampling; anti-spoofing score cannot be determined reliably.",
                "modelName": self.model_id,
                "evaluationMetricsNote": self.eval_note,
                "limitations": "Requires audible vocal frames >= 0.25s at 16 kHz.",
            }

        import torch

        max_samples = 16000 * 15
        clip = waveform[:max_samples]
        inputs = self._processor(clip, sampling_rate=16000, return_tensors="pt", padding=True)
        with torch.no_grad():
            outputs = self._model(**inputs)
            probs = torch.softmax(outputs.logits[0], dim=-1).cpu().tolist()

        id2label = getattr(self._model.config, "id2label", {}) or {}
        spoof_idx = 1 if len(probs) > 1 else 0
        for idx_key, lbl in id2label.items():
            idx = int(idx_key)
            if any(tok in str(lbl).lower() for tok in ("spoof", "fake", "ai", "synth", "clone")):
                spoof_idx = idx
                break

        spoof_prob = float(probs[spoof_idx])
        if spoof_prob >= 0.65:
            label = "Potential Synthetic Media"
        elif spoof_prob <= 0.35:
            label = "Likely Authentic"
        else:
            label = "Inconclusive"

        return {
            "status": "configured",
            "label": label,
            "summary": f"16 kHz mono anti-spoofing inference scored P(Spoof/Cloned)={(spoof_prob * 100):.1f}%.",
            "modelName": self.model_id,
            "confidenceNote": f"Spoof score {(spoof_prob * 100):.1f}%",
            "evaluationMetricsNote": self.eval_note,
            "limitations": "Sensitive to VoIP codecs, loud background noise, and unseen neural vocoders.",
        }
