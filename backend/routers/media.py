"""Module 2 router: Media upload, YouTube import, Faster-Whisper subtitles, and contextual word explain."""

import asyncio
import json
import shutil
import uuid
from pathlib import Path
from urllib.parse import quote
from typing import Optional

from fastapi import APIRouter, File, Form, HTTPException, Query, UploadFile

from config import settings
import learner_scope
from database import db_session
from models import (
    ExplainWordRequest,
    ExplainWordResponse,
    GenerateUnitLessonRequest,
    GrammarNote,
    MediaDetailResponse,
    MediaItemOut,
    ShadowEvalResponse,
    ShadowSentenceBest,
    ShadowSessionResponse,
    SubtitleSegment,
    YouTubeImportRequest,
)
from services.asr_service import transcribe_audio, transcribe_words_with_confidence
from services.curriculum_sync import cefr_to_rank, get_active_learning_context, primary_cefr_token
from services.lesson_generator import generate_unit_listening_lesson
from services.llm_service import LLMUnavailableError, explain_word_in_context
from services.media_downloader import download_youtube_media
from services.pronunciation_service import evaluate_pronunciation, evaluate_shadow_session
from services.word_detail_service import parse_word_detail

router = APIRouter(prefix="/api/media", tags=["media"])

VIDEO_EXTS = {".mp4", ".webm", ".mkv", ".mov", ".m4v"}
AUDIO_EXTS = {".mp3", ".wav", ".m4a", ".ogg", ".opus", ".aac", ".flac"}


def _safe_json_list(raw: str | None) -> list:
    if not raw:
        return []
    try:
        data = json.loads(raw)
        return data if isinstance(data, list) else []
    except Exception:
        return []


def _row_to_media_out(
    row,
    subtitle_count: int = 0,
    active_book_id: str = "",
    active_cefr_token: str = "",
) -> MediaItemOut:
    filename = Path(row["file_path"]).name
    wb_id = (row["wordbook_id"] or "") if "wordbook_id" in row.keys() else ""
    cefr = (row["cefr_level"] or "A1") if "cefr_level" in row.keys() else "A1"
    target_words = [
        str(w)
        for w in _safe_json_list(row["target_words_json"] if "target_words_json" in row.keys() else "")
        if w
    ]
    raw_notes = _safe_json_list(row["grammar_notes_json"] if "grammar_notes_json" in row.keys() else "")
    grammar_notes = [
        GrammarNote(
            title=str(n.get("title") or ""),
            pattern=str(n.get("pattern") or ""),
            explanation_zh=str(n.get("explanation_zh") or ""),
        )
        for n in raw_notes
        if isinstance(n, dict) and n.get("title")
    ]
    matches_active = False
    if active_book_id and wb_id == active_book_id:
        matches_active = True
    elif active_cefr_token and primary_cefr_token(cefr) == active_cefr_token:
        matches_active = True

    return MediaItemOut(
        id=row["id"],
        title=row["title"],
        file_path=row["file_path"],
        playback_url=(f"/api/nce/file/{filename[:-4]}" if row["source_tag"]=="教材原声"
                      else f"/static/media/{quote(filename)}"),
        media_type=row["media_type"],
        duration_sec=float(row["duration_sec"] or 0.0),
        subtitle_count=subtitle_count,
        wordbook_id=wb_id,
        unit_index=int(row["unit_index"] or 0) if "unit_index" in row.keys() else 0,
        cefr_level=cefr,
        category=(row["category"] or "") if "category" in row.keys() else "",
        source_tag=(row["source_tag"] or "") if "source_tag" in row.keys() else "",
        source_url=(row["source_url"] or "") if "source_url" in row.keys() else "",
        description=(row["description"] or "") if "description" in row.keys() else "",
        target_words=target_words,
        grammar_notes=grammar_notes,
        wpm=int(row["wpm"] or 0) if "wpm" in row.keys() else 0,
        training_track=(row["training_track"] or "context") if "training_track" in row.keys() else "context",
        matches_active_curriculum=matches_active,
        created_at=row["created_at"],
    )


