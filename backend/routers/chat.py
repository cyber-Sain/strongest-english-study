"""Module 3 router: Curriculum-synced AI Speaking Coach sessions, voice turns, and text turns."""

import asyncio
import json
import re
from fastapi.responses import FileResponse, StreamingResponse
from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile

from database import db_session, increment_daily_log
from models import (
    ChatMessageOut,
    ChatSessionOut,
    ChatSessionStartRequest,
    ChatTurnResponse,
    SpeakingScenarioOut,
    SpeakingScenariosResponse,
    TextTurnRequest,
)
from services.asr_service import transcribe_audio
from services.curriculum_sync import cefr_to_tts_speed, get_active_learning_context, primary_cefr_token
from services.llm_service import (
    LLMUnavailableError,
    build_stage_opening,
    generate_speaking_reply,
)
from services.tts_service import synthesize_speech

router = APIRouter(prefix="/api/chat", tags=["chat"])


def _detect_used_words(messages: list[dict], target_words: list[str]) -> list[str]:
    user_blob = " ".join(
        m["content"].lower() for m in messages if m.get("role") == "user" and m.get("content")
    )
    used: list[str] = []
    for w in target_words:
        lw = w.strip().lower()
        if not lw:
            continue
        forms = {lw}
        if len(lw) >= 3 and lw.isalpha():
            forms.update([lw+"s", lw+"ed", lw+"ing"])
            if lw.endswith("e"):
                forms.update([lw+"d", lw[:-1]+"ing"])
            if lw.endswith("y"):
                forms.update([lw[:-1]+"ies", lw[:-1]+"ied"])
        if any(re.search(rf"(?<!\w){re.escape(form)}(?!\w)", user_blob.replace("’", "'")) for form in forms):
            used.append(w)
    return used


def _row_to_msg(row) -> ChatMessageOut:
    return ChatMessageOut(
        id=row["id"],
        session_id=row["session_id"],
        role=row["role"],
        content=row["content"],
        audio_url=row["audio_url"] or "",
        feedback_score=row["feedback_score"],
        feedback_rewrite=row["feedback_rewrite"] or "",
        created_at=row["created_at"],
    )


def _find_best_matching_media(conn, wordbook_id: str, unit_index: int, cefr_level: str):
    cefr_tok = primary_cefr_token(cefr_level)
    row = conn.execute(
        """
        SELECT * FROM media_items WHERE archived_at IS NULL
        ORDER BY
            CASE WHEN wordbook_id = ? AND unit_index = ? THEN 0 ELSE 1 END ASC,
            CASE WHEN wordbook_id = ? THEN 0 ELSE 1 END ASC,
            CASE WHEN cefr_level LIKE ? THEN 0 ELSE 1 END ASC,
            id DESC
        LIMIT 1
        """,
        (wordbook_id, unit_index, wordbook_id, f"{cefr_tok}%"),
    ).fetchone()
    return row


