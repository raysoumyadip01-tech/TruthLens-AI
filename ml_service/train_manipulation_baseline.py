"""
Train a real baseline patch-level image manipulation classifier (ELA + spatial noise residuals)
on CASIA v2 / Columbia / Coverage authentic & tampered folders.

Expected folder layout inside --dataset-dir:
  dataset_dir/
    authentic/   (Label 0 unedited photos)
    tampered/    (Label 1 spliced / copy-move forged photos)

Usage:
  python train_manipulation_baseline.py \
    --dataset-dir ./datasets/casia_v2 \
    --out-dir ./models/manipulation_baseline
"""

import argparse
import io
import json
import os
import pickle
from pathlib import Path
from typing import List, Tuple

import numpy as np
from PIL import Image, ImageOps
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import accuracy_score, classification_report, roc_auc_score
from sklearn.model_selection import train_test_split


IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".tif", ".tiff", ".bmp", ".webp"}


def extract_ela_features(img: Image.Image) -> np.ndarray:
    patch = img.resize((128, 128))
    buf = io.BytesIO()
    patch.save(buf, format="JPEG", quality=90)
    buf.seek(0)
    recomp = Image.open(buf).convert("RGB")
    diff = np.abs(np.asarray(patch, dtype=np.float32) - np.asarray(recomp, dtype=np.float32))
    dx = np.abs(np.diff(np.asarray(patch, dtype=np.float32), axis=1))
    dy = np.abs(np.diff(np.asarray(patch, dtype=np.float32), axis=0))
    return np.array(
        [
            float(diff.mean()),
            float(diff.std()),
            float(np.percentile(diff, 95)),
            float(dx.mean()),
            float(dx.std()),
            float(dy.mean()),
            float(dy.std()),
        ],
        dtype=np.float32,
    )


def load_dataset(root: Path, max_per_class: int) -> Tuple[np.ndarray, np.ndarray]:
    feats: List[np.ndarray] = []
    labels: List[int] = []
    for folder, lbl in [("authentic", 0), ("tampered", 1)]:
        sub = root / folder
        if not sub.is_dir():
            raise SystemExit(f"Missing required directory: {sub}")
        files = [p for p in sorted(sub.rglob("*")) if p.suffix.lower() in IMAGE_EXTS]
        for p in files[:max_per_class]:
            try:
                img = ImageOps.exif_transpose(Image.open(p)).convert("RGB")
                feats.append(extract_ela_features(img))
                labels.append(lbl)
            except Exception:
                continue
    return np.vstack(feats), np.array(labels, dtype=np.int64)


def main() -> None:
    parser = argparse.ArgumentParser(description="Train TruthLens baseline manipulation patch classifier")
    parser.add_argument("--dataset-dir", required=True, help="Folder containing authentic/ and tampered/")
    parser.add_argument("--out-dir", default="./models/manipulation_baseline")
    parser.add_argument("--max-per-class", type=int, default=1500)
    args = parser.parse_args()

    X, y = load_dataset(Path(args.dataset_dir), args.max_per_class)
    X_train, X_test, y_train, y_test = train_test_split(
        X, y, test_size=0.2, random_state=42, stratify=y
    )

    clf = RandomForestClassifier(n_estimators=200, max_depth=12, random_state=42, n_jobs=-1)
    clf.fit(X_train, y_train)

    y_prob = clf.predict_proba(X_test)[:, 1]
    y_pred = (y_prob >= 0.5).astype(int)

    acc = float(accuracy_score(y_test, y_pred))
    auc = float(roc_auc_score(y_test, y_prob))
    metrics = {
        "trainSamples": int(len(X_train)),
        "testSamples": int(len(X_test)),
        "accuracy": round(acc, 4),
        "rocAuc": round(auc, 4),
        "report": classification_report(y_test, y_pred, target_names=["Authentic", "Tampered"], output_dict=True),
    }

    os.makedirs(args.out_dir, exist_ok=True)
    with open(os.path.join(args.out_dir, "manipulation_patch_clf.pkl"), "wb") as fh:
        pickle.dump(clf, fh)
    with open(os.path.join(args.out_dir, "eval_metrics.json"), "w", encoding="utf-8") as fh:
        json.dump(metrics, fh, indent=2)

    print(json.dumps(metrics, indent=2))


if __name__ == "__main__":
    main()
