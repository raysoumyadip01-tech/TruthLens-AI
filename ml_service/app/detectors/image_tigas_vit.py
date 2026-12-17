import io
import os
from typing import Any, Dict, List, Optional

from PIL import Image, ImageOps

Image.MAX_IMAGE_PIXELS = 45_000_000


class TigasAndSecondaryImageDetector:
    """
    Loads the custom TIGAS ViT checkpoint (google/vit-base-patch16-224-in21k trained on
    565 images from H1merka/TIGAS_dataset: Label 0 = Real, Label 1 = AI-generated)
    plus an optional secondary pretrained AI-image detector for side-by-side comparison.
    """

    def __init__(self) -> None:
        self.tigas_dir = os.getenv("TIGAS_VIT_MODEL_DIR", "./models/tigas_vit").strip()
        self.secondary_id = os.getenv("SECONDARY_IMAGE_DETECTOR_ID", "").strip()
        self.eval_note = os.getenv("TIGAS_EVAL_METRICS_NOTE", "").strip() or (
            "Experimental checkpoint trained on 565 TIGAS images; run evaluate_models.py on an unseen held-out split to populate verified validation/test metrics."
        )
        self._tigas_processor: Any = None
        self._tigas_model: Any = None
        self._secondary_processor: Any = None
        self._secondary_model: Any = None
        self._tigas_load_error: Optional[str] = None
        self._secondary_load_error: Optional[str] = None
        self._loaded = False

    def _ensure_loaded(self) -> None:
        if self._loaded:
            return
        self._loaded = True
        try:
            import torch  # noqa: F401
            from transformers import AutoImageProcessor, AutoModelForImageClassification
        except Exception as exc:
            self._tigas_load_error = f"PyTorch/Transformers runtime unavailable: {exc}"
            self._secondary_load_error = self._tigas_load_error
            return

        if self.tigas_dir and os.path.isdir(self.tigas_dir):
            try:
                self._tigas_processor = AutoImageProcessor.from_pretrained(self.tigas_dir)
                self._tigas_model = AutoModelForImageClassification.from_pretrained(self.tigas_dir)
                self._tigas_model.eval()
            except Exception as exc:
                self._tigas_load_error = f"Failed to load TIGAS ViT weights from {self.tigas_dir}: {exc}"
        else:
            self._tigas_load_error = (
                f"TIGAS ViT checkpoint folder not found at '{self.tigas_dir}'. Extract TruthLens_ViT_Backup.zip there."
            )

        if self.secondary_id:
            try:
                self._secondary_processor = AutoImageProcessor.from_pretrained(self.secondary_id)
                self._secondary_model = AutoModelForImageClassification.from_pretrained(self.secondary_id)
                self._secondary_model.eval()
            except Exception as exc:
                self._secondary_load_error = f"Failed to load secondary detector '{self.secondary_id}': {exc}"

    def status_info(self) -> Dict[str, Any]:
        self._ensure_loaded()
        return {
            "tigas_loaded": self._tigas_model is not None,
            "tigas_dir": self.tigas_dir,
            "tigas_error": self._tigas_load_error,
            "secondary_loaded": self._secondary_model is not None,
            "secondary_id": self.secondary_id or None,
            "secondary_error": self._secondary_load_error,
        }

    def _run_vit_binary(self, image: Image.Image, processor: Any, model: Any, model_name: str, eval_note: Optional[str], detector_id: str, display_name: str) -> Dict[str, Any]:
        import torch

        inputs = processor(images=image, return_tensors="pt")
        with torch.no_grad():
            outputs = model(**inputs)
            probs = torch.softmax(outputs.logits[0], dim=-1).cpu().tolist()

        # Map label 1 -> AI-generated unless id2label specifies otherwise
        id2label = getattr(model.config, "id2label", {}) or {}
        ai_idx = 1 if len(probs) > 1 else 0
        for idx_key, lbl in id2label.items():
            idx = int(idx_key)
            lower_lbl = str(lbl).lower()
            if any(tok in lower_lbl for tok in ("ai", "fake", "synthetic", "generated", "sd", "diffusion")):
                ai_idx = idx
                break

        ai_prob = float(probs[ai_idx])
        real_prob = float(1.0 - ai_prob) if len(probs) == 2 else float(probs[0])

        if ai_prob >= 0.65:
            label = "Potential Synthetic Media"
        elif ai_prob <= 0.35:
            label = "Likely Authentic"
        else:
            label = "Inconclusive"

        return {
            "detectorId": detector_id,
            "category": "ai_generated",
            "displayName": display_name,
            "modelName": model_name,
            "status": "configured",
            "label": label,
            "summary": (
                f"{display_name} scored P(AI-generated)={ai_prob:.3f}, P(Real)={real_prob:.3f} "
                f"(calibrated uncertain band 0.35–0.65 => {label})."
            ),
            "confidenceNote": f"AI-generated probability {(ai_prob * 100):.1f}% (experimental)",
            "evaluationMetricsNote": eval_note,
            "limitations": (
                "ViT 224x224 center/resize preprocessing is sensitive to heavy JPEG recompression, cropping, screenshots, and unseen generative models."
            ),
        }

    def predict(self, image_bytes: bytes) -> Dict[str, Any]:
        self._ensure_loaded()
        try:
            raw_img = Image.open(io.BytesIO(image_bytes))
            img = ImageOps.exif_transpose(raw_img).convert("RGB")
        except Exception as exc:
            return {
                "status": "unavailable",
                "label": "Invalid Image",
                "summary": f"PIL failed to decode image bytes cleanly: {exc}",
                "modelName": "TIGAS ViT Image Classifier",
            }

        detectors: List[Dict[str, Any]] = []

        if self._tigas_model is not None and self._tigas_processor is not None:
            tigas_res = self._run_vit_binary(
                img,
                self._tigas_processor,
                self._tigas_model,
                model_name="TIGAS ViT (google/vit-base-patch16-224-in21k, 565-img checkpoint)",
                eval_note=self.eval_note,
                detector_id="tigas_vit",
                display_name="TIGAS ViT AI-Image Classifier",
            )
            detectors.append(tigas_res)
        else:
            detectors.append({
                "detectorId": "tigas_vit",
                "category": "ai_generated",
                "displayName": "TIGAS ViT AI-Image Classifier",
                "modelName": "TIGAS_VIT_MODEL_DIR",
                "status": "not_configured",
                "label": "Model not configured",
                "summary": self._tigas_load_error or "TIGAS ViT model weights not loaded.",
                "evaluationMetricsNote": self.eval_note,
                "limitations": "Extract TruthLens_ViT_Backup.zip to TIGAS_VIT_MODEL_DIR and restart ml_service.",
            })

        if self.secondary_id:
            if self._secondary_model is not None and self._secondary_processor is not None:
                sec_res = self._run_vit_binary(
                    img,
                    self._secondary_processor,
                    self._secondary_model,
                    model_name=self.secondary_id,
                    eval_note="Secondary external pretrained AI-image checkpoint for comparison.",
                    detector_id="secondary_ai_image",
                    display_name="Secondary Pretrained AI-Image Detector",
                )
                detectors.append(sec_res)
            else:
                detectors.append({
                    "detectorId": "secondary_ai_image",
                    "category": "ai_generated",
                    "displayName": "Secondary Pretrained AI-Image Detector",
                    "modelName": self.secondary_id,
                    "status": "unavailable",
                    "label": "Model unavailable",
                    "summary": self._secondary_load_error or "Secondary detector failed to load.",
                    "limitations": "Verify SECONDARY_IMAGE_DETECTOR_ID is accessible.",
                })

        primary = detectors[0]
        return {
            "status": primary["status"],
            "label": primary["label"],
            "summary": primary["summary"],
            "modelName": primary["modelName"],
            "confidenceNote": primary.get("confidenceNote"),
            "evaluationMetricsNote": primary.get("evaluationMetricsNote"),
            "limitations": primary["limitations"],
            "detectors": detectors,
        }
