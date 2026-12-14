"""Check-In & Learning Calendar router: streaks, calendar, heatmap, day details, notes, and signing."""

import calendar
from datetime import date, datetime, timedelta
from typing import Optional

from fastapi import APIRouter, HTTPException, Query

from database import (
    compute_checkin_streaks,
    db_session,
    ensure_today_log,
    today_date_str,
)
from models import (
    CheckInCalendarResponse,
    CheckInNoteRequest,
    CheckInSignRequest,
    CheckInSignResponse,
    CheckInSummaryResponse,
    DailyCheckInRecord,
    DailyQuote,
    DayDetailResponse,
    DayReviewedWord,
)

router = APIRouter(prefix="/api/checkin", tags=["checkin"])

DAILY_GOAL_SECONDS = 2100  # 10m vocab + 15m listening + 10m speaking

DAILY_QUOTES: list[dict[str, str]] = [
    {
        "en": "The secret of getting ahead is getting started.",
        "zh": "领先一步的秘诀，就是现在就开始。",
        "author": "Mark Twain",
    },
    {
        "en": "Little by little, one travels far.",
        "zh": "积跬步，以至千里。",
        "author": "J.R.R. Tolkien",
    },
    {
        "en": "Consistency is the true foundation of mastery.",
        "zh": "持续坚持，才是精通一切的基石。",
        "author": "Robin Sharma",
    },
    {
        "en": "A different language is a different vision of life.",
        "zh": "多掌握一门语言，就多拥有一种看待世界的视角。",
        "author": "Federico Fellini",
    },
    {
        "en": "Small daily improvements over time lead to stunning results.",
        "zh": "每天微小的进步，终将汇聚成惊艳的蜕变。",
        "author": "Robin Sharma",
    },
    {
        "en": "Language is the road map of a culture.",
        "zh": "语言是一座通往文化的地图。",
        "author": "Rita Mae Brown",
    },
    {
        "en": "Success is the sum of small efforts, repeated day in and day out.",
        "zh": "成功是日复一日微小努力的总和。",
        "author": "Robert Collier",
    },
    {
        "en": "You don't have to be great to start, but you have to start to be great.",
        "zh": "不必等很厉害才开始，但只有开始才会变得厉害。",
        "author": "Zig Ziglar",
    },
    {
        "en": "Every word you learn is a new brick in your bridge to the world.",
        "zh": "你记住的每一个词，都是通向世界桥梁上的一块砖。",
        "author": "最强英语自习室",
    },
    {
        "en": "Practice makes progress, not perfection.",
        "zh": "练习不是为了完美，而是为了每天都在进步。",
        "author": "Unknown",
    },
    {
        "en": "What we learn with pleasure we never forget.",
        "zh": "带着愉悦学到的东西，我们永远不会忘记。",
        "author": "Alfred Mercier",
    },
    {
        "en": "To have another language is to possess a second soul.",
        "zh": "掌握另一门语言，就等于拥有第二个灵魂。",
        "author": "Charlemagne",
    },
    {
        "en": "Discipline is choosing between what you want now and what you want most.",
        "zh": "自律，是在眼前安逸与长远目标之间做出选择。",
        "author": "Abraham Lincoln",
    },
    {
        "en": "Well begun is half done.",
        "zh": "好的开始是成功的一半。",
        "author": "Aristotle",
    },
    {
        "en": "Learning never exhausts the mind.",
        "zh": "学习永远不会使头脑疲惫。",
        "author": "Leonardo da Vinci",
    },
    {
        "en": "Do something today that your future self will thank you for.",
        "zh": "今天做一件让未来的自己感谢你的事。",
        "author": "Sean Patrick Flanery",
    },
    {
        "en": "Speak a new language so that the world will be a new world.",
        "zh": "说出一种新的语言，世界也会为你焕然一新。",
        "author": "Rumi",
    },
    {
        "en": "Roots hold the tree steady; roots of words hold your memory steady.",
        "zh": "树根让大树稳固，词根让你的记忆牢固。",
        "author": "最强英语自习室",
    },
    {
        "en": "Focus on being productive instead of busy.",
        "zh": "关注真正有效的积累，而不是表面的忙碌。",
        "author": "Tim Ferriss",
    },
    {
        "en": "The expert in anything was once a beginner.",
        "zh": "任何领域的专家，都曾是一个初学者。",
        "author": "Helen Hayes",
    },
]


