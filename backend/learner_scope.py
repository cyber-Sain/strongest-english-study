"""Scope SQLite and user-owned files to an authenticated learner for one request."""
from contextlib import contextmanager
from contextvars import ContextVar
from pathlib import Path
from fastapi.staticfiles import StaticFiles

_folder: ContextVar[Path | None] = ContextVar("learner_folder", default=None)


@contextmanager
def use_folder(folder: Path):
    token = _folder.set(folder)
    try:
        yield
    finally:
        _folder.reset(token)


def db_path(cfg):
    folder = _folder.get()
    return folder / "learning.db" if folder is not None else cfg.db_path


def media_dir(cfg):
    folder = _folder.get()
    return folder / "media" if folder is not None else cfg.media_dir


def audio_dir(cfg):
    folder = _folder.get()
    return folder / "audio_cache" if folder is not None else cfg.audio_cache_dir


def static_files(cfg, directory):
    async def serve(scope, receive, send):
        folder = directory(cfg)
        folder.mkdir(exist_ok=True, parents=True)
        await StaticFiles(directory=folder)(scope, receive, send)
    return serve