def _build_scenarios_for_ctx(conn, ctx: dict) -> list[SpeakingScenarioOut]:
    wb_id = ctx["wordbook_id"]
    wb_name = ctx["wordbook_name"]
    short_book = wb_name.split("（")[0].strip()
    unit_idx = ctx["current_unit_index"]
    cefr = ctx["cefr_level"]
    cefr_tok = primary_cefr_token(cefr)
    unit_words = ctx["unit_words"][:8] or ctx["today_focus_words"][:8]
    focus_words = ctx["today_focus_words"][:8]

    # Scenario 1: Textbook Unit Drill
    s1 = SpeakingScenarioOut(
        id="unit_drill",
        title=f"{short_book} · Unit {unit_idx} 场景实战",
        subtitle=f"紧扣本单元高频词：{', '.join(unit_words[:4])}",
        badge="单元实战",
        scenario_prompt=(
            f"Roleplay an everyday situation tailored to {wb_name} Unit {unit_idx} ({cefr}). "
            f"Help the learner actively use unit words: {', '.join(unit_words)}."
        ),
        target_words=unit_words,
        cefr_level=cefr,
    )

    # Scenario 2: Synced Listening Lesson Retell
    best_media = _find_best_matching_media(conn, wb_id, unit_idx, cefr)
    if best_media is not None:
        try:
            m_words = json.loads(best_media["target_words_json"] or "[]")
        except Exception:
            m_words = []
        combined_words = [w for w in (m_words[:5] + unit_words[:5]) if w][:8]
        s2 = SpeakingScenarioOut(
            id="listening_retell",
            title=f"精听复述：{best_media['title']}",
            subtitle="巩固刚刚听过的输入内容，用自己的话复述并延伸讨论",
            badge="听力联动",
            scenario_prompt=(
                f"Discuss and help the learner retell the listening lesson '{best_media['title']}' "
                f"in {cefr}-level English."
            ),
            target_words=combined_words or focus_words,
            source_media_id=int(best_media["id"]),
            cefr_level=best_media["cefr_level"] or cefr,
        )
    else:
        s2 = SpeakingScenarioOut(
            id="listening_retell",
            title="今日精听复述与问答",
            subtitle="把最近听过的英文句子转化为主动口语输出",
            badge="听力联动",
            scenario_prompt=f"Ask the learner to summarize what they listened to today in {cefr} English.",
            target_words=focus_words,
            cefr_level=cefr,
        )

    # Scenario 3: Stage Core Grammar Drill
    grammar_map = {
        "A1": ("A1 核心句型操练", "聚焦 Is this your...? / What's your job? / 一般现在时礼貌问答"),
        "A2": ("A2 叙事与过去时强化", "围绕周末见闻、旅行问路与餐馆点单练习一般过去时"),
        "B1": ("B1 因果阐述与职场表达", "用 because / although / instead of 等连接词完整表达观点"),
        "B2": ("B2 深度思辨与多维论证", "练习观点对比、条件虚拟及公共政策/学术话题探讨"),
    }
    g_title, g_sub = grammar_map.get(cefr_tok, grammar_map["A2"])
    s3 = SpeakingScenarioOut(
        id="grammar_drill",
        title=g_title,
        subtitle=g_sub,
        badge=f"{cefr_tok} 句型",
        scenario_prompt=(
            f"Run a gentle {cefr} grammar-in-context speaking drill ({g_sub}) "
            f"using words like {', '.join(focus_words[:5])}."
        ),
        target_words=focus_words,
        cefr_level=cefr,
    )

    # Scenario 4: Everyday Free Chat calibrated to CEFR
    s4 = SpeakingScenarioOut(
        id="daily_chat",
        title=f"{cefr_tok} 阶段自由生活对话",
        subtitle="围绕日常作息、咖啡点单、兴趣与工作轻松开口",
        badge="自由对话",
        scenario_prompt=(
            f"Have a warm, natural {cefr}-appropriate daily chat and subtly invite use of: "
            f"{', '.join(focus_words[:6])}."
        ),
        target_words=focus_words,
        cefr_level=cefr,
    )

    return [s1, s2, s3, s4]


def _load_media_context(conn, media_id: int) -> tuple[str, list[str], str, str]:
    m_row = conn.execute("SELECT * FROM media_items WHERE id = ? AND archived_at IS NULL", (media_id,)).fetchone()
    if m_row is None:
        return "", [], "", ""
    try:
        m_words = json.loads(m_row["target_words_json"] or "[]")
    except Exception:
        m_words = []
    sub_rows = conn.execute(
        "SELECT text FROM subtitles WHERE media_id = ? ORDER BY seq_index ASC LIMIT 6",
        (media_id,),
    ).fetchall()
    excerpt = " ".join(r["text"] for r in sub_rows if r["text"])
    return (
        str(m_row["title"] or ""),
        [str(w) for w in m_words if w],
        excerpt,
        str(m_row["cefr_level"] or ""),
    )


def _add_reply(conn, session_id, text, speed):
    msg_id = conn.execute(
        "INSERT INTO chat_messages(session_id, role, content) VALUES (?, 'assistant', ?)",
        (session_id, text),
    ).lastrowid
    # Use the authenticated learner's own message. No conversation text in the URL.
    rate = max(0.7, min(1.35, speed))
    url = f"/api/chat/messages/{msg_id}/audio?speed={rate:.2f}"
    conn.execute("UPDATE chat_messages SET audio_url=? WHERE id=?", (url, msg_id))
    return msg_id


