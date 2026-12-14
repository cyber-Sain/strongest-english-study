"""最强英语自习室 · FastAPI 服务。"""

from contextlib import asynccontextmanager
import csv
from fastapi.responses import JSONResponse

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
import learner_scope

from config import settings
from database import (
    compute_checkin_streaks,
    db_session,
    ensure_today_log,
    increment_daily_log,
    init_db,
)
from models import HeartbeatRequest, TodayStatsResponse
from routers import chat, checkin, curriculum, desktop, guided, media, vocab, nce
from services import asr_service, llm_service, tts_service


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    yield


app = FastAPI(
    title="最强英语自习室",
    version="1.0.0",
    description="学习教材跟学、听写与学习记录服务",
    lifespan=lifespan,
)

@app.exception_handler(csv.Error)
async def csv_error(_request, _exc):
    return JSONResponse(status_code=400, content={"detail":"CSV 格式错误，请检查表头、分隔符和引号。"})


app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

settings.media_dir.mkdir(parents=True, exist_ok=True)
settings.audio_cache_dir.mkdir(parents=True, exist_ok=True)

app.mount("/static/media", learner_scope.static_files(settings, learner_scope.media_dir), name="static-media")
app.mount("/static/audio", learner_scope.static_files(settings, learner_scope.audio_dir), name="static-audio")

app.include_router(vocab.router)
app.include_router(media.router)
app.include_router(chat.router)
app.include_router(checkin.router)
app.include_router(curriculum.router)
app.include_router(guided.router)
app.include_router(nce.router)
app.include_router(desktop.router)


@app.get("/api/tts")
async def get_tts(
    text: str = Query(..., min_length=1, max_length=1000),
    voice: str | None = Query(default=None),
    speed: float = Query(default=1.0, ge=0.6, le=1.5),
):
    """Synthesize and cache English TTS speech for a word or sentence."""
    try:
        audio_path, media_type = await tts_service.synthesize_speech(text=text, voice=voice, speed=speed)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"TTS 合成失败：{exc}") from exc

    return FileResponse(path=str(audio_path), media_type=media_type, filename=audio_path.name)


@app.get("/api/stats/today", response_model=TodayStatsResponse)
def get_today_stats() -> TodayStatsResponse:
    """Get today's 35-minute closed-loop check-in progress."""
    with db_session() as conn:
        row = ensure_today_log(conn)
        current_streak, _, _ = compute_checkin_streaks(conn)
        return TodayStatsResponse(
            date_str=row["date_str"],
            vocab_seconds=int(row["vocab_seconds"]),
            listening_seconds=int(row["listening_seconds"]),
            speaking_seconds=int(row["speaking_seconds"]),
            words_reviewed=int(row["words_reviewed"]),
            checked_in=bool(row["checked_in"]),
            current_streak=current_streak,
        )


@app.post("/api/stats/heartbeat", response_model=TodayStatsResponse)
def post_heartbeat(payload: HeartbeatRequest) -> TodayStatsResponse:
    """Record active study time in seconds for the current module."""
    field_map = {
        "vocab": "vocab_seconds",
        "listening": "listening_seconds",
        "speaking": "speaking_seconds",
    }
    with db_session() as conn:
        increment_daily_log(conn, field_map[payload.module], payload.seconds)
        row = ensure_today_log(conn)
        current_streak, _, _ = compute_checkin_streaks(conn)
        return TodayStatsResponse(
            date_str=row["date_str"],
            vocab_seconds=int(row["vocab_seconds"]),
            listening_seconds=int(row["listening_seconds"]),
            speaking_seconds=int(row["speaking_seconds"]),
            words_reviewed=int(row["words_reviewed"]),
            checked_in=bool(row["checked_in"]),
            current_streak=current_streak,
        )


@app.get("/api/health")
async def health_check() -> dict:
    """Report status of SQLite DB, ASR, TTS, and configured LLM endpoint."""
    db_ok = False
    word_count = 0
    try:
        with db_session() as conn:
            word_count = conn.execute("SELECT COUNT(*) FROM study_words").fetchone()[0]
            db_ok = True
    except Exception:
        db_ok = False

    llm_status = await llm_service.check_llm_health()
    return {
        "status": "ok" if db_ok else "degraded",
        "db": "ok" if db_ok else "error",
        "word_count": word_count,
        "asr": asr_service.get_status(),
        "tts": tts_service.get_status(),
        "llm": llm_status,
    }
