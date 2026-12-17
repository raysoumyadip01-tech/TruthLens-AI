import base64
import hmac
import os
from typing import Optional

from dotenv import load_dotenv
from fastapi import FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from .detectors.audio_antispoof import AudioAntiSpoofDetector
from .detectors.image_manipulation import ImageManipulationDetector
from .detectors.image_tigas_vit import TigasAndSecondaryImageDetector
from .detectors.text_classifier import TextClassifierDetector
from .detectors.video_deepfake import VideoDeepfakeDetector

load_dotenv()

app = FastAPI(
    title="TruthLens AI Python ML Inference Service",
    version="1.0.0",
    description="Dedicated PyTorch / Hugging Face inference microservice for AI-image (TIGAS ViT), manipulation localization, audio anti-spoofing, video deepfake, and text linguistic signals.",
)

allowed_origins = [
    origin.strip()
    for origin in os.getenv("ML_ALLOWED_ORIGINS", "").split(",")
    if origin.strip()
]
if allowed_origins:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=allowed_origins,
        allow_methods=["GET", "POST"],
        allow_headers=["Authorization", "Content-Type"],
    )

image_detector = TigasAndSecondaryImageDetector()
manipulation_detector = ImageManipulationDetector()
audio_detector = AudioAntiSpoofDetector()
video_detector = VideoDeepfakeDetector()
text_detector = TextClassifierDetector()


def verify_bearer_token(authorization: Optional[str]) -> None:
    expected = os.getenv("ML_SERVICE_TOKEN", "").strip()
    require_token = os.getenv("ML_REQUIRE_TOKEN", "false").lower() == "true"
    if not expected:
        if require_token:
            raise HTTPException(status_code=503, detail="ML service token is required but not configured.")
        return
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing Bearer authentication token.")
    provided = authorization[len("Bearer ") :].strip()
    if not hmac.compare_digest(provided, expected):
        raise HTTPException(status_code=403, detail="Invalid ML service token.")


class MediaInferenceRequest(BaseModel):
    modality: str = Field(..., max_length=32)
    fileName: str = Field(..., max_length=255)
    mimeType: str = Field(..., max_length=120)
    sha256: str = Field(..., max_length=128)
    dataBase64: str = Field(..., min_length=16, max_length=42_000_000)


class TextInferenceRequest(BaseModel):
    text: str = Field(..., min_length=4, max_length=16000)


def _decode_media(b64: str) -> bytes:
    try:
        raw = base64.b64decode(b64, validate=True)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid base64 media payload: {exc}")
    if len(raw) > 31 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Decoded media payload exceeds 30 MB limit.")
    return raw


@app.get("/health")
def health():
    return {
        "status": "ok",
        "tokenProtected": bool(os.getenv("ML_SERVICE_TOKEN", "").strip()),
        "models": {
            "image_tigas_vit": image_detector.status_info(),
            "image_manipulation": manipulation_detector.status_info(),
            "audio_antispoof": audio_detector.status_info(),
            "video_deepfake": video_detector.status_info(),
            "text_classifier": text_detector.status_info(),
        },
    }


@app.post("/predict/image")
def predict_image(
    req: MediaInferenceRequest,
    authorization: Optional[str] = Header(default=None),
):
    verify_bearer_token(authorization)
    raw = _decode_media(req.dataBase64)
    return image_detector.predict(raw)


@app.post("/predict/image-manipulation")
def predict_image_manipulation(
    req: MediaInferenceRequest,
    authorization: Optional[str] = Header(default=None),
):
    verify_bearer_token(authorization)
    raw = _decode_media(req.dataBase64)
    return manipulation_detector.predict(raw)


@app.post("/predict/audio")
def predict_audio(
    req: MediaInferenceRequest,
    authorization: Optional[str] = Header(default=None),
):
    verify_bearer_token(authorization)
    raw = _decode_media(req.dataBase64)
    return audio_detector.predict(raw)


@app.post("/predict/video")
def predict_video(
    req: MediaInferenceRequest,
    authorization: Optional[str] = Header(default=None),
):
    verify_bearer_token(authorization)
    raw = _decode_media(req.dataBase64)
    return video_detector.predict(raw)


@app.post("/predict/text")
def predict_text(
    req: TextInferenceRequest,
    authorization: Optional[str] = Header(default=None),
):
    verify_bearer_token(authorization)
    return text_detector.predict(req.text)