def _quote_for_date(date_str: str) -> DailyQuote:
    try:
        ordinal = date.fromisoformat(date_str).toordinal()
    except ValueError:
        ordinal = 0
    q = DAILY_QUOTES[ordinal % len(DAILY_QUOTES)]
    return DailyQuote(en=q["en"], zh=q["zh"], author=q["author"])


def _compute_intensity(total_seconds: int, words_reviewed: int, checked_in: bool) -> int:
    if total_seconds == 0 and words_reviewed == 0 and not checked_in:
        return 0
    if total_seconds >= DAILY_GOAL_SECONDS or words_reviewed >= 40:
        return 4
    if total_seconds >= 1200 or words_reviewed >= 25:
        return 3
    if total_seconds >= 600 or words_reviewed >= 10 or checked_in:
        return 2
    return 1


def _row_to_record(date_str: str, row) -> DailyCheckInRecord:
    if row is None:
        return DailyCheckInRecord(date_str=date_str)

    vocab_sec = int(row["vocab_seconds"] or 0)
    listening_sec = int(row["listening_seconds"] or 0)
    speaking_sec = int(row["speaking_seconds"] or 0)
    total_sec = vocab_sec + listening_sec + speaking_sec
    words_rev = int(row["words_reviewed"] or 0)
    new_words = int(row["new_words_learned"] or 0)
    turns = int(row["speaking_turns"] or 0)
    checked_in = bool(row["checked_in"])
    pct = (min(vocab_sec, 600) + min(listening_sec, 900) + min(speaking_sec, 600)) * 100 // DAILY_GOAL_SECONDS

    return DailyCheckInRecord(
        date_str=date_str,
        vocab_seconds=vocab_sec,
        listening_seconds=listening_sec,
        speaking_seconds=speaking_sec,
        total_seconds=total_sec,
        words_reviewed=words_rev,
        new_words_learned=new_words,
        speaking_turns=turns,
        checked_in=checked_in,
        checked_in_at=row["checked_in_at"],
        note=row["note"] or "",
        goal_progress_pct=pct,
        intensity_level=_compute_intensity(total_sec, words_rev, checked_in),
    )


def _validate_date_str(date_str: str) -> date:
    try:
        return date.fromisoformat(date_str)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="日期格式无效，应为 YYYY-MM-DD") from exc


def _build_summary(conn) -> CheckInSummaryResponse:
    today_row = ensure_today_log(conn)
    today_rec = _row_to_record(today_row["date_str"], today_row)
    current_streak, longest_streak, total_checkin_days = compute_checkin_streaks(conn)

    agg = conn.execute(
        """
        SELECT
            COALESCE(SUM(vocab_seconds), 0) AS v_sec,
            COALESCE(SUM(listening_seconds), 0) AS l_sec,
            COALESCE(SUM(speaking_seconds), 0) AS s_sec,
            COALESCE(SUM(words_reviewed), 0) AS w_rev
        FROM daily_logs
        """
    ).fetchone()

    total_v = int(agg["v_sec"])
    total_l = int(agg["l_sec"])
    total_s = int(agg["s_sec"])
    total_all = total_v + total_l + total_s
    total_rev = int(agg["w_rev"])

    total_words = conn.execute("SELECT COUNT(*) FROM study_words").fetchone()[0]
    learned_words = conn.execute(
        "SELECT COUNT(*) FROM study_words WHERE last_reviewed_at IS NOT NULL"
    ).fetchone()[0]
    enriched_words = conn.execute(
        "SELECT COUNT(*) FROM study_words WHERE detail_json IS NOT NULL AND TRIM(detail_json) != ''"
    ).fetchone()[0]

    return CheckInSummaryResponse(
        today=today_rec,
        current_streak=current_streak,
        longest_streak=longest_streak,
        total_checkin_days=total_checkin_days,
        total_study_seconds=total_all,
        total_vocab_seconds=total_v,
        total_listening_seconds=total_l,
        total_speaking_seconds=total_s,
        total_words_reviewed=total_rev,
        learned_words_count=learned_words,
        total_words_count=total_words,
        enriched_words_count=enriched_words,
        daily_quote=_quote_for_date(today_rec.date_str),
    )


