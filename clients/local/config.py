"""Portable build deliberately has no dotenv loader, upstream key or cloud model."""
import os
from pathlib import Path
from types import SimpleNamespace

base=Path(os.environ["STUDY_ROOT"])
data=Path(os.environ["STUDY_DEVICE_DATA"])
SITE=os.getenv("STUDY_ORIGIN","http://127.0.0.1:8008").rstrip("/")
settings=SimpleNamespace(
    base_dir=base,course_dir=Path(os.getenv("STUDY_COURSE_DIR",base/"course")).resolve(),
    data_dir=data,db_path=data/"inactive.db",
    media_dir=data/'media',audio_cache_dir=data/'audio_cache',
    models_dir=data/'models',ngsl_csv_path=base/'unused.csv',
    llm_base_url='http://127.0.0.1:0/v1',llm_api_key='',llm_model='Remote tutor',
    whisper_model=str(base/'data/models/whisper'),whisper_device='cpu',whisper_compute_type='int8',
    tts_engine='kokoro',kokoro_model_path=base/'data/models/kokoro-v1.0.onnx',
    kokoro_voices_path=base/'data/models/voices-v1.0.bin',kokoro_voice='af_heart',edge_tts_voice='',
    hf_home=os.environ["HF_HOME"],cors_origins=['http://127.0.0.1:18135'])
