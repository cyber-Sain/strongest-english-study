"""Optional YouTube / online media downloader via yt-dlp."""

import json
import re
import shutil
import subprocess
import uuid
from pathlib import Path


def download_youtube_media(url: str, output_dir: Path) -> tuple[Path, str, str]:
    """Download video/audio from a URL into output_dir and return (file_path, title, media_type)."""
    clean_url = (url or "").strip()
    if not re.match(r"^https?://", clean_url, re.IGNORECASE):
        raise ValueError("URL must start with http:// or https://")

    yt_dlp_bin = shutil.which("yt-dlp")
    if not yt_dlp_bin:
        raise RuntimeError("yt-dlp 未安装或不在系统 PATH 中")

    output_dir.mkdir(parents=True, exist_ok=True)
    uid = uuid.uuid4().hex[:10]
    template = str(output_dir / f"yt_{uid}.%(ext)s")

    # Prefer mp4 <= 720p for smooth browser playback; fall back to best audio
    cmd = [
        yt_dlp_bin,
        "--no-playlist",
        "-f",
        "bestvideo[ext=mp4][height<=720]+bestaudio[ext=m4a]/best[ext=mp4]/bestaudio",
        "--merge-output-format",
        "mp4",
        "--print-json",
        "-o",
        template,
        clean_url,
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=300)
    if proc.returncode != 0:
        err = (proc.stderr or proc.stdout or "Unknown yt-dlp error").strip()
        raise RuntimeError(f"下载失败：{err[-300:]}")

    title = f"YouTube Media {uid}"
    for line in proc.stdout.splitlines():
        line = line.strip()
        if line.startswith("{"):
            try:
                info = json.loads(line)
                if info.get("title"):
                    title = str(info["title"])[:120]
                    break
            except Exception:
                pass

    matches = sorted(output_dir.glob(f"yt_{uid}.*"))
    if not matches:
        raise RuntimeError("yt-dlp 完成但未找到输出文件")

    downloaded = matches[0]
    media_type = "video" if downloaded.suffix.lower() in {".mp4", ".webm", ".mkv", ".mov"} else "audio"
    return downloaded, title, media_type