@router.get("/summary", response_model=CheckInSummaryResponse)
def get_checkin_summary() -> CheckInSummaryResponse:
    """Return overall check-in streaks, cumulative stats, today's progress, and daily quote."""
    with db_session() as conn:
        return _build_summary(conn)


@router.get("/calendar", response_model=CheckInCalendarResponse)
def get_checkin_calendar(
    year: Optional[int] = Query(default=None, ge=2020, le=2100),
    month: Optional[int] = Query(default=None, ge=1, le=12),
) -> CheckInCalendarResponse:
    """Return month calendar records, 84-day heatmap, and 14-day study trend."""
    today = date.fromisoformat(today_date_str())
    target_year = year or today.year
    target_month = month or today.month

    _, days_in_month = calendar.monthrange(target_year, target_month)
    month_dates = [
        date(target_year, target_month, d).isoformat()
        for d in range(1, days_in_month + 1)
    ]

    heatmap_dates = [(today - timedelta(days=i)).isoformat() for i in range(83, -1, -1)]
    trend_dates = [(today - timedelta(days=i)).isoformat() for i in range(13, -1, -1)]

    all_needed = sorted(set(month_dates + heatmap_dates + trend_dates))
    placeholders = ",".join("?" for _ in all_needed)

    with db_session() as conn:
        ensure_today_log(conn)
        rows = conn.execute(
            f"SELECT * FROM daily_logs WHERE date_str IN ({placeholders})",
            all_needed,
        ).fetchall()
        row_map = {r["date_str"]: r for r in rows}

    return CheckInCalendarResponse(
        year=target_year,
        month=target_month,
        month_days=[_row_to_record(d, row_map.get(d)) for d in month_dates],
        heatmap_days=[_row_to_record(d, row_map.get(d)) for d in heatmap_dates],
        recent_trend=[_row_to_record(d, row_map.get(d)) for d in trend_dates],
    )


@router.get("/day/{date_str}", response_model=DayDetailResponse)
def get_checkin_day_detail(date_str: str) -> DayDetailResponse:
    """Return study stats, note, and reviewed words list for a given YYYY-MM-DD date."""
    _validate_date_str(date_str)
    with db_session() as conn:
        if date_str == today_date_str():
            row = ensure_today_log(conn)
        else:
            row = conn.execute(
                "SELECT * FROM daily_logs WHERE date_str = ?",
                (date_str,),
            ).fetchone()

        record = _row_to_record(date_str, row)

        # Rank first, then deduplicate. Preserve the first-learning flag across re-reviews.
        rows = conn.execute("""
            WITH visits AS (
                SELECT id,word_id,rating,is_new,reviewed_at FROM review_events WHERE date_str=?
                UNION ALL
                SELECT 0,word_id,NULL,0,reviewed_at FROM legacy_review_evidence WHERE date_str=?
            ), ranked AS (
                SELECT *, ROW_NUMBER() OVER(PARTITION BY word_id ORDER BY id DESC) rn,
                       MAX(is_new) OVER(PARTITION BY word_id) first_seen
                FROM visits
            )
            SELECT w.id word_id, w.word, COALESCE(w.phonetic,'') phonetic, w.meaning,
                   r.rating,r.first_seen is_new,r.reviewed_at
            FROM ranked r JOIN words w ON w.id=r.word_id
            WHERE r.rn=1 ORDER BY r.reviewed_at DESC
        """, (date_str,date_str)).fetchall()
        count = conn.execute("SELECT count(*) FROM review_events WHERE date_str=?", (date_str,)).fetchone()[0]
        reviewed_words = [DayReviewedWord(**dict(r)) for r in rows]

    return DayDetailResponse(record=record, reviewed_words=reviewed_words, recorded_events=count)