@router.get("/messages/{message_id}/audio")
async def message_audio(message_id: int, speed: float = 1.0):
    with db_session() as conn:
        row = conn.execute(
            "SELECT content, audio_url FROM chat_messages WHERE id=? AND role='assistant'", (message_id,)
        ).fetchone()
    if not row or not 0.7 <= speed <= 1.35 or row["audio_url"] != f"/api/chat/messages/{message_id}/audio?speed={speed:.2f}":
        raise HTTPException(404, "没有找到这段外教语音。")
    try:
        path, media = await synthesize_speech(row["content"], speed=round(speed, 2))
    except Exception as exc:
        raise HTTPException(503, "暂时无法播放，请稍后重试。") from exc
    return FileResponse(path, media_type=media, headers={"Cache-Control": "private, no-store"})


_speaking_tasks = set()


def _pre_speak(text, speed):
    # Overlap local synthesis with the rest of the model response. Playback
    # joins the same pending task via the account-specific cache path.
    task = asyncio.create_task(synthesize_speech(text, speed=speed, local_only=True))
    _speaking_tasks.add(task)
    def finished(done):
        _speaking_tasks.discard(done)
        if not done.cancelled():
            done.exception()
    task.add_done_callback(finished)


@router.get("/scenarios", response_model=SpeakingScenariosResponse)
def get_speaking_scenarios() -> SpeakingScenariosResponse:
    """Return textbook/unit-aligned speaking scenarios and recommended voice speed."""
    with db_session() as conn:
        ctx = get_active_learning_context(conn)
        scenarios = _build_scenarios_for_ctx(conn, ctx)
    return SpeakingScenariosResponse(
        wordbook_id=ctx["wordbook_id"],
        wordbook_name=ctx["wordbook_name"],
        cefr_level=ctx["cefr_level"],
        current_unit_index=ctx["current_unit_index"],
        recommended_tts_speed=ctx["recommended_tts_speed"],
        unit_words=ctx["unit_words"][:8] or ctx["today_focus_words"][:8],
        scenarios=scenarios,
    )


