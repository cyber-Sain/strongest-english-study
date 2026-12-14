"""Reusable multi-speaker Edge-TTS + ffmpeg MP3 builder with exact per-line timestamps."""

import asyncio
import shutil
import subprocess
import tempfile
from pathlib import Path

import edge_tts
import soundfile as sf

from config import settings
import learner_scope


async def _synth_clip(text: str, voice: str, rate: str, out_mp3: Path) -> None:
    last_exc: Exception | None = None
    for attempt in range(3):
        try:
            comm = edge_tts.Communicate(text=text, voice=voice, rate=rate)
            await comm.save(str(out_mp3))
            if out_mp3.exists() and out_mp3.stat().st_size > 0:
                return
        except Exception as exc:
            last_exc = exc
            await asyncio.sleep(1.0 + attempt)
    raise RuntimeError(f"edge-tts failed for '{text[:40]}': {last_exc}")


def _to_uniform_wav(src_mp3: Path, dest_wav: Path) -> float:
    cmd = [
        "ffmpeg",
        "-y",
        "-i",
        str(src_mp3),
        "-ar",
        "44100",
        "-ac",
        "2",
        "-acodec",
        "pcm_s16le",
        str(dest_wav),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=60)
    if proc.returncode != 0:
        raise RuntimeError(f"ffmpeg decode error: {proc.stderr[-200:]}")
    info = sf.info(str(dest_wav))
    return float(info.duration)


def _make_silence_wav(dest_wav: Path, duration_sec: float) -> None:
    cmd = [
        "ffmpeg",
        "-y",
        "-f",
        "lavfi",
        "-i",
        "anullsrc=r=44100:cl=stereo",
        "-t",
        f"{duration_sec:.3f}",
        "-acodec",
        "pcm_s16le",
        str(dest_wav),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=30)
    if proc.returncode != 0:
        raise RuntimeError(f"ffmpeg silence error: {proc.stderr[-200:]}")


def _concat_wavs_to_mp3(wav_files: list[Path], out_mp3: Path, tmp_dir: Path) -> None:
    list_txt = tmp_dir / "concat.txt"
    with list_txt.open("w", encoding="utf-8") as f:
        for w in wav_files:
            escaped = str(w).replace("'", "'\\''")
            f.write(f"file '{escaped}'\n")

    tmp_out = out_mp3.with_suffix(".tmp.mp3")
    cmd = [
        "ffmpeg",
        "-y",
        "-f",
        "concat",
        "-safe",
        "0",
        "-i",
        str(list_txt),
        "-c:a",
        "libmp3lame",
        "-b:a",
        "128k",
        str(tmp_out),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
    if proc.returncode != 0 or not tmp_out.exists():
        raise RuntimeError(f"ffmpeg concat error: {proc.stderr[-300:]}")
    tmp_out.replace(out_mp3)


async def build_multispeaker_mp3(
    slug: str,
    lines: list[dict],
    rate: str = "+0%",
    pause_sec: float = 0.45,
) -> tuple[str, float, list[dict]]:
    """Synthesize multi-speaker lines into data/media/{slug}.mp3.

    Each line dict expects: {"speaker": str, "voice": str, "en": str, "zh": str}.
    Returns (mp3_filename, total_duration_sec, subtitle_segments).
    """
    learner_scope.media_dir(settings).mkdir(parents=True, exist_ok=True)
    out_mp3 = learner_scope.media_dir(settings) / f"{slug}.mp3"

    tmp_dir = Path(tempfile.mkdtemp(prefix=f"eh_{slug}_"))
    try:
        silence_wav = tmp_dir / "silence.wav"
        _make_silence_wav(silence_wav, pause_sec)

        concat_list: list[Path] = []
        subtitles: list[dict] = []
        cursor = 0.0

        for idx, item in enumerate(lines):
            speaker = (item.get("speaker") or "Narrator").strip()
            voice = (item.get("voice") or "en-GB-SoniaNeural").strip()
            text = " ".join((item.get("en") or "").split()).strip()
            zh = " ".join((item.get("zh") or "").split()).strip()
            if not text:
                continue

            clip_mp3 = tmp_dir / f"line_{idx:02d}.mp3"
            clip_wav = tmp_dir / f"line_{idx:02d}.wav"
            await _synth_clip(text, voice, rate, clip_mp3)
            dur = _to_uniform_wav(clip_mp3, clip_wav)

            start_t = round(cursor, 2)
            end_t = round(cursor + dur, 2)
            display_text = (
                text
                if speaker in ("Narrator", "Host", "Speaker", "")
                else f"{speaker}: {text}"
            )
            subtitles.append(
                {
                    "seq_index": len(subtitles),
                    "start_time": start_t,
                    "end_time": end_t,
                    "text": display_text,
                    "zh_text": zh,
                }
            )
            concat_list.append(clip_wav)
            cursor += dur

            if idx < len(lines) - 1:
                concat_list.append(silence_wav)
                cursor += pause_sec

        if not concat_list:
            raise ValueError("No valid lines synthesized for audio")

        _concat_wavs_to_mp3(concat_list, out_mp3, tmp_dir)
        return out_mp3.name, round(cursor, 2), subtitles
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)
