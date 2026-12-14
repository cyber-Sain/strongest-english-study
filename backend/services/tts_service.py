"""TTS service using Kokoro-ONNX locally with seamless Edge-TTS fallback and disk caching."""

import asyncio
import hashlib
import threading
import uuid
from pathlib import Path
from typing import Optional

from config import settings
import learner_scope

_kokoro_lock = threading.Lock()
_kokoro_instance = None
_active_engine: Optional[str] = None


_pending: dict[tuple[asyncio.AbstractEventLoop, Path], asyncio.Task] = {}


async def _once(path: Path, make):
    # An audio element can request multiple byte ranges before synthesis finishes.
    # The absolute path includes the account. Keep work alive across a cancelled seek.
    key = (asyncio.get_running_loop(), path)
    task = _pending.get(key)
    if task is None:
        if path.is_file():
            return
        task = asyncio.create_task(make())
        _pending[key] = task

        def finished(done):
            _pending.pop(key, None)
            if not done.cancelled():
                done.exception()

        task.add_done_callback(finished)
    await asyncio.shield(task)


def warm_up():
    if settings.tts_engine in ("auto", "kokoro") and _kokoro_files_ready():
        voice = settings.kokoro_voice
        _get_kokoro().create(text="Ready.", voice=voice, speed=1.0,
                             lang="en-gb" if voice.startswith("b") else "en-us")


def _kokoro_files_ready() -> bool:
    return settings.kokoro_model_path.exists() and settings.kokoro_voices_path.exists()


def _get_kokoro():
    global _kokoro_instance
    with _kokoro_lock:
        if _kokoro_instance is not None:
            return _kokoro_instance
        from kokoro_onnx import Kokoro

        import onnxruntime as ort
        options = ort.SessionOptions()
        options.intra_op_num_threads = 3
        session = ort.InferenceSession(str(settings.kokoro_model_path),options,providers=["CPUExecutionProvider"])
        _kokoro_instance = Kokoro.from_session(session,str(settings.kokoro_voices_path))
        return _kokoro_instance


def _synthesize_kokoro_sync(text: str, voice: str, speed: float, out_path: Path) -> None:
    import soundfile as sf

    kokoro = _get_kokoro()
    samples, sample_rate = kokoro.create(text=text, voice=voice, speed=speed, lang="en-gb" if voice.startswith("b") else "en-us")
    tmp_path = out_path.with_suffix(f".{uuid.uuid4().hex}.tmp.wav")
    try:
        sf.write(str(tmp_path), samples, sample_rate)
        if not out_path.exists():
            tmp_path.replace(out_path)
    finally:
        tmp_path.unlink(missing_ok=True)


async def _synthesize_edge_tts(text: str, voice: str, speed: float, out_path: Path) -> None:
    import edge_tts

    pct = round((speed - 1.0) * 100)
    rate_str = f"{pct:+d}%" if pct != 0 else "+0%"
    communicate = edge_tts.Communicate(text=text, voice=voice, rate=rate_str)
    tmp_path = out_path.with_suffix(f".{uuid.uuid4().hex}.tmp.mp3")
    try:
        await communicate.save(str(tmp_path))
        if not out_path.exists():
            tmp_path.replace(out_path)
    finally:
        tmp_path.unlink(missing_ok=True)


async def synthesize_speech(
    text: str,
    voice: Optional[str] = None,
    speed: float = 1.0,
    *, local_only: bool = False,
) -> tuple[Path, str]:
    """Synthesize English speech to a cached file and return (path, media_type)."""
    global _active_engine
    clean_text = " ".join((text or "").split()).strip()
    if not clean_text:
        raise ValueError("TTS text cannot be empty")

    speed = max(0.6, min(1.5, float(speed)))
    learner_scope.audio_dir(settings).mkdir(parents=True, exist_ok=True)

    use_kokoro = settings.tts_engine in ("auto", "kokoro") and _kokoro_files_ready()

    if use_kokoro:
        requested = (voice or settings.kokoro_voice).strip()
        chosen_voice = {"en-GB-SoniaNeural": "bf_emma", "en-US-AriaNeural": "af_heart"}.get(requested, requested)
        cache_key = hashlib.sha256(f"kokoro|{chosen_voice}|{speed:.2f}|{clean_text}".encode("utf-8")).hexdigest()
        wav_path = learner_scope.audio_dir(settings) / f"{cache_key}.wav"
        if wav_path.exists():
            _active_engine = "kokoro-onnx"
            return wav_path, "audio/wav"
        try:
            await _once(wav_path, lambda: asyncio.to_thread(
                _synthesize_kokoro_sync, clean_text, chosen_voice, speed, wav_path))
            _active_engine = "kokoro-onnx"
            return wav_path, "audio/wav"
        except Exception as exc:
            if local_only or settings.tts_engine != "auto":
                raise
            print(f"[TTS] Kokoro synthesis failed ({exc}); falling back to edge-tts.")

    if local_only or settings.tts_engine not in ("edge","auto"):
        raise RuntimeError("缺少本地语音模型，请配置 Kokoro 或启用网络语音。")
    chosen_edge_voice = (
        voice if (voice and "Neural" in voice) else settings.edge_tts_voice
    ).strip()
    cache_key = hashlib.sha256(f"edge|{chosen_edge_voice}|{speed:.2f}|{clean_text}".encode("utf-8")).hexdigest()
    mp3_path = learner_scope.audio_dir(settings) / f"{cache_key}.mp3"
    if mp3_path.exists():
        _active_engine = "edge-tts"
        return mp3_path, "audio/mpeg"

    await _once(mp3_path, lambda: _synthesize_edge_tts(clean_text, chosen_edge_voice, speed, mp3_path))
    _active_engine = "edge-tts"
    return mp3_path, "audio/mpeg"


def get_status() -> dict:
    kokoro_ready = _kokoro_files_ready()
    return {
        "configured_engine": settings.tts_engine,
        "kokoro_ready": kokoro_ready,
        "active_engine": _active_engine or (
            "kokoro-onnx" if kokoro_ready and settings.tts_engine in ("auto","kokoro")
            else "edge-tts" if settings.tts_engine in ("auto","edge") else "未配置本地语音"
        ),
    }