@router.post("/session/start", response_model=ChatSessionOut)
async def start_chat_session(payload: ChatSessionStartRequest | None = None) -> ChatSessionOut:
    """Create a curriculum-synced AI speaking session (zero external LLM on startup)."""
    with db_session() as conn:
        ctx = get_active_learning_context(conn)
        scenarios = _build_scenarios_for_ctx(conn, ctx)
        wb_id = ctx["wordbook_id"]
        wb_name = ctx["wordbook_name"]
        unit_idx = ctx["current_unit_index"]
        cefr = ctx["cefr_level"]

        source_media_id = payload.source_media_id if payload else None
        media_title, media_words, media_excerpt, media_cefr = (
            _load_media_context(conn, source_media_id) if source_media_id else ("", [], "", "")
        )
        if media_cefr:
            cefr = media_cefr
            linked = conn.execute("""SELECT m.unit_index,w.id,w.name FROM media_items m
                                      JOIN wordbooks w ON w.id=m.wordbook_id WHERE m.id=?""",
                                  (source_media_id,)).fetchone()
            if linked and linked["unit_index"]:
                wb_id, wb_name, unit_idx = linked["id"], linked["name"], linked["unit_index"]
                ctx = get_active_learning_context(conn, wb_id, unit_idx)

        if source_media_id and not media_title:
            raise HTTPException(404, "课程不存在或已归档。")
        chosen = next((s for s in scenarios if payload and s.id == payload.scenario_id), scenarios[0])
        selected_words = media_words if source_media_id else chosen.target_words
        target_words = list(dict.fromkeys(w for w in selected_words if w))[:8] or ctx["unit_words"][:8]
        default_scenario = chosen
        scenario_title = (
            (payload.scenario_title or "").strip() if payload and payload.scenario_title else ""
        ) or (f"精听联动：{media_title}" if media_title else "") or (
            default_scenario.title if default_scenario else "Daily English Chat"
        )
        scenario_prompt = (
            (payload.scenario_prompt or "").strip() if payload and payload.scenario_prompt else ""
        ) or (
            f"Help the learner retell and discuss the listening lesson '{media_title}' in {cefr} English."
            if media_title
            else (default_scenario.scenario_prompt if default_scenario else "")
        )
        topic = (payload.topic.strip() if payload and payload.topic else "") or scenario_title

        media_rows = conn.execute(
            "SELECT title FROM media_items WHERE archived_at IS NULL ORDER BY id DESC LIMIT 3"
        ).fetchall()
        listening_topics = [r["title"] for r in media_rows]

    tts_speed = float(payload.tts_speed) if (payload and payload.tts_speed) else cefr_to_tts_speed(cefr)
    spoken_title = re.sub(r"^\[[^]]+\]\s*|^\d+ 册 · L\d+\s*", "", media_title).strip()
    if media_title and (not spoken_title or not spoken_title.isascii()):
        spoken_title = "today's lesson"
    opening, hint_en = build_stage_opening(
        cefr_level=cefr,
        wordbook_name=wb_name,
        unit_index=unit_idx,
        scenario_title=scenario_title,
        target_words=target_words,
        source_lesson_title=spoken_title,
        source_lesson_excerpt=media_excerpt,
    )
    if wb_id.startswith("ncebook_") and (source_media_id or not payload or not payload.scenario_title):
        from services.nce import catalog
        lesson=catalog()["items"].get(f"{wb_id.split('_')[-1]}-{unit_idx:03d}")
        if lesson:
            opening=lesson["source"]["question"]
            hint_en="I think ..." if not lesson["drill"] else "Let me try another example."
            scenario_prompt+=f" Ask about this text, correct one error at a time, then change one detail and ask again. Focus: {lesson['focus']}. Teacher reference (do not reveal before the learner tries): {lesson['source']['answer']}"

    with db_session() as conn:
        session_id = conn.execute("""
            INSERT INTO chat_sessions(topic,target_words_json,wordbook_id,unit_index,cefr_level,
                                      scenario_title,scenario_prompt,source_media_id,hint_en)
            VALUES (?,?,?,?,?,?,?,?,?)
        """, (topic,json.dumps(target_words, ensure_ascii=False),wb_id,unit_idx,cefr,
              scenario_title,scenario_prompt,source_media_id,hint_en)).lastrowid
        _add_reply(conn, session_id, opening, tts_speed)
        session_row = conn.execute("SELECT * FROM chat_sessions WHERE id = ?", (session_id,)).fetchone()
        msg_rows = conn.execute(
            "SELECT * FROM chat_messages WHERE session_id = ? ORDER BY id ASC",
            (session_id,),
        ).fetchall()

    return ChatSessionOut(
        id=session_row["id"],
        topic=session_row["topic"],
        target_words=target_words,
        listening_topics=listening_topics,
        used_target_words=[],
        wordbook_id=wb_id,
        wordbook_name=wb_name,
        unit_index=unit_idx,
        cefr_level=cefr,
        scenario_title=scenario_title,
        source_media_id=source_media_id,
        recommended_tts_speed=tts_speed,
        hint_en=hint_en,
        created_at=session_row["created_at"],
        messages=[_row_to_msg(m) for m in msg_rows],
    )


def _session_row_to_out(conn, r, listening_topics: list[str] | None = None) -> ChatSessionOut:
    try:
        target_words = json.loads(r["target_words_json"] or "[]")
    except Exception:
        target_words = []
    msg_rows = conn.execute(
        "SELECT * FROM chat_messages WHERE session_id = ? ORDER BY id ASC",
        (r["id"],),
    ).fetchall()
    msg_dicts = [{"role": m["role"], "content": m["content"]} for m in msg_rows]
    wb_id = (r["wordbook_id"] or "") if "wordbook_id" in r.keys() else ""
    wb_name = ""
    if wb_id:
        wb_row = conn.execute("SELECT name FROM wordbooks WHERE id = ?", (wb_id,)).fetchone()
        if wb_row:
            wb_name = wb_row["name"]
    cefr = (r["cefr_level"] or "A1") if "cefr_level" in r.keys() else "A1"

    return ChatSessionOut(
        id=r["id"],
        topic=r["topic"],
        target_words=target_words,
        listening_topics=listening_topics or [],
        used_target_words=_detect_used_words(msg_dicts, target_words),
        wordbook_id=wb_id,
        wordbook_name=wb_name,
        unit_index=int(r["unit_index"] or 0) if "unit_index" in r.keys() else 0,
        cefr_level=cefr,
        scenario_title=(r["scenario_title"] or r["topic"]) if "scenario_title" in r.keys() else r["topic"],
        source_media_id=r["source_media_id"] if "source_media_id" in r.keys() else None,
        recommended_tts_speed=cefr_to_tts_speed(cefr),
        hint_en=r["hint_en"] or "",
        created_at=r["created_at"],
        messages=[_row_to_msg(m) for m in msg_rows],
    )


