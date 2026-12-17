import base64
import io
import json
import os
from typing import Any, Dict, List, Optional

import numpy as np
from PIL import Image, ImageOps

Image.MAX_IMAGE_PIXELS = 45_000_000


class ImageManipulationDetector:
    """
    Dedicated image splicing / copy-move / compositing manipulation detector + localization heatmap.
    Supports either:
      1) A Hugging Face / PyTorch patch-or-pixel segmentation checkpoint inside MANIPULATION_MODEL_DIR
      2) A scikit-learn ELA + noise-residual classifier trained via train_manipulation_baseline.py
         (returns real patch-level suspicion regions and heatmap overlay only when weights exist).
    Never fabricates fake Gaussian heatmaps if MANIPULATION_MODEL_DIR is unconfigured.
    """

    def __init__(self) -> None:
        self.model_dir = os.getenv("MANIPULATION_MODEL_DIR", "").strip()
        self.eval_note = os.getenv("MANIPULATION_EVAL_METRICS_NOTE", "").strip() or (
            "Evaluate on CASIA v2 / Columbia / Coverage held-out test set via evaluate_models.py before reporting F1/ROC-AUC."
        )
        self._model_type: Optional[str] = None
        self._model_obj: Any = None
        self._processor: Any = None
        self._load_error: Optional[str] = None
        self._loaded = False

    def _ensure_loaded(self) -> None:
        if self._loaded:
            return
        self._loaded = True
        if not self.model_dir or not os.path.isdir(self.model_dir):
            self._load_error = (
                "Manipulation localization model not configured (MANIPULATION_MODEL_DIR unset or missing). "
                "Train a baseline on CASIA v2 / Columbia / Coverage using train_manipulation_baseline.py or load pretrained localization weights."
            )
            return

        resolved_dir = os.path.realpath(self.model_dir)
        sklearn_path = os.path.realpath(os.path.join(resolved_dir, "manipulation_patch_clf.pkl"))
        if sklearn_path.startswith(resolved_dir + os.sep) and os.path.isfile(sklearn_path):
            try:
                import pickle

                with open(sklearn_path, "rb") as fh:
                    self._model_obj = pickle.load(fh)
                self._model_type = "sklearn_patch"
                return
            except Exception as exc:
                self._load_error = f"Failed to load manipulation patch classifier: {exc}"
                return

        try:
            from transformers import AutoImageProcessor, AutoModelForSemanticSegmentation

            self._processor = AutoImageProcessor.from_pretrained(self.model_dir)
            self._model_obj = AutoModelForSemanticSegmentation.from_pretrained(self.model_dir)
            self._model_obj.eval()
            self._model_type = "hf_segmentation"
        except Exception as exc:
            self._load_error = f"Failed to load manipulation localization model at {self.model_dir}: {exc}"

    def status_info(self) -> Dict[str, Any]:
        self._ensure_loaded()
        return {
            "loaded": self._model_obj is not None,
            "model_type": self._model_type,
            "model_dir": self.model_dir or None,
            "error": self._load_error,
        }

    @staticmethod
    def _ela_features(patch: Image.Image) -> np.ndarray:
        buf = io.BytesIO()
        patch.save(buf, format="JPEG", quality=90)
        buf.seek(0)
        recompressed = Image.open(buf).convert("RGB")
        diff = np.abs(np.asarray(patch, dtype=np.float32) - np.asarray(recompressed, dtype=np.float32))
        lap_dx = np.abs(np.diff(np.asarray(patch, dtype=np.float32), axis=1))
        lap_dy = np.abs(np.diff(np.asarray(patch, dtype=np.float32), axis=0))
        return np.array([
            float(diff.mean()),
            float(diff.std()),
            float(np.percentile(diff, 95)),
            float(lap_dx.mean()),
            float(lap_dx.std()),
            float(lap_dy.mean()),
            float(lap_dy.std()),
        ], dtype=np.float32)

    def _render_heatmap_overlay(self, img: Image.Image, prob_grid: np.ndarray) -> str:
        # Upsample normalized 0..1 manipulation probability grid to image preview size cleanly
        base_img = img.copy()
        base_img.thumbnail((640, 640))
        w, h = base_img.size
        safe_grid = np.nan_to_num(prob_grid, nan=0.0, posinf=1.0, neginf=0.0)
        heat_img = Image.fromarray(np.clip(safe_grid * 255.0, 0, 255).astype(np.uint8), mode="L").resize(
            (w, h), resample=Image.Resampling.BILINEAR
        )
        heat_arr = np.asarray(heat_img, dtype=np.float32) / 255.0
        rgb_arr = np.asarray(base_img, dtype=np.float32).copy()

        # Red-amber overlay strictly proportional to real model probability mask
        alpha = np.clip((heat_arr - 0.35) * 0.85, 0.0, 0.6)
        rgb_arr[..., 0] = rgb_arr[..., 0] * (1.0 - alpha) + 235.0 * alpha
        rgb_arr[..., 1] = rgb_arr[..., 1] * (1.0 - alpha) + 64.0 * alpha
        rgb_arr[..., 2] = rgb_arr[..., 2] * (1.0 - alpha) + 52.0 * alpha

        out_img = Image.fromarray(np.clip(rgb_arr, 0, 255).astype(np.uint8), mode="RGB")
        out_buf = io.BytesIO()
        out_img.save(out_buf, format="PNG")
        return "data:image/png;base64," + base64.b64encode(out_buf.getvalue()).decode("ascii")

    def predict(self, image_bytes: bytes) -> Dict[str, Any]:
        self._ensure_loaded()
        if self._model_obj is None:
            return {
                "status": "not_configured",
                "label": "Manipulation model not connected",
                "summary": self._load_error or "No image manipulation/localization model is configured.",
                "modelName": "MANIPULATION_MODEL_DIR",
                "heatmapDataUrl": None,
                "evaluationMetricsNote": self.eval_note,
                "limitations": "Never guesses tampering heatmaps without trained pixel/patch manipulation weights.",
            }

        try:
            img = ImageOps.exif_transpose(Image.open(io.BytesIO(image_bytes))).convert("RGB")
        except Exception as exc:
            return {
                "status": "unavailable",
                "label": "Invalid Image",
                "summary": f"Failed to decode image for manipulation inspection: {exc}",
                "modelName": "Image Manipulation Detector",
                "heatmapDataUrl": None,
            }

        suspicious_regions: List[Dict[str, Any]] = []

        if self._model_type == "sklearn_patch":
            w, h = img.size
            cols, rows = 4, 4
            pw, ph = max(32, w // cols), max(32, h // rows)
            grid = np.zeros((rows, cols), dtype=np.float32)
            for r in range(rows):
                for c in range(cols):
                    box = (c * pw, r * ph, min(w, (c + 1) * pw), min(h, (r + 1) * ph))
                    patch = img.crop(box).resize((64, 64))
                    feats = self._ela_features(patch).reshape(1, -1)
                    prob = float(self._model_obj.predict_proba(feats)[0][1])
                    grid[r, c] = prob
                    if prob >= 0.65:
                        suspicious_regions.append({
                            "x": round(c / cols, 3),
                            "y": round(r / rows, 3),
                            "width": round(1.0 / cols, 3),
                            "height": round(1.0 / rows, 3),
                            "label": "Elevated ELA/noise anomaly",
                            "score": round(prob, 3),
                        })

            peak_prob = float(grid.max())
            heatmap_url = self._render_heatmap_overlay(img, grid) if peak_prob >= 0.45 else None
            label = (
                "Potential Manipulation"
                if peak_prob >= 0.65
                else "Likely Authentic"
                if peak_prob <= 0.35
                else "Inconclusive"
            )
            return {
                "status": "configured",
                "label": label,
                "summary": (
                    f"Patch manipulation scan peak tampering probability={(peak_prob * 100):.1f}% "
                    f"across 16 image regions ({len(suspicious_regions)} elevated region(s))."
                ),
                "modelName": "TruthLens Patch ELA/Noise Manipulation Detector",
                "confidenceNote": f"Peak patch anomaly {(peak_prob * 100):.1f}%",
                "evaluationMetricsNote": self.eval_note,
                "heatmapDataUrl": heatmap_url,
                "suspiciousRegions": suspicious_regions,
                "limitations": "Patch-level ELA/noise residuals degrade under heavy social-media JPEG recompression or screenshots.",
            }

        # Hugging Face semantic segmentation localization mask
        import torch

        inputs = self._processor(images=img, return_tensors="pt")
        with torch.no_grad():
            outputs = self._model_obj(**inputs)
            logits = outputs.logits[0]  # [num_classes, H, W]
            probs = torch.softmax(logits, dim=0)
            tamper_mask = probs[1] if probs.shape[0] > 1 else torch.sigmoid(logits[0])
            mask_np = tamper_mask.cpu().numpy()

        peak_prob = float(mask_np.max())
        mean_top = float(np.percentile(mask_np, 97))
        heatmap_url = self._render_heatmap_overlay(img, mask_np) if mean_top >= 0.45 else None
        label = (
            "Potential Manipulation"
            if mean_top >= 0.65
            else "Likely Authentic"
            if mean_top <= 0.35
            else "Inconclusive"
        )
        return {
            "status": "configured",
            "label": label,
            "summary": f"Pixel manipulation mask 97th-percentile probability={(mean_top * 100):.1f}% (peak={(peak_prob * 100):.1f}%).",
            "modelName": os.path.basename(self.model_dir) or "Manipulation Segmentation Model",
            "confidenceNote": f"Mask 97p {(mean_top * 100):.1f}%",
            "evaluationMetricsNote": self.eval_note,
            "heatmapDataUrl": heatmap_url,
            "suspiciousRegions": suspicious_regions,
            "limitations": "Pixel segmentation sensitivity drops on heavy compression and low-resolution crops.",
        }