def _save_media_and_subtitles(
    title: str,
    rel_or_name: str,
    media_type: str,
    duration_sec: float,
    segments: list[dict],
    *,
    wordbook_id: str = "",
    unit_index: int = 0,
    cefr_level: str = "A1",
    category: str = "",
    source_tag: str = "",
    source_url: str = "",
    description: str = "",
    target_words: list[str] | None = None,
    grammar_notes: list[dict] | None = None,
    wpm: int = 0,
    training_track: str = "context",
) -> MediaDetailResponse:
    with db_session() as conn:
        ctx = get_active_learning_context(conn)
        cur = conn.execute(
            """
            INSERT INTO media_items (
                title, file_path, media_type, duration_sec,
                wordbook_id, unit_index, cefr_level, category,
                source_tag, source_url, description,
                target_words_json, grammar_notes_json, wpm, training_track
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                title,
                rel_or_name,
                media_type,
                duration_sec,
                wordbook_id,
                unit_index,
                cefr_level,
                category,
                source_tag,
                source_url,
                description,
                json.dumps(target_words or [], ensure_ascii=False),
                json.dumps(grammar_notes or [], ensure_ascii=False),
                wpm,
                training_track,
            ),
        )
        media_id = cur.lastrowid
        for seg in segments:
            conn.execute(
                """
                INSERT INTO subtitles (media_id, seq_index, start_time, end_time, text, zh_text)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    media_id,
                    seg["seq_index"],
                    seg["start_time"],
                    seg["end_time"],
                    seg["text"],
                    seg.get("zh_text", ""),
                ),
            )
        media_row = conn.execute("SELECT * FROM media_items WHERE id = ? AND archived_at IS NULL", (media_id,)).fetchone()
        sub_rows = conn.execute(
            "SELECT * FROM subtitles WHERE media_id = ? ORDER BY seq_index ASC",
            (media_id,),
        ).fetchall()

    return MediaDetailResponse(
        media=_row_to_media_out(
            media_row,
            len(sub_rows),
            active_book_id=ctx["wordbook_id"],
            active_cefr_token=primary_cefr_token(ctx["cefr_level"]),
        ),
        subtitles=[
            SubtitleSegment(
                id=s["id"],
                seq_index=s["seq_index"],
                start_time=s["start_time"],
                end_time=s["end_time"],
                text=s["text"],
                zh_text=(s["zh_text"] or "") if "zh_text" in s.keys() else "",
            )
            for s in sub_rows
        ],
    )


@router.post("/upload", response_model=MediaDetailResponse)
async def upload_media(
    file: UploadFile = File(...),
    wordbook_id: Optional[str] = Form(default=None),
    unit_index: Optional[int] = Form(default=None),
    cefr_level: Optional[str] = Form(default=None),
) -> MediaDetailResponse:
    """Upload a local audio/video file and transcribe timestamped subtitles via Faster-Whisper."""
    original_name = Path(file.filename or "audio.mp3").name
    ext = Path(original_name).suffix.lower()
    if ext not in VIDEO_EXTS and ext not in AUDIO_EXTS:
        raise HTTPException(
            status_code=400,
            detail=f"不支持的文件格式 {ext}，请上传 mp4/mp3/wav/m4a/webm 文件。",
        )

    learner_scope.media_dir(settings).mkdir(parents=True, exist_ok=True)
    safe_name = f"{uuid.uuid4().hex[:10]}_{Path(original_name).stem[:50]}{ext}"
    dest_path = learner_scope.media_dir(settings) / safe_name

    with dest_path.open("wb") as out:
        shutil.copyfileobj(file.file, out)

    media_type = "video" if ext in VIDEO_EXTS else "audio"
    title = Path(original_name).stem

    try:
        segments, duration = await asyncio.to_thread(transcribe_audio, dest_path, "en")
    except Exception as exc:
        dest_path.unlink(missing_ok=True)
        raise HTTPException(status_code=500, detail=f"字幕识别失败：{exc}") from exc

    if duration <= 0 and segments:
        duration = float(segments[-1]["end_time"])

    with db_session() as conn:
        ctx = get_active_learning_context(conn)
    eff_book = (wordbook_id or "").strip() or ctx["wordbook_id"]
    eff_unit = unit_index if (unit_index is not None and unit_index >= 0) else ctx["current_unit_index"]
    eff_cefr = (cefr_level or "").strip() or ctx["cefr_level"]

    return _save_media_and_subtitles(
        title,
        safe_name,
        media_type,
        duration,
        segments,
        wordbook_id=eff_book,
        unit_index=eff_unit,
        cefr_level=eff_cefr,
        category="本地导入",
        source_tag="本地导入",
        description=f"用户本地导入并由 Whisper 自动识别字幕（绑定 {eff_book} · {eff_cefr}）。",
    )