@router.get("/sessions", response_model=list[ChatSessionOut])
def list_sessions() -> list[ChatSessionOut]:
    """List recent speaking sessions."""
    with db_session() as conn:
        rows = conn.execute("SELECT * FROM chat_sessions ORDER BY id DESC LIMIT 20").fetchall()
        return [_session_row_to_out(conn, r) for r in rows]


@router.get("/session/{session_id}", response_model=ChatSessionOut)
def get_session(session_id: int) -> ChatSessionOut:
    """Get a single speaking session with full message history."""
    with db_session() as conn:
        row = conn.execute("SELECT * FROM chat_sessions WHERE id = ?", (session_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Chat session not found")
        media_rows = conn.execute("SELECT title FROM media_items WHERE archived_at IS NULL ORDER BY id DESC LIMIT 3").fetchall()
        listening_topics = [r["title"] for r in media_rows]
        return _session_row_to_out(conn, row, listening_topics=listening_topics)


async def _process_turn(
    session_id: int,
    user_text: str,
    tts_speed_override: float | None = None,
    preview=None,
) -> ChatTurnResponse:
    with db_session() as conn:
        session_row = conn.execute("SELECT * FROM chat_sessions WHERE id = ?", (session_id,)).fetchone()
        if session_row is None:
            raise HTTPException(status_code=404, detail="Chat session not found")

        ctx = get_active_learning_context(
            conn,
            wordbook_override=(session_row["wordbook_id"] or None) if "wordbook_id" in session_row.keys() else None,
            unit_override=(int(session_row["unit_index"] or 0) or None) if "unit_index" in session_row.keys() else None,
        )
        cefr = (
            (session_row["cefr_level"] or "").strip()
            if "cefr_level" in session_row.keys()
            else ""
        ) or ctx["cefr_level"]
        scenario_title = (
            (session_row["scenario_title"] or session_row["topic"])
            if "scenario_title" in session_row.keys()
            else session_row["topic"]
        )
        scenario_prompt = (
            (session_row["scenario_prompt"] or "")
            if "scenario_prompt" in session_row.keys()
            else ""
        )
        source_media_id = session_row["source_media_id"] if "source_media_id" in session_row.keys() else None
        _, _, source_excerpt, _ = (
            _load_media_context(conn, int(source_media_id)) if source_media_id else ("", [], "", "")
        )

        media_rows = conn.execute("SELECT title FROM media_items WHERE archived_at IS NULL ORDER BY id DESC LIMIT 3").fetchall()
        listening_topics = [r["title"] for r in media_rows]

        try:
            target_words = json.loads(session_row["target_words_json"] or "[]")
        except Exception:
            target_words = []

        hist_rows = conn.execute(
            "SELECT role, content FROM chat_messages WHERE session_id = ? ORDER BY id DESC LIMIT 8",
            (session_id,),
        ).fetchall()
        history = [{"role": r["role"], "content": r["content"]} for r in reversed(hist_rows)]

    eff_speed = min(tts_speed_override, 1.35) if tts_speed_override and tts_speed_override >= 0.7 else cefr_to_tts_speed(cefr)

    def early_reply(text):
        preview(text)
        _pre_speak(text, eff_speed)

    try:
        llm_result = await generate_speaking_reply(
            history=history,
            user_text=user_text,
            target_words=target_words,
            listening_topics=listening_topics or [session_row["topic"]],
            cefr_level=cefr,
            scenario_title=scenario_title,
            scenario_prompt=scenario_prompt,
            wordbook_name=ctx["wordbook_name"],
            unit_index=ctx["current_unit_index"],
            source_lesson_excerpt=source_excerpt,
            on_reply=early_reply if preview else None,
        )
    except LLMUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    reply_text = llm_result["reply"]
    hint_en = llm_result.get("hint_en", "")
    fb = llm_result["feedback"]
    rewrite_display = fb["rewrite"]
    if fb.get("tip_zh"):
        rewrite_display = f"{fb['rewrite']}\n💡 {fb['tip_zh']}"

    with db_session() as conn:
        u_cur = conn.execute(
            """
            INSERT INTO chat_messages (session_id, role, content, feedback_score, feedback_rewrite)
            VALUES (?, 'user', ?, ?, ?)
            """,
            (session_id, user_text, fb["score"], rewrite_display),
        )
        assistant_id = _add_reply(conn, session_id, reply_text, eff_speed)
        conn.execute("UPDATE chat_sessions SET hint_en=? WHERE id=?", (hint_en,session_id))
        increment_daily_log(conn, "speaking_turns", 1)
        u_row = conn.execute("SELECT * FROM chat_messages WHERE id = ?", (u_cur.lastrowid,)).fetchone()
        a_row = conn.execute("SELECT * FROM chat_messages WHERE id = ?", (assistant_id,)).fetchone()
        all_msgs = conn.execute(
            "SELECT role, content FROM chat_messages WHERE session_id = ? AND role='user' ORDER BY id ASC",
            (session_id,),
        ).fetchall()
        used = _detect_used_words(
            [{"role": m["role"], "content": m["content"]} for m in all_msgs],
            target_words,
        )

    return ChatTurnResponse(
        user_message=_row_to_msg(u_row),
        assistant_message=_row_to_msg(a_row),
        used_target_words=used,
        hint_en=hint_en,
    )


async def _deliver(request, session_id, text, speed):
    if "application/x-ndjson" not in request.headers.get("accept", ""):
        return await _process_turn(session_id, text, speed)

    async def events():
        def line(event):
            return json.dumps(event, ensure_ascii=False) + "\n"

        yield line({"heard": text})
        updates = asyncio.Queue()

        async def finish():
            try:
                result = await _process_turn(session_id, text, speed, lambda reply: updates.put_nowait({"reply": reply}))
                updates.put_nowait({"result": result.model_dump(mode="json")})
            except HTTPException as exc:
                updates.put_nowait({"error": exc.detail})
            except Exception:
                updates.put_nowait({"error": "外教回复中断，请检查对话记录后再试。"})

        task = asyncio.create_task(finish())
        try:
            while True:
                event = await updates.get()
                yield line(event)
                if "result" in event or "error" in event:
                    return
        finally:
            if not task.done():
                task.cancel()
            await asyncio.gather(task, return_exceptions=True)

    return StreamingResponse(events(), media_type="application/x-ndjson", headers={"Cache-Control":"no-store, no-transform"})


@router.post("/voice-turn", response_model=ChatTurnResponse)
async def voice_turn(
    request: Request,
    session_id: int = Form(...),
    audio: UploadFile = File(...),
    tts_speed: float = Form(default=0.0),
) -> ChatTurnResponse:
    """Transcribe user speech with Faster-Whisper, generate AI reply + feedback, and synthesize TTS."""
    segments, _ = await asyncio.to_thread(transcribe_audio, audio.file, "en")
    user_text = " ".join(seg["text"] for seg in segments).strip()
    if not user_text:
        raise HTTPException(status_code=400, detail="没有识别到清晰英语语音，请靠近麦克风重试。")

    return await _deliver(request, session_id, user_text, tts_speed if tts_speed > 0 else None)


@router.post("/text-turn", response_model=ChatTurnResponse)
async def text_turn(payload: TextTurnRequest, request: Request) -> ChatTurnResponse:
    """Text-based fallback turn for silent environments or verification."""
    clean_text = payload.text.strip()
    if not clean_text:
        raise HTTPException(status_code=400, detail="Text cannot be empty")
    return await _deliver(request, payload.session_id, clean_text, payload.tts_speed)
