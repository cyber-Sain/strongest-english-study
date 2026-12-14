"""Application configuration loaded from project root .env."""

import os
from dataclasses import dataclass
from pathlib import Path
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env", override=False)
SITE = os.getenv("STUDY_ORIGIN", "http://127.0.0.1:8008").rstrip("/")
if not SITE.startswith("https://") and not SITE.startswith(("http://127.0.0.1:", "http://localhost:")):
    raise ValueError("Use a loopback HTTP origin or an HTTPS public origin.")


def _resolve_path(raw_path: str, default_rel: str) -> Path:
    value = raw_path.strip() if raw_path else default_rel
    p = Path(value)
    return p if p.is_absolute() else (BASE_DIR / p).resolve()


@dataclass(frozen=True)
class Settings:
    base_dir: Path
    course_dir: Path
    data_dir: Path
    db_path: Path
    media_dir: Path
    audio_cache_dir: Path
    models_dir: Path
    ngsl_csv_path: Path

    llm_base_url: str
    llm_api_key: str
    llm_model: str

    whisper_model: str
    whisper_device: str
    whisper_compute_type: str

    tts_engine: str
    kokoro_model_path: Path
    kokoro_voices_path: Path
    kokoro_voice: str
    edge_tts_voice: str

    hf_home: str
    cors_origins: list[str]


def load_settings() -> Settings:
    data_dir = _resolve_path(os.getenv("STUDY_DATA_DIR", ""), "data")
    hf_home = os.getenv("HF_HOME", "").strip()
    model = _resolve_path(os.getenv("KOKORO_MODEL_PATH", ""), "data/models/kokoro-v1.0.onnx")
    voices = _resolve_path(os.getenv("KOKORO_VOICES_PATH", ""), "data/models/voices-v1.0.bin")
    if hf_home:
        os.environ.setdefault("HF_HOME", hf_home)

    cors_raw = os.getenv("CORS_ORIGINS", SITE)
    cors_origins = [o.strip() for o in cors_raw.split(",") if o.strip()]

    return Settings(
        base_dir=BASE_DIR,
        course_dir=_resolve_path(os.getenv("STUDY_COURSE_DIR", ""), "course"),
        data_dir=data_dir,
        db_path=data_dir / "learning.db",
        media_dir=data_dir / "media",
        audio_cache_dir=data_dir / "audio_cache",
        models_dir=data_dir / "models",
        ngsl_csv_path=data_dir / "ngsl_sample.csv",
        llm_base_url=os.getenv("LLM_BASE_URL", "http://127.0.0.1:11434/v1").strip(),
        llm_api_key=os.getenv("LLM_API_KEY", "ollama").strip(),
        llm_model=os.getenv("LLM_MODEL", "qwen2.5:7b").strip(),
        whisper_model=os.getenv("WHISPER_MODEL", "base.en").strip(),
        whisper_device=os.getenv("WHISPER_DEVICE", "auto").strip().lower(),
        whisper_compute_type=os.getenv("WHISPER_COMPUTE_TYPE", "float16").strip(),
        tts_engine=os.getenv("TTS_ENGINE", "kokoro").strip().lower(),
        kokoro_model_path=model,
        kokoro_voices_path=voices,
        kokoro_voice=os.getenv("KOKORO_VOICE", "af_heart").strip(),
        edge_tts_voice=os.getenv("EDGE_TTS_VOICE", "en-US-AriaNeural").strip(),
        hf_home=hf_home,
        cors_origins=cors_origins,
    )


settings = load_settings()
