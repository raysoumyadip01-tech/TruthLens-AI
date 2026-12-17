"""
Offline leak-free evaluation & JPEG stress-test script for TruthLens AI models.

Usage example (TIGAS ViT on an unseen held-out folder):
  python evaluate_models.py \
    --model-dir ./models/tigas_vit \
    --test-dir ./datasets/tigas_unseen_test \
    --train-dir ./datasets/tigas_train_565 \
    --out-json ./eval_tigas_vit.json

Expected folder layout inside --test-dir (and optional --train-dir):
  test_dir/
    real/   (Label 0 authentic photographs)
    ai/     (Label 1 AI-generated images)
"""

import argparse
import hashlib
import io
import json
import os
import time
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import imagehash
import numpy as np
from PIL import Image, ImageOps
from sklearn.metrics import (
    accuracy_score,
    confusion_matrix,
    precision_recall_fscore_support,
    roc_auc_score,
)
import torch
from transformers import AutoImageProcessor, AutoModelForImageClassification


IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".bmp"}


def collect_labeled_images(root: Path) -> List[Tuple[Path, int]]:
    items: List[Tuple[Path, int]] = []
    for sub, label in [("real", 0), ("ai", 1)]:
        sub_dir = root / sub
        if not sub_dir.is_dir():
            continue
        for p in sorted(sub_dir.rglob("*")):
            if p.suffix.lower() in IMAGE_EXTS and p.is_file():
                items.append((p, label))
    return items


def compute_hashes(path: Path) -> Tuple[str, str]:
    raw = path.read_bytes()
    sha = hashlib.sha256(raw).hexdigest()
    img = ImageOps.exif_transpose(Image.open(io.BytesIO(raw))).convert("RGB")
    phash = str(imagehash.phash(img))
    return sha, phash


def filter_leakage(
    test_items: List[Tuple[Path, int]], train_dir: Optional[Path]
) -> Tuple[List[Tuple[Path, int]], Dict[str, int]]:
    if not train_dir or not train_dir.is_dir():
        return test_items, {"exact_sha_dropped": 0, "perceptual_hash_dropped": 0}

    train_items = collect_labeled_images(train_dir)
    train_shas = set()
    train_phashes = set()
    for p, _ in train_items:
        try:
            sha, ph = compute_hashes(p)
            train_shas.add(sha)
            train_phashes.add(ph)
        except Exception:
            continue

    clean: List[Tuple[Path, int]] = []
    sha_dropped = 0
    ph_dropped = 0
    for p, lbl in test_items:
        try:
            sha, ph = compute_hashes(p)
        except Exception:
            continue
        if sha in train_shas:
            sha_dropped += 1
            continue
        if ph in train_phashes:
            ph_dropped += 1
            continue
        clean.append((p, lbl))

    return clean, {"exact_sha_dropped": sha_dropped, "perceptual_hash_dropped": ph_dropped}


def evaluate_split(
    items: List[Tuple[Path, int]],
    processor: AutoImageProcessor,
    model: AutoModelForImageClassification,
    jpeg_quality: Optional[int] = None,
) -> Dict[str, object]:
    y_true: List[int] = []
    y_prob: List[float] = []
    y_pred: List[int] = []
    latencies_ms: List[float] = []

    id2label = getattr(model.config, "id2label", {}) or {}
    ai_idx = 1
    for k, v in id2label.items():
        if any(tok in str(v).lower() for tok in ("ai", "fake", "synth", "generated")):
            ai_idx = int(k)
            break

    for p, lbl in items:
        img = ImageOps.exif_transpose(Image.open(p)).convert("RGB")
        if jpeg_quality is not None:
            buf = io.BytesIO()
            img.save(buf, format="JPEG", quality=jpeg_quality)
            buf.seek(0)
            img = Image.open(buf).convert("RGB")

        t0 = time.perf_counter()
        inputs = processor(images=img, return_tensors="pt")
        with torch.no_grad():
            outputs = model(**inputs)
            probs = torch.softmax(outputs.logits[0], dim=-1).cpu().tolist()
        dt = (time.perf_counter() - t0) * 1000.0
        latencies_ms.append(dt)

        p_ai = float(probs[ai_idx])
        y_true.append(lbl)
        y_prob.append(p_ai)
        y_pred.append(1 if p_ai >= 0.5 else 0)

    acc = float(accuracy_score(y_true, y_pred))
    prec, rec, f1, _ = precision_recall_fscore_support(y_true, y_pred, average="binary", zero_division=0)
    auc = float(roc_auc_score(y_true, y_prob)) if len(set(y_true)) > 1 else None
    cm = confusion_matrix(y_true, y_pred, labels=[0, 1]).tolist()

    return {
        "samples": len(y_true),
        "jpegQuality": jpeg_quality,
        "accuracy": round(acc, 4),
        "precision": round(float(prec), 4),
        "recall": round(float(rec), 4),
        "f1": round(float(f1), 4),
        "rocAuc": round(auc, 4) if auc is not None else None,
        "confusionMatrix": {"labels": ["Real(0)", "AI(1)"], "matrix": cm},
        "latencyMs": {
            "mean": round(float(np.mean(latencies_ms)), 2),
            "p95": round(float(np.percentile(latencies_ms, 95)), 2),
        },
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Leak-free evaluation harness for TIGAS ViT")
    parser.add_argument("--model-dir", required=True, help="Path to extracted TruthLens_ViT_Backup directory")
    parser.add_argument("--test-dir", required=True, help="Unseen held-out test folder with real/ and ai/ subdirs")
    parser.add_argument("--train-dir", default="", help="Optional training folder to check SHA-256 & pHash leakage")
    parser.add_argument("--out-json", default="eval_tigas_vit.json", help="Output metrics JSON file")
    args = parser.parse_args()

    raw_items = collect_labeled_images(Path(args.test_dir))
    if not raw_items:
        raise SystemExit(f"No test images found inside {args.test_dir}/real and {args.test_dir}/ai")

    clean_items, leak_report = filter_leakage(raw_items, Path(args.train_dir) if args.train_dir else None)
    if not clean_items:
        raise SystemExit("All test samples overlapped with train-dir hashes; cannot evaluate honestly.")

    processor = AutoImageProcessor.from_pretrained(args.model_dir)
    model = AutoModelForImageClassification.from_pretrained(args.model_dir)
    model.eval()

    uncompressed = evaluate_split(clean_items, processor, model, jpeg_quality=None)
    stress_95 = evaluate_split(clean_items, processor, model, jpeg_quality=95)
    stress_75 = evaluate_split(clean_items, processor, model, jpeg_quality=75)
    stress_50 = evaluate_split(clean_items, processor, model, jpeg_quality=50)

    report = {
        "modelDir": os.path.abspath(args.model_dir),
        "leakageCheck": leak_report,
        "uncompressedTest": uncompressed,
        "compressionRobustness": {
            "jpeg95": stress_95,
            "jpeg75": stress_75,
            "jpeg50": stress_50,
        },
    }

    with open(args.out_json, "w", encoding="utf-8") as fh:
        json.dump(report, fh, indent=2)

    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
