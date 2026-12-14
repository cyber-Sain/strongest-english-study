"""Faster-Whisper ASR service with automatic CUDA -> CPU fallback."""

import atexit
import os
import sys
import threading
from pathlib import Path
from typing import BinaryIO, Optional

from config import settings

_model_lock = threading.Lock()
_whisper_model = None
_active_device: Optional[str] = None
_active_compute_type: Optional[str] = None
_cuda_dlls_registered = False
_dll_handles = []
AudioInput = str | Path | BinaryIO


def _register_windows_cuda_dlls() -> None:
    """Register nvidia cublas/cudnn DLL folders inside the venv on Windows if present."""
    global _cuda_dlls_registered
    if _cuda_dlls_registered or sys.platform != "win32":
        return
    _cuda_dlls_registered = True

    roots = [Path(sys.prefix) / "Lib" / "site-packages"]
    for root in roots:
        for rel in ("nvidia/cublas/bin", "nvidia/cudnn/bin"):
            folder = root / rel
            if folder.is_dir():
                try:
                    _dll_handles.append(os.add_dll_directory(str(folder)))
                    # CTranslate2 loads cuBLAS lazily via the Win32 DLL loader.
                    # Keep the path private to this server process.
                    os.environ["PATH"] = str(folder) + os.pathsep + os.environ.get("PATH", "")
                except OSError:
                    pass


def _model_files():
    return settings.whisper_model


def _load_model(force_cpu: bool = False):
    """Lazily load WhisperModel, falling back from CUDA to CPU if unavailable."""
    global _whisper_model, _active_device, _active_compute_type

    with _model_lock:
        if _whisper_model is not None and (not force_cpu or _active_device == "cpu"):
            return _whisper_model

        _register_windows_cuda_dlls()
        from faster_whisper import WhisperModel

        model_files = _model_files()
        preferred = "cpu" if force_cpu else settings.whisper_device
        if preferred in ("auto", "cuda"):
            try:
                model = WhisperModel(
                    model_files,
                    device="cuda",
                    compute_type=settings.whisper_compute_type,
                )
                _whisper_model = model
                _active_device = "cuda"
                _active_compute_type = settings.whisper_compute_type
                return _whisper_model
            except Exception as exc:
                print(f"[ASR] CUDA initialization failed ({exc}); falling back to CPU int8.")

        model = WhisperModel(
            model_files,
            device="cpu",
            compute_type="int8",
        )
        _whisper_model = model
        _active_device = "cpu"
        _active_compute_type = "int8"
        return _whisper_model


def _load_audio_input(source: AudioInput, limit_seconds: int = 3600):
    """Decode the uploaded stream directly. Keep I/O and resampling off the event loop."""
    import av
    import numpy as np

    resampler = av.AudioResampler(format="s16", layout="mono", rate=16000)
    chunks = []
    count = 0
    def append(frame):
        nonlocal count
        count += frame.samples
        if count > 16000 * limit_seconds:
            raise OverflowError("录音过长，请分段练习。")
        chunks.append(frame.to_ndarray().reshape(-1))

    # Only read the given file object, including for imported media.
    from contextlib import nullcontext
    opened = open(source, "rb") if isinstance(source, (str, Path)) else nullcontext(source)
    with opened as stream, av.open(stream, mode="r", options={"protocol_whitelist": "pipe"}) as container:
        for frame in container.decode(audio=0):
            frame.pts = None
            for block in resampler.resample(frame):
                append(block)
        for block in resampler.resample(None):
            append(block)
    if not chunks:
        raise ValueError("没有可播放的录音。")
    return np.concatenate(chunks).astype(np.float32) / 32768


def _run_transcribe(model, audio_input, language: str) -> tuple[list[dict], float]:
    segments_iter, info = model.transcribe(
        audio_input,
        language=language,
        vad_filter=True,
        beam_size=5,
    )
    results: list[dict] = []
    for idx, seg in enumerate(segments_iter):
        text = (seg.text or "").strip()
        if not text:
            continue
        results.append(
            {
                "seq_index": idx,
                "start_time": round(float(seg.start), 2),
                "end_time": round(float(seg.end), 2),
                "text": text,
            }
        )
    duration = round(float(getattr(info, "duration", 0.0) or 0.0), 2)
    return results, duration


def _run_transcribe_words(model, audio_input, language: str) -> dict:
    segments_iter, info = model.transcribe(
        audio_input,
        language=language,
        word_timestamps=True,
        vad_filter=False,
        beam_size=3,
    )
    words: list[dict] = []
    text_parts: list[str] = []
    for seg in segments_iter:
        t = (seg.text or "").strip()
        if t:
            text_parts.append(t)
        for w in getattr(seg, "words", None) or []:
            raw = (w.word or "").strip()
            if not raw:
                continue
            words.append(
                {
                    "word": raw,
                    "start": round(float(w.start), 2),
                    "end": round(float(w.end), 2),
                    "prob": round(float(getattr(w, "probability", 0.0) or 0.0), 3),
                }
            )
    duration = round(float(getattr(info, "duration", 0.0) or 0.0), 2)
    return {
        "text": " ".join(text_parts).strip(),
        "duration": duration,
        "words": words,
    }


def _infer(run, samples, language):
    model = _load_model()
    try:
        return run(model, samples, language)
    except RuntimeError:
        if _active_device != "cuda" and model is _whisper_model:
            raise
        print("[ASR] CUDA inference failed. Retrying on CPU int8.")
        return run(_load_model(force_cpu=True), samples, language)


def transcribe_words_with_confidence(file_path: AudioInput, language: str = "en") -> dict:
    return _infer(_run_transcribe_words, _load_audio_input(file_path), language)


def transcribe_audio(file_path: AudioInput, language: str = "en") -> tuple[list[dict], float]:
    return _infer(_run_transcribe, _load_audio_input(file_path), language)


def warm_up():
    # Do not attempt a network download or read a learner recording during startup.
    if not Path(_model_files()).is_dir():
        return
    import numpy as np
    silence = np.zeros(16000, dtype=np.float32)
    _infer(_run_transcribe_words, silence, "en")
    _infer(_run_transcribe, silence, "en")


@atexit.register
def release_model():
    """Release native workers while the CUDA runtime is still available."""
    global _whisper_model, _active_device, _active_compute_type
    with _model_lock:
        model = _whisper_model
        _whisper_model = None
        _active_device = _active_compute_type = None
        if model is not None:
            model.model.unload_model()


def get_status() -> dict:
    """Return current ASR engine status without forcing model download if unloaded."""
    return {
        "model_name": settings.whisper_model,
        "configured_device": settings.whisper_device,
        "active_device": _active_device or "lazy (unloaded)",
        "compute_type": _active_compute_type or settings.whisper_compute_type,
        "loaded": _whisper_model is not None,
    }