@router.post("/youtube", response_model=MediaDetailResponse)
async def import_youtube(payload: YouTubeImportRequest) -> MediaDetailResponse:
    """Download online video/audio via yt-dlp and generate timestamped subtitles."""
    try:
        downloaded, title, media_type = await asyncio.to_thread(
            download_youtube_media, payload.url, learner_scope.media_dir(settings)
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    try:
        segments, duration = await asyncio.to_thread(transcribe_audio, downloaded, "en")
    except Exception as exc:
        downloaded.unlink(missing_ok=True)
        raise HTTPException(status_code=500, detail=f"下载成功但字幕识别失败：{exc}") from exc

    if duration <= 0 and segments:
        duration = float(segments[-1]["end_time"])

    with db_session() as conn:
        ctx = get_active_learning_context(conn)

    return _save_media_and_subtitles(
        title,
        downloaded.name,
        media_type,
        duration,
        segments,
        wordbook_id=ctx["wordbook_id"],
        unit_index=ctx["current_unit_index"],
        cefr_level=ctx["cefr_level"],
        category="YouTube",
        source_tag="在线导入",
        source_url=payload.url,
    )


@router.post("/generate-unit-lesson", response_model=MediaDetailResponse)
async def generate_unit_lesson_endpoint(
    payload: GenerateUnitLessonRequest | None = None,
) -> MediaDetailResponse:
    """Synthesize a synced bilingual listening lesson from the learner's current unit (zero external LLM)."""
    req = payload or GenerateUnitLessonRequest()
    with db_session() as conn:
        ctx = get_active_learning_context(
            conn,
            wordbook_override=req.wordbook_id,
            unit_override=req.unit_index,
        )
        try:
            lesson = await generate_unit_listening_lesson(
                conn=conn,
                wordbook_id=ctx["wordbook_id"],
                wordbook_name=ctx["wordbook_name"],
                cefr_level=ctx["cefr_level"],
                unit_index=ctx["current_unit_index"],
                style=req.style,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    return _save_media_and_subtitles(
        lesson["title"],
        lesson["file_path"],
        lesson["media_type"],
        lesson["duration_sec"],
        lesson["subtitles"],
        wordbook_id=lesson["wordbook_id"],
        unit_index=lesson["unit_index"],
        cefr_level=lesson["cefr_level"],
        category=lesson["category"],
        source_tag=lesson["source_tag"],
        source_url=lesson["source_url"],
        description=lesson["description"],
        target_words=lesson["target_words"],
        grammar_notes=lesson["grammar_notes"],
        wpm=lesson["wpm"],
        training_track="textbook",
    )


def _save_shadow_attempt(conn, media_id: int, seq_index: int, ev: dict) -> int:
    cur = conn.execute(
        """
        INSERT INTO shadow_attempts (
            media_id, seq_index, target_text, spoken_text,
            overall_score, accuracy_score, clarity_score,
            completeness_score, fluency_score, detail_json
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            media_id,
            seq_index,
            ev["target_text"],
            ev["spoken_text"],
            ev["overall_score"],
            ev["accuracy_score"],
            ev["clarity_score"],
            ev["completeness_score"],
            ev["fluency_score"],
            json.dumps(ev, ensure_ascii=False),
        ),
    )
    return int(cur.lastrowid)


@router.post("/shadow-evaluate", response_model=ShadowEvalResponse)
async def shadow_evaluate(
    media_id: int = Form(...),
    seq_index: int = Form(...),
    target_text: str = Form(...),
    ref_start: float = Form(default=0.0),
    ref_end: float = Form(default=0.0),
    audio: UploadFile = File(...),
) -> ShadowEvalResponse:
    """Evaluate a user's single-sentence shadowing recording against target_text (100% local ASR)."""
    with db_session() as conn:
        line = conn.execute("""SELECT s.* FROM subtitles s JOIN media_items m ON m.id=s.media_id
                               WHERE media_id=? AND seq_index=? AND m.archived_at IS NULL""",
                            (media_id, seq_index)).fetchone()
    if not line or target_text.strip() != line["text"].strip():
        raise HTTPException(409, "跟读句子与当前课程不一致，请重新选择。")
    target_text, ref_start, ref_end = line["text"], line["start_time"], line["end_time"]
    asr_res = await asyncio.to_thread(transcribe_words_with_confidence, audio.file, "en")

    with db_session() as conn:
        exists = conn.execute("SELECT id FROM media_items WHERE id = ? AND archived_at IS NULL", (media_id,)).fetchone()
        if exists is None:
            raise HTTPException(status_code=404, detail="Media item not found")
        ev = evaluate_pronunciation(
            conn=conn,
            target_text=target_text,
            asr_result=asr_res,
            ref_start=ref_start,
            ref_end=ref_end,
        )
        attempt_id = _save_shadow_attempt(conn, media_id, seq_index, ev)

    return ShadowEvalResponse(
        attempt_id=attempt_id,
        media_id=media_id,
        seq_index=seq_index,
        **ev,
    )


@router.post("/shadow-evaluate-session", response_model=ShadowSessionResponse)
async def shadow_evaluate_session(
    media_id: int = Form(...),
    segments_json: str = Form(...),
    audio: UploadFile = File(...),
) -> ShadowSessionResponse:
    """Evaluate a continuous real-time shadowing recording across all covered subtitle lines."""
    try:
        segments = json.loads(segments_json)
        if not isinstance(segments, list) or not segments:
            raise ValueError("segments_json must be a non-empty list")
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"无效的字幕片段列表：{exc}") from exc

    with db_session() as conn:
        lines = {r["seq_index"]: dict(r) for r in conn.execute("""
            SELECT s.seq_index,s.start_time,s.end_time,s.text FROM subtitles s
            JOIN media_items m ON m.id=s.media_id WHERE s.media_id=? AND m.archived_at IS NULL
        """, (media_id,))}
    checked = []
    for item in segments:
        idx = item.get("seq_index") if isinstance(item, dict) else None
        if (type(idx) is not int or idx not in lines or item.get("text") != lines[idx]["text"]
                or (checked and idx <= checked[-1]["seq_index"])):
            raise HTTPException(409, "录音的字幕与课程不一致，请重新跟读。")
        checked.append(lines[idx])
    segments = checked
    asr_res = await asyncio.to_thread(transcribe_words_with_confidence, audio.file, "en")

    with db_session() as conn:
        exists = conn.execute("SELECT id FROM media_items WHERE id = ? AND archived_at IS NULL", (media_id,)).fetchone()
        if exists is None:
            raise HTTPException(status_code=404, detail="Media item not found")
        res = evaluate_shadow_session(conn=conn, segments=segments, asr_result=asr_res)
        saved_sentences: list[ShadowEvalResponse] = []
        for s in res["sentences"]:
            seq_idx = int(s["seq_index"])
            payload = {k: v for k, v in s.items() if k != "seq_index"}
            attempt_id = _save_shadow_attempt(conn, media_id, seq_idx, payload)
            saved_sentences.append(
                ShadowEvalResponse(
                    attempt_id=attempt_id,
                    media_id=media_id,
                    seq_index=seq_idx,
                    **payload,
                )
            )

    return ShadowSessionResponse(
        media_id=media_id,
        spoken_text=res["spoken_text"],
        overall_score=res["overall_score"],
        accuracy_score=res["accuracy_score"],
        clarity_score=res["clarity_score"],
        completeness_score=res["completeness_score"],
        fluency_score=res["fluency_score"],
        evaluated_count=len(saved_sentences),
        sentences=saved_sentences,
        tips_zh=res["tips_zh"],
    )


@router.get("/{media_id}/shadow-history", response_model=list[ShadowSentenceBest])
def get_shadow_history(media_id: int) -> list[ShadowSentenceBest]:
    """Return best & latest shadowing score per sentence for a listening lesson."""
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT
                seq_index,
                MAX(overall_score) AS best_score,
                COUNT(*) AS attempts,
                (
                    SELECT s2.overall_score
                    FROM shadow_attempts s2
                    WHERE s2.media_id = sa.media_id AND s2.seq_index = sa.seq_index
                    ORDER BY s2.id DESC LIMIT 1
                ) AS last_overall
            FROM shadow_attempts sa
            WHERE media_id = ?
            GROUP BY seq_index
            ORDER BY seq_index ASC
            """,
            (media_id,),
        ).fetchall()
    return [
        ShadowSentenceBest(
            seq_index=int(r["seq_index"]),
            best_score=int(r["best_score"] or 0),
            attempts=int(r["attempts"] or 0),
            last_overall=int(r["last_overall"] or 0),
        )
        for r in rows
    ]


@router.get("/list", response_model=list[MediaItemOut])
def list_media(
    cefr: Optional[str] = Query(default=None),
    wordbook_id: Optional[str] = Query(default=None),
    source_type: Optional[str] = Query(default=None),
    track: Optional[str] = Query(default=None),
) -> list[MediaItemOut]:
    """List listening materials sorted by active textbook & unit alignment, then CEFR progression."""
    with db_session() as conn:
        ctx = get_active_learning_context(conn)
        active_book_id = ctx["wordbook_id"]
        active_unit = ctx["current_unit_index"]
        active_cefr_tok = primary_cefr_token(ctx["cefr_level"])

        rows = conn.execute(
            """
            SELECT m.*, COUNT(s.id) AS subtitle_count
            FROM media_items m
            LEFT JOIN subtitles s ON s.media_id = m.id
            WHERE m.archived_at IS NULL
            GROUP BY m.id
            """
        ).fetchall()

        items = [
            _row_to_media_out(
                r,
                int(r["subtitle_count"]),
                active_book_id=active_book_id,
                active_cefr_token=active_cefr_tok,
            )
            for r in rows
        ]

    if cefr:
        target_tok = primary_cefr_token(cefr)
        items = [it for it in items if primary_cefr_token(it.cefr_level) == target_tok]
    if wordbook_id:
        items = [it for it in items if it.wordbook_id == wordbook_id]
    if track and track != "all":
        items = [it for it in items if it.training_track == track]
    if source_type == "voa":
        items = [it for it in items if "VOA" in (it.source_tag or "")]
    elif source_type == "unit":
        items = [it for it in items if it.unit_index > 0]

    def _sort_key(it: MediaItemOut) -> tuple:
        exact_unit = 0 if (it.wordbook_id == active_book_id and it.unit_index == active_unit) else 1
        same_book_unit = 0 if (it.wordbook_id == active_book_id and it.unit_index > 0) else 1
        same_book = 0 if it.wordbook_id == active_book_id else 1
        matched = 0 if it.matches_active_curriculum else 1
        unit_dist = abs((it.unit_index or 999) - active_unit) if it.wordbook_id == active_book_id else 999
        return (
            exact_unit,
            same_book_unit,
            same_book,
            matched,
            unit_dist,
            cefr_to_rank(it.cefr_level),
            -it.id,
        )

    items.sort(key=_sort_key)
    return items


@router.get("/{media_id}/subtitles", response_model=MediaDetailResponse)
def get_media_subtitles(media_id: int) -> MediaDetailResponse:
    """Return media metadata and ordered bilingual subtitles."""
    with db_session() as conn:
        ctx = get_active_learning_context(conn)
        media_row = conn.execute("SELECT * FROM media_items WHERE id = ? AND archived_at IS NULL", (media_id,)).fetchone()
        if media_row is None:
            raise HTTPException(status_code=404, detail="Media item not found")
        sub_rows = conn.execute(
            "SELECT * FROM subtitles WHERE media_id = ? ORDER BY seq_index ASC",
            (media_id,),
        ).fetchall()

    return MediaDetailResponse(
        media=_row_to_media_out(
            media_row,
            len(sub_rows),
            active_book_id=ctx["wordbook_id"],
            active_cefr_token=primary_cefr_token(ctx["cefr_level"]),
        ),
        subtitles=[
            SubtitleSegment(
                id=s["id"],
                seq_index=s["seq_index"],
                start_time=s["start_time"],
                end_time=s["end_time"],
                text=s["text"],
                zh_text=(s["zh_text"] or "") if "zh_text" in s.keys() else "",
            )
            for s in sub_rows
        ],
    )


@router.post("/explain-word", response_model=ExplainWordResponse)
async def explain_word(payload: ExplainWordRequest) -> ExplainWordResponse:
    """Use local/cloud LLM to explain a clicked subtitle word in its sentence context."""
    clean_word = payload.word.strip(" .,!?;:\"'()[]{}").lower()
    if not clean_word:
        raise HTTPException(status_code=400, detail="Invalid word")

    with db_session() as conn:
        existing = conn.execute("SELECT * FROM words WHERE word = ?", (clean_word,)).fetchone()
        bookmarked = existing is not None and conn.execute(
            "SELECT 1 FROM wordbook_words WHERE wordbook_id='my_notebook' AND word_id=?", (existing["id"],)
        ).fetchone() is not None

    try:
        info = await explain_word_in_context(clean_word, payload.sentence)
    except LLMUnavailableError as exc:
        if existing is not None:
            detail = parse_word_detail(existing)
            pos_str = detail.definitions[0].pos if detail.definitions else ""
            root_hint = ""
            if detail.root_analysis:
                root_hint = detail.root_analysis.formula or detail.root_analysis.memory_tip
            return ExplainWordResponse(
                word=clean_word,
                phonetic=existing["phonetic"] or "",
                pos=pos_str,
                meaning_zh=existing["meaning"],
                root_hint=root_hint,
                context_explanation="词库已有该词释义；当前本地 LLM 未连接。",
                example_sentence=existing["example_sentence"] or payload.sentence,
                in_vocab=bookmarked,
            )
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    return ExplainWordResponse(
        word=clean_word,
        phonetic=info["phonetic"] or (existing["phonetic"] if existing else ""),
        pos=info.get("pos", ""),
        meaning_zh=info["meaning_zh"],
        root_hint=info.get("root_hint", ""),
        context_explanation=info["context_explanation"],
        example_sentence=info["example_sentence"] or payload.sentence,
        in_vocab=bookmarked,
    )


@router.post("/{media_id}/archive")
@router.delete("/{media_id}", include_in_schema=False)
def delete_media(media_id: int) -> dict:
    """Archive a lesson without removing its audio, subtitles or attempts."""
    with db_session() as conn:
        row = conn.execute("SELECT * FROM media_items WHERE id = ? AND archived_at IS NULL", (media_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Media item not found")
        if row["source_tag"]=="教材原声":
            raise HTTPException(400, "内置原声随教材管理。")
        conn.execute("UPDATE media_items SET archived_at=CURRENT_TIMESTAMP WHERE id=?", (media_id,))
    return {"deleted": True, "media_id": media_id}


@router.get("/archive/list")
def list_archive():
    with db_session() as conn:
        return [dict(r) for r in conn.execute(
            "SELECT id,title FROM media_items WHERE archived_at IS NOT NULL AND source_tag IN ('本地导入','在线导入','本单元例句精听课 (Edge-TTS)') ORDER BY archived_at DESC"
        )]


@router.post("/{media_id}/restore")
def restore_media(media_id: int):
    with db_session() as conn:
        if not conn.execute("UPDATE media_items SET archived_at=NULL WHERE id=?", (media_id,)).rowcount:
            raise HTTPException(404, "课程不存在")
    return {"restored": True}


@router.get("/{media_id}/attempt/{seq_index}", response_model=ShadowEvalResponse)
def best_attempt(media_id: int, seq_index: int):
    with db_session() as conn:
        row = conn.execute("""SELECT id,detail_json FROM shadow_attempts WHERE media_id=? AND seq_index=?
                              ORDER BY overall_score DESC,id DESC LIMIT 1""", (media_id,seq_index)).fetchone()
    if not row:
        raise HTTPException(404, "尚无跟读记录")
    return ShadowEvalResponse(attempt_id=row["id"], media_id=media_id,seq_index=seq_index,**json.loads(row["detail_json"]))
