"""FSRS-5 spaced repetition scheduling service."""

import json
from datetime import datetime, timezone
from typing import Optional

from fsrs import Card, Rating, Scheduler

_scheduler = Scheduler()

RATING_MAP = {
    1: Rating.Again,
    2: Rating.Hard,
    3: Rating.Good,
    4: Rating.Easy,
}


def create_initial_card_json() -> tuple[str, str]:
    """Create a fresh serialized FSRS card and its initial UTC due timestamp."""
    card = Card()
    due_iso = card.due.isoformat() if hasattr(card.due, "isoformat") else datetime.now(timezone.utc).isoformat()
    return json.dumps(card.to_dict()), due_iso


def _format_interval_label(now: datetime, due: datetime) -> str:
    """Format the delta between review time and next due date in readable Chinese."""
    total_seconds = max(0, int((due - now).total_seconds()))
    if total_seconds < 120:
        return "约 1 分钟后"
    if total_seconds < 3600:
        return f"约 {round(total_seconds / 60)} 分钟后"
    if total_seconds < 86400:
        return f"约 {round(total_seconds / 3600)} 小时后"
    days = round(total_seconds / 86400)
    return f"约 {days} 天后"


def review_word_card(card_json: Optional[str], rating_int: int) -> dict:
    """Apply an FSRS rating (1-4) to a serialized card and return updated scheduling fields."""
    rating = RATING_MAP.get(rating_int)
    if rating is None:
        raise ValueError(f"Invalid rating {rating_int}; expected 1, 2, 3, or 4")

    card = Card()
    if card_json:
        try:
            card = Card.from_dict(json.loads(card_json))
        except Exception as exc:
            raise ValueError("原有记忆卡读取失败，进度已保留。") from exc

    now = datetime.now(timezone.utc)
    updated_card, _review_log = _scheduler.review_card(card, rating, now)

    due_dt = updated_card.due if isinstance(updated_card.due, datetime) else now
    if due_dt.tzinfo is None:
        due_dt = due_dt.replace(tzinfo=timezone.utc)

    return {
        "fsrs_card_json": json.dumps(updated_card.to_dict()),
        "due_date": due_dt.isoformat(),
        "last_reviewed_at": now.isoformat(),
        "next_interval_label": _format_interval_label(now, due_dt),
    }
