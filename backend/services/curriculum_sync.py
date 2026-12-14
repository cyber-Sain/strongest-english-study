"""Shared curriculum alignment helpers across Vocab, Listening, and AI Speaking Coach."""

import sqlite3

from database import get_learning_settings

_CEFR_RANK = {
    "A1": 1,
    "A2": 2,
    "B1": 3,
    "B2": 4,
    "C1": 5,
    "C2": 6,
}

_CEFR_SPEED = {
    "A1": 0.88,
    "A2": 0.95,
    "B1": 1.0,
    "B2": 1.05,
    "C1": 1.05,
    "C2": 1.05,
}


def primary_cefr_token(level: str) -> str:
    """Normalize compound CEFR labels like 'B1-B2' or 'A2+' to primary token ('B1', 'A2')."""
    raw = (level or "").strip().upper()
    for code in ("A1", "A2", "B1", "B2", "C1", "C2"):
        if raw.startswith(code):
            return code
    for code in ("A1", "A2", "B1", "B2", "C1", "C2"):
        if code in raw:
            return code
    return "A1"


def cefr_to_rank(level: str) -> int:
    """Return numeric progression order (A1=1 .. C2=6)."""
    return _CEFR_RANK.get(primary_cefr_token(level), 1)


def cefr_to_tts_speed(level: str) -> float:
    """Return stage-calibrated TTS speaking speed for a CEFR level."""
    return _CEFR_SPEED.get(primary_cefr_token(level), 0.95)


def get_active_learning_context(
    conn: sqlite3.Connection,
    wordbook_override: str | None = None,
    unit_override: int | None = None,
) -> dict:
    """Resolve the learner's active textbook, CEFR level, current unit, and target words."""
    settings_map = get_learning_settings(conn)
    wordbook_id = (wordbook_override or "").strip() or settings_map.get("active_wordbook_id", "nce_1")
    wb_row = conn.execute(
        "SELECT id, name, cefr_level, stage_order, unit_size FROM study_books WHERE id = ?",
        (wordbook_id,),
    ).fetchone()
    if wb_row is None:
        wb_row = conn.execute(
            "SELECT id, name, cefr_level, stage_order, unit_size FROM study_books ORDER BY stage_order DESC, id ASC LIMIT 1"
        ).fetchone()
    if wb_row is None:
        return {
            "wordbook_id": "nce_1",
            "wordbook_name": "我的课程",
            "cefr_level": "A1",
            "stage_order": 1,
            "current_unit_index": 1,
            "unit_words": [],
            "today_focus_words": [],
            "recommended_tts_speed": 0.88,
        }

    wordbook_id = wb_row["id"]
    wordbook_name = wb_row["name"]
    cefr_level = wb_row["cefr_level"] or "A1"
    if cefr_level.upper() == "ALL":
        cefr_level = "A2"
    stage_order = int(wb_row["stage_order"] or 0)

    requested_unit = unit_override if unit_override is not None else int(
        settings_map.get("active_unit_index", "0") or 0
    )
    if requested_unit > 0:
        current_unit_index = requested_unit
    else:
        unseen_row = conn.execute(
            """
            SELECT MIN(wbw.unit_index) AS min_unit
            FROM unit_words wbw
            JOIN words w ON w.id = wbw.word_id
            WHERE wbw.wordbook_id = ?
              AND w.last_reviewed_at IS NULL
            """,
            (wordbook_id,),
        ).fetchone()
        if unseen_row and unseen_row["min_unit"]:
            current_unit_index = int(unseen_row["min_unit"])
        else:
            max_row = conn.execute(
                "SELECT COALESCE(MAX(unit_index), 1) AS max_unit FROM unit_words WHERE wordbook_id = ?",
                (wordbook_id,),
            ).fetchone()
            current_unit_index = int(max_row["max_unit"] or 1) if max_row else 1

    unit_rows = conn.execute(
        """
        SELECT w.word
        FROM unit_words wbw
        JOIN words w ON w.id = wbw.word_id
        WHERE wbw.wordbook_id = ? AND wbw.unit_index = ?
        ORDER BY wbw.order_index ASC
        """,
        (wordbook_id, current_unit_index),
    ).fetchall()
    unit_words = [r["word"] for r in unit_rows]
    if not unit_words and requested_unit:
        return get_active_learning_context(conn, wordbook_id, 0)

    focus_words: list[str] = []
    # 1. Words reviewed or added today in this active wordbook
    today_rows = conn.execute(
        """
        SELECT w.word
        FROM words w
        JOIN unit_words wbw ON wbw.word_id = w.id AND wbw.wordbook_id = ?
        WHERE wbw.unit_index = ? AND date(w.last_reviewed_at, 'localtime') = date('now','localtime')
        ORDER BY COALESCE(w.last_reviewed_at, w.created_at) DESC
        LIMIT 8
        """,
        (wordbook_id, current_unit_index),
    ).fetchall()
    for r in today_rows:
        if r["word"] not in focus_words:
            focus_words.append(r["word"])

    # 2. Due review words in the current unit
    if len(focus_words) < 8:
        due_rows = conn.execute(
            """
            SELECT w.word
            FROM unit_words wbw
            JOIN words w ON w.id = wbw.word_id
            WHERE wbw.wordbook_id = ? AND wbw.unit_index = ?
              AND w.last_reviewed_at IS NOT NULL AND datetime(w.due_date)<=datetime('now')
            ORDER BY w.due_date ASC
            LIMIT 8
            """,
            (wordbook_id, current_unit_index),
        ).fetchall()
        for r in due_rows:
            if r["word"] not in focus_words and len(focus_words) < 8:
                focus_words.append(r["word"])

    # 3. Fill remaining slots with current unit words
    for w in unit_words:
        if w not in focus_words and len(focus_words) < 8:
            focus_words.append(w)

    return {
        "wordbook_id": wordbook_id,
        "wordbook_name": wordbook_name,
        "cefr_level": cefr_level,
        "stage_order": stage_order,
        "current_unit_index": current_unit_index,
        "unit_words": unit_words,
        "today_focus_words": focus_words,
        "recommended_tts_speed": cefr_to_tts_speed(cefr_level),
    }