@router.post("/sign", response_model=CheckInSignResponse)
def sign_checkin(payload: CheckInSignRequest | None = None) -> CheckInSignResponse:
    """Sign today's check-in or retroactively check in a past day that has recorded study activity."""
    today_str = today_date_str()
    target_date_str = (payload.date_str.strip() if payload and payload.date_str else "") or today_str
    target_dt = _validate_date_str(target_date_str)
    today_dt = date.fromisoformat(today_str)

    if target_dt > today_dt:
        raise HTTPException(status_code=400, detail="不能提前给未来的日期打卡哦。")

    now_local_iso = datetime.now().isoformat(timespec="seconds")

    with db_session() as conn:
        if target_date_str == today_str:
            row = ensure_today_log(conn)
        else:
            row = conn.execute(
                "SELECT * FROM daily_logs WHERE date_str = ?",
                (target_date_str,),
            ).fetchone()
            if row is None:
                raise HTTPException(
                    status_code=400,
                    detail="该历史日期没有学习记录，无法补卡。",
                )
            total_sec = int(row["vocab_seconds"] or 0) + int(row["listening_seconds"] or 0) + int(row["speaking_seconds"] or 0)
            if total_sec == 0 and int(row["words_reviewed"] or 0) == 0:
                raise HTTPException(
                    status_code=400,
                    detail="该历史日期没有背词或学习时长记录，无法补卡。",
                )

        if payload and payload.note is not None:
            conn.execute(
                """
                UPDATE daily_logs
                SET checked_in = 1,
                    checked_in_at = COALESCE(checked_in_at, ?),
                    note = ?
                WHERE date_str = ?
                """,
                (now_local_iso, payload.note.strip(), target_date_str),
            )
        else:
            conn.execute(
                """
                UPDATE daily_logs
                SET checked_in = 1,
                    checked_in_at = COALESCE(checked_in_at, ?)
                WHERE date_str = ?
                """,
                (now_local_iso, target_date_str),
            )

        updated_row = conn.execute(
            "SELECT * FROM daily_logs WHERE date_str = ?",
            (target_date_str,),
        ).fetchone()
        record = _row_to_record(target_date_str, updated_row)
        summary = _build_summary(conn)

    return CheckInSignResponse(record=record, summary=summary)


@router.put("/note", response_model=DailyCheckInRecord)
def update_checkin_note(payload: CheckInNoteRequest) -> DailyCheckInRecord:
    """Save or update study reflection note for a specific date."""
    target_dt = _validate_date_str(payload.date_str)
    if target_dt > date.fromisoformat(today_date_str()):
        raise HTTPException(status_code=400, detail="不能编辑未来日期的笔记。")

    with db_session() as conn:
        conn.execute(
            "INSERT OR IGNORE INTO daily_logs (date_str) VALUES (?)",
            (payload.date_str,),
        )
        conn.execute(
            "UPDATE daily_logs SET note = ? WHERE date_str = ?",
            (payload.note.strip(), payload.date_str),
        )
        row = conn.execute(
            "SELECT * FROM daily_logs WHERE date_str = ?",
            (payload.date_str,),
        ).fetchone()
        return _row_to_record(payload.date_str, row)
