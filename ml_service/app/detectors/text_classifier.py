import os
from typing import Any, Dict, Optional


class TextClassifierDetector:
    """Optional Hugging Face 512-token text linguistic classifier."""

    def __init__(self) -> None:
        self.model_id = os.getenv("TEXT_CLASSIFIER_MODEL_ID", "").strip()
        self._tokenizer: Any = None
        self._model: Any = None
        self._load_error: Optional[str] = None
        self._loaded = False

    def _ensure_loaded(self) -> None:
        if self._loaded:
            return
        self._loaded = True
        if not self.model_id:
            self._load_error = (
                "Text linguistic classifier not configured (TEXT_CLASSIFIER_MODEL_ID unset). "
                "TruthLens relies on Search-grounded Wikipedia/Crossref evidence retrieval + NLI."
            )
            return

        try:
            from transformers import AutoModelForSequenceClassification, AutoTokenizer

            self._tokenizer = AutoTokenizer.from_pretrained(self.model_id)
            self._model = AutoModelForSequenceClassification.from_pretrained(self.model_id)
            self._model.eval()
        except Exception as exc:
            self._load_error = f"Failed to load text classifier '{self.model_id}': {exc}"

    def status_info(self) -> Dict[str, Any]:
        self._ensure_loaded()
        return {
            "loaded": self._model is not None,
            "model_id": self.model_id or None,
            "error": self._load_error,
        }

    def predict(self, text: str) -> Dict[str, Any]:
        self._ensure_loaded()
        if self._model is None or self._tokenizer is None:
            return {
                "status": "not_configured",
                "label": "Model not configured",
                "summary": self._load_error or "Text linguistic classifier not configured.",
                "modelName": "TEXT_CLASSIFIER_MODEL_ID",
                "limitations": "Linguistic classifiers cannot verify factual truth without external evidence retrieval.",
            }

        import torch

        inputs = self._tokenizer(
            text.strip(),
            truncation=True,
            max_length=512,
            return_tensors="pt",
        )
        with torch.no_grad():
            outputs = self._model(**inputs)
            probs = torch.softmax(outputs.logits[0], dim=-1).cpu().tolist()

        id2label = getattr(self._model.config, "id2label", {}) or {}
        top_idx = int(max(range(len(probs)), key=lambda i: probs[i]))
        raw_lbl = str(id2label.get(top_idx, f"Class {top_idx}"))
        top_prob = float(probs[top_idx])

        return {
            "status": "configured",
            "label": raw_lbl,
            "summary": f"512-token Transformer linguistic signal classified framing as '{raw_lbl}' ({(top_prob * 100):.1f}%). Does not establish factual truth by itself.",
            "modelName": self.model_id,
            "confidenceNote": f"Framing score {(top_prob * 100):.1f}%",
            "limitations": "Domain shift across news outlets, languages, and breaking news topics.",
        }
