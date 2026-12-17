# TruthLens AI Python ML Service — Setup, Training & Evaluation Guide

This directory contains the FastAPI + PyTorch/Transformers ML microservice connected to the Node.js/Express backend (`src/lib/ml-adapters.ts`).

---

## 1. Local & Production Setup (Step-by-Step)

### A. Install Python dependencies (recommended Python 3.11 + virtual environment)
```bash
cd ml_service
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
```

### B. Connect your trained TIGAS ViT backup (`TruthLens_ViT_Backup.zip`)
1. Unzip `TruthLens_ViT_Backup.zip` into `ml_service/models/tigas_vit/` so it contains `config.json`, `preprocessor_config.json`, and `model.safetensors` (or `pytorch_model.bin`).
2. Verify `TIGAS_VIT_MODEL_DIR=./models/tigas_vit` in `ml_service/.env`.
3. Optionally configure a secondary pretrained AI-image detector for side-by-side comparison (`SECONDARY_IMAGE_DETECTOR_ID`).

### C. Run offline leak-free validation & compression stress-test FIRST
Never report or rely on training-set accuracy alone. Place an **unseen held-out test split** (`real/` and `ai/` subdirectories) in `./datasets/tigas_unseen_test`:
```bash
python evaluate_models.py \
  --model-dir ./models/tigas_vit \
  --test-dir ./datasets/tigas_unseen_test \
  --train-dir ./datasets/tigas_train_565 \
  --out-json ./eval_tigas_vit.json
```
Copy your measured F1/ROC-AUC metrics into `TIGAS_EVAL_METRICS_NOTE` inside `ml_service/.env`.

### D. Configure Manipulation, Audio Anti-Spoofing, and Video Deepfake Detectors
1. **Image Manipulation & Localization (`MANIPULATION_MODEL_DIR`):**
   - Research datasets: **CASIA v2.0** (academic use), **Columbia Uncompressed Image Splicing** (research), **COVERAGE** (copy-move research). Always verify license terms before commercial deployment.
   - Train baseline patch classifier:
     ```bash
     python train_manipulation_baseline.py \
       --dataset-dir ./datasets/casia_v2 \
       --out-dir ./models/manipulation_baseline
     ```
   - Or point `MANIPULATION_MODEL_DIR` to a Hugging Face pixel-segmentation manipulation checkpoint.
2. **Audio Deepfake Anti-Spoofing (`AUDIO_SPOOF_MODEL_ID`):**
   - Point to a Wav2Vec2 / AASIST / RawNet2 checkpoint trained on ASVspoof 2019/2021 LA specs. Uploaded files are automatically resampled via FFmpeg to 16 kHz mono PCM before inference.
3. **Video Deepfake Detection (`VIDEO_DEEPFAKE_MODEL_ID`):**
   - Point to a FaceForensics++ / Celeb-DF / DFDC frame face-swap classifier. The service runs OpenCV face alignment + temporal aggregation and flags suspicious timestamps.

### E. Start FastAPI and Connect Express Backend
Start FastAPI on port `8000`:
```bash
uvicorn app.main:app --host 0.0.0.0 --port 8000
```
Set these environment variables on your Express server (`.env`):
```env
ALLOW_INTERNAL_ML_ENDPOINTS=true
ML_SERVICE_TOKEN=change-me-to-a-strong-random-secret
IMAGE_ML_ENDPOINT=http://127.0.0.1:8000/predict/image
IMAGE_MANIPULATION_ML_ENDPOINT=http://127.0.0.1:8000/predict/image-manipulation
AUDIO_ML_ENDPOINT=http://127.0.0.1:8000/predict/audio
VIDEO_ML_ENDPOINT=http://127.0.0.1:8000/predict/video
TEXT_ML_ENDPOINT=http://127.0.0.1:8000/predict/text
```
Verify connectivity at `GET http://localhost:3000/api/health`.

---

## 2. Optional Third-Party Commercial APIs (Sightengine & Hive AI)

| Provider | Endpoint | Capabilities & Limitations | Pricing / Rate Limits | Env Vars |
| :--- | :--- | :--- | :--- | :--- |
| **Sightengine** | `https://api.sightengine.com/1.0/check.json` (`models=genai,deepfake`) | AI-generated images + face deepfake score (`<= 12 MB`, JPEG/PNG/WebP/AVIF). Does **not** return pixel splicing masks. | Free: 2,000 ops/mo (500/day, 1 req/s). Starter: $29/mo. Pro: $99/mo. | `SIGHTENGINE_API_USER`, `SIGHTENGINE_API_SECRET` |
| **Hive AI** | `https://api.thehive.ai/api/v2/task/sync` (`Authorization: Token ...`) | AI-generated & face deepfake probabilities + face localization. Does **not** localize arbitrary Photoshop edits. | Sandbox: ~100 req/day. Pay-as-you-go: ~$6/1k requests. | `HIVE_API_KEY` |

External API adapters stay strictly disabled (`Provider not configured`) unless credentials are supplied in server environment variables.

---

## 3. Docker Container Build
```bash
docker build -t truthlens-ml-service .
docker run --rm -p 8000:8000 --env-file .env -v $(pwd)/models:/app/models truthlens-ml-service
```
