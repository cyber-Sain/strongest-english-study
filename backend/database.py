"""SQLite connection management, schema initialization, and course installation."""

import json
import sqlite3
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from typing import Iterator

from config import settings
import learner_scope


SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS words (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    word TEXT UNIQUE NOT NULL,
    phonetic TEXT DEFAULT '',
    meaning TEXT NOT NULL,
    example_sentence TEXT DEFAULT '',
    source TEXT DEFAULT 'ngsl',
    detail_json TEXT DEFAULT '',
    enriched_at DATETIME,
    fsrs_card_json TEXT,
    due_date DATETIME DEFAULT CURRENT_TIMESTAMP,
    last_reviewed_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS review_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    word_id INTEGER NOT NULL,
    word TEXT NOT NULL,
    rating INTEGER NOT NULL,
    is_new INTEGER DEFAULT 0,
    date_str TEXT NOT NULL,
    reviewed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (word_id) REFERENCES words(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_review_events_date ON review_events(date_str);
CREATE INDEX IF NOT EXISTS idx_review_events_word ON review_events(word_id);

CREATE TABLE IF NOT EXISTS legacy_review_evidence (
    word_id INTEGER NOT NULL,
    date_str TEXT NOT NULL,
    reviewed_at TEXT NOT NULL,
    PRIMARY KEY (word_id, date_str)
);
CREATE INDEX IF NOT EXISTS idx_events_daily ON review_events(date_str, is_new, word_id);

CREATE TABLE IF NOT EXISTS media_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    file_path TEXT NOT NULL,
    media_type TEXT DEFAULT 'audio',
    duration_sec REAL DEFAULT 0,
    wordbook_id TEXT DEFAULT '',
    unit_index INTEGER DEFAULT 0,
    cefr_level TEXT DEFAULT 'A1',
    category TEXT DEFAULT '',
    source_tag TEXT DEFAULT '',
    source_url TEXT DEFAULT '',
    description TEXT DEFAULT '',
    target_words_json TEXT DEFAULT '[]',
    grammar_notes_json TEXT DEFAULT '[]',
    wpm INTEGER DEFAULT 0,
    training_track TEXT DEFAULT 'context',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS shadow_attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    media_id INTEGER NOT NULL,
    seq_index INTEGER NOT NULL,
    target_text TEXT NOT NULL,
    spoken_text TEXT DEFAULT '',
    overall_score INTEGER DEFAULT 0,
    accuracy_score INTEGER DEFAULT 0,
    clarity_score INTEGER DEFAULT 0,
    completeness_score INTEGER DEFAULT 0,
    fluency_score INTEGER DEFAULT 0,
    detail_json TEXT DEFAULT '{}',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (media_id) REFERENCES media_items(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_shadow_media_seq ON shadow_attempts(media_id, seq_index);

CREATE TABLE IF NOT EXISTS subtitles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    media_id INTEGER NOT NULL,
    seq_index INTEGER NOT NULL,
    start_time REAL NOT NULL,
    end_time REAL NOT NULL,
    text TEXT NOT NULL,
    zh_text TEXT DEFAULT '',
    FOREIGN KEY (media_id) REFERENCES media_items(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_subtitle_line ON subtitles(media_id, seq_index);

CREATE TABLE IF NOT EXISTS chat_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    topic TEXT DEFAULT 'Daily Chat',
    target_words_json TEXT DEFAULT '[]',
    wordbook_id TEXT DEFAULT '',
    unit_index INTEGER DEFAULT 0,
    cefr_level TEXT DEFAULT 'A1',
    scenario_title TEXT DEFAULT '',
    scenario_prompt TEXT DEFAULT '',
    source_media_id INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    audio_url TEXT DEFAULT '',
    feedback_score INTEGER,
    feedback_rewrite TEXT DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (session_id) REFERENCES chat_sessions(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS daily_logs (
    date_str TEXT PRIMARY KEY,
    vocab_seconds INTEGER DEFAULT 0,
    listening_seconds INTEGER DEFAULT 0,
    speaking_seconds INTEGER DEFAULT 0,
    words_reviewed INTEGER DEFAULT 0,
    checked_in INTEGER DEFAULT 0,
    checked_in_at DATETIME,
    note TEXT DEFAULT '',
    new_words_learned INTEGER DEFAULT 0,
    speaking_turns INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS wordbooks (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    subtitle TEXT DEFAULT '',
    category TEXT DEFAULT 'nce',
    cefr_level TEXT DEFAULT 'A1',
    stage_order INTEGER DEFAULT 0,
    unit_size INTEGER DEFAULT 20,
    description TEXT DEFAULT '',
    is_builtin INTEGER DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS wordbook_words (
    wordbook_id TEXT NOT NULL,
    word_id INTEGER NOT NULL,
    unit_index INTEGER DEFAULT 1,
    order_index INTEGER DEFAULT 0,
    PRIMARY KEY (wordbook_id, word_id),
    FOREIGN KEY (wordbook_id) REFERENCES wordbooks(id) ON DELETE CASCADE,
    FOREIGN KEY (word_id) REFERENCES words(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_wbw_book_unit ON wordbook_words(wordbook_id, unit_index, order_index);

CREATE TABLE IF NOT EXISTS learning_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
"""


def get_connection() -> sqlite3.Connection:
    """Create a configured SQLite connection with foreign keys enabled."""
    learner_scope.db_path(settings).parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(learner_scope.db_path(settings)), timeout=30.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA busy_timeout = 30000")
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    return conn


@contextmanager
def db_session() -> Iterator[sqlite3.Connection]:
    """Context manager committing on success and rolling back on error."""
    conn = get_connection()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def today_date_str() -> str:
    """Return local YYYY-MM-DD date string for daily check-in tracking."""
    return datetime.now().strftime("%Y-%m-%d")


def ensure_today_log(conn: sqlite3.Connection) -> sqlite3.Row:
    """Ensure today's daily_logs row exists and return it."""
    date_str = today_date_str()
    row = conn.execute("SELECT * FROM daily_logs WHERE date_str = ?", (date_str,)).fetchone()
    if row is not None:
        return row
    conn.execute("INSERT OR IGNORE INTO daily_logs (date_str) VALUES (?)", (date_str,))
    return conn.execute("SELECT * FROM daily_logs WHERE date_str = ?", (date_str,)).fetchone()


def _ensure_column(conn: sqlite3.Connection, table: str, column: str, col_def: str) -> None:
    """Idempotently add a column to an existing SQLite table if missing."""
    cols = {row["name"] for row in conn.execute(f"PRAGMA table_info({table})").fetchall()}
    if column not in cols:
        conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {col_def}")


def _snapshot_legacy_reviews(conn: sqlite3.Connection) -> None:
    """Preserve only the last known historic timestamp. Never guess a grade or a first review."""
    conn.execute("""
        INSERT OR IGNORE INTO legacy_review_evidence(word_id, date_str, reviewed_at)
        SELECT id, date(last_reviewed_at,'localtime'), last_reviewed_at FROM words w
        WHERE last_reviewed_at IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM review_events e WHERE e.word_id=w.id
                          AND e.date_str=date(w.last_reviewed_at,'localtime'))
    """)


def daily_reviews(conn, day: str) -> int:
    # One ordinary review submission consumes one slot. New cards have a separate budget.
    return conn.execute("SELECT count(*) FROM review_events WHERE date_str=? AND is_new=0", (day,)).fetchone()[0]


def compute_checkin_streaks(conn: sqlite3.Connection) -> tuple[int, int, int]:
    """Compute (current_streak, longest_streak, total_checkin_days) from checked_in daily_logs."""
    rows = conn.execute(
        "SELECT date_str FROM daily_logs WHERE COALESCE(checked_in, 0) = 1 ORDER BY date_str ASC"
    ).fetchall()
    parsed_dates: list[date] = []
    for r in rows:
        try:
            parsed_dates.append(date.fromisoformat(r["date_str"]))
        except ValueError:
            continue

    if not parsed_dates:
        return 0, 0, 0

    unique_dates = sorted(set(parsed_dates))
    total_days = len(unique_dates)

    # Longest consecutive streak
    longest = 1
    run = 1
    for i in range(1, len(unique_dates)):
        if unique_dates[i] - unique_dates[i - 1] == timedelta(days=1):
            run += 1
            if run > longest:
                longest = run
        else:
            run = 1

    # Current streak ending today or yesterday
    date_set = set(unique_dates)
    today = date.fromisoformat(today_date_str())
    anchor = today if today in date_set else (today - timedelta(days=1) if (today - timedelta(days=1)) in date_set else None)
    current = 0
    if anchor is not None:
        cursor = anchor
        while cursor in date_set:
            current += 1
            cursor -= timedelta(days=1)

    return current, longest, total_days


def increment_daily_log(conn: sqlite3.Connection, field: str, delta: int) -> None:
    """Safely increment one numeric counter on today's daily_logs row."""
    allowed = {
        "vocab_seconds",
        "listening_seconds",
        "speaking_seconds",
        "words_reviewed",
        "new_words_learned",
        "speaking_turns",
    }
    if field not in allowed:
        raise ValueError(f"Unsupported daily_logs field: {field}")
    ensure_today_log(conn)
    conn.execute(
        f"UPDATE daily_logs SET {field} = MAX(0, COALESCE({field}, 0) + ?) WHERE date_str = ?",
        (int(delta), today_date_str()),
    )


DEFAULT_LEARNING_SETTINGS: dict[str, str] = {
    "active_wordbook_id": "my_notebook",
    "daily_new_limit": "15",
    "daily_review_limit": "60",
    "active_unit_index": "0",
}

def classify_fsrs_mastery(fsrs_card_json: str | None, last_reviewed_at: str | None) -> str:
    """Classify a word into unseen / learning / familiar / mastered based on FSRS stability."""
    if not last_reviewed_at:
        return "unseen"
    if not fsrs_card_json:
        return "learning"
    try:
        data = json.loads(fsrs_card_json)
        stability = float(data.get("stability") or 0.0)
    except Exception:
        stability = 0.0
    if stability >= 21.0:
        return "mastered"
    if stability >= 7.0:
        return "familiar"
    return "learning"


def get_learning_settings(conn: sqlite3.Connection) -> dict[str, str]:
    """Return all learning_settings merged with defaults."""
    result = dict(DEFAULT_LEARNING_SETTINGS)
    rows = conn.execute("SELECT key, value FROM learning_settings").fetchall()
    for r in rows:
        result[r["key"]] = r["value"]
    return result


def set_learning_setting(conn: sqlite3.Connection, key: str, value: str) -> None:
    """Upsert one learning setting."""
    conn.execute(
        """
        INSERT INTO learning_settings (key, value)
        VALUES (?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
        """,
        (key, str(value)),
    )


def add_to_notebook(conn, word_id: int) -> bool:
    """Membership is independent of dictionary provenance and FSRS state."""
    cur = conn.execute("""
        INSERT OR IGNORE INTO wordbook_words(wordbook_id,word_id,unit_index,order_index)
        SELECT 'my_notebook', ?, 1 + pos / 20, pos
        FROM (SELECT COALESCE(MAX(order_index),-1)+1 pos
              FROM wordbook_words WHERE wordbook_id='my_notebook')
    """, (word_id,))
    return cur.rowcount > 0


def init_db(*, seed_only: bool = False) -> None:
    """Create directories, initialize SQLite schema, and seed starter data."""
    settings.data_dir.mkdir(parents=True, exist_ok=True)
    learner_scope.media_dir(settings).mkdir(parents=True, exist_ok=True)
    learner_scope.audio_dir(settings).mkdir(parents=True, exist_ok=True)
    settings.models_dir.mkdir(parents=True, exist_ok=True)

    with db_session() as conn:
        from services import lesson_catalog
        conn.executescript(SCHEMA_SQL + lesson_catalog.SCHEMA)
        _ensure_column(conn, "words", "detail_json", "TEXT DEFAULT ''")
        _ensure_column(conn, "words", "enriched_at", "DATETIME")
        _ensure_column(conn, "daily_logs", "checked_in", "INTEGER DEFAULT 0")
        _ensure_column(conn, "daily_logs", "checked_in_at", "DATETIME")
        _ensure_column(conn, "daily_logs", "note", "TEXT DEFAULT ''")
        _ensure_column(conn, "daily_logs", "new_words_learned", "INTEGER DEFAULT 0")
        _ensure_column(conn, "daily_logs", "speaking_turns", "INTEGER DEFAULT 0")
        _ensure_column(conn, "media_items", "wordbook_id", "TEXT DEFAULT ''")
        _ensure_column(conn, "media_items", "unit_index", "INTEGER DEFAULT 0")
        _ensure_column(conn, "media_items", "cefr_level", "TEXT DEFAULT 'A1'")
        _ensure_column(conn, "media_items", "category", "TEXT DEFAULT ''")
        _ensure_column(conn, "media_items", "source_tag", "TEXT DEFAULT ''")
        _ensure_column(conn, "media_items", "source_url", "TEXT DEFAULT ''")
        _ensure_column(conn, "media_items", "description", "TEXT DEFAULT ''")
        _ensure_column(conn, "media_items", "target_words_json", "TEXT DEFAULT '[]'")
        _ensure_column(conn, "media_items", "grammar_notes_json", "TEXT DEFAULT '[]'")
        _ensure_column(conn, "media_items", "wpm", "INTEGER DEFAULT 0")
        _ensure_column(conn, "media_items", "training_track", "TEXT DEFAULT 'context'")
        _ensure_column(conn, "subtitles", "zh_text", "TEXT DEFAULT ''")
        _ensure_column(conn, "chat_sessions", "wordbook_id", "TEXT DEFAULT ''")
        _ensure_column(conn, "chat_sessions", "unit_index", "INTEGER DEFAULT 0")
        _ensure_column(conn, "chat_sessions", "cefr_level", "TEXT DEFAULT 'A1'")
        _ensure_column(conn, "chat_sessions", "scenario_title", "TEXT DEFAULT ''")
        _ensure_column(conn, "chat_sessions", "scenario_prompt", "TEXT DEFAULT ''")
        _ensure_column(conn, "chat_sessions", "source_media_id", "INTEGER")
        if not seed_only:
            ensure_today_log(conn)
        _ensure_column(conn, "daily_logs", "bonus_new", "INTEGER DEFAULT 0")
        _ensure_column(conn, "media_items", "archived_at", "DATETIME")
        _ensure_column(conn, "chat_sessions", "hint_en", "TEXT DEFAULT ''")
        _snapshot_legacy_reviews(conn)
        bundle=settings.course_dir / "catalog.json"
        if bundle.is_file():
            conn.execute("INSERT OR IGNORE INTO wordbooks(id,name,category,cefr_level) VALUES ('my_notebook','我的生词本','custom','ALL')")
            for key, value in DEFAULT_LEARNING_SETTINGS.items():
                conn.execute("INSERT OR IGNORE INTO learning_settings VALUES (?,?)",(key,value))
            lesson_catalog.install(conn,bundle)
        else:
            conn.execute("INSERT OR IGNORE INTO wordbooks(id,name,category,cefr_level) VALUES ('my_notebook','我的生词本','custom','ALL')")
            for key, value in DEFAULT_LEARNING_SETTINGS.items():
                conn.execute("INSERT OR IGNORE INTO learning_settings VALUES (?,?)",(key,value))
