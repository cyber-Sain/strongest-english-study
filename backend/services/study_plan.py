"""Select available material using real transcript matches, never fabricated course IDs."""
import re
from services.curriculum_sync import get_active_learning_context, primary_cefr_token

def _tokens(text):
    return " " + " ".join(re.findall(r"[a-z]+(?:'[a-z]+)?", text.lower().replace("’", "'"))) + " "


def build_plan(conn):
    ctx = get_active_learning_context(conn)
    book, unit = ctx["wordbook_id"], ctx["current_unit_index"]
    level = primary_cefr_token(ctx["cefr_level"])
    words = ctx["unit_words"]
    rows = conn.execute("""
        SELECT m.id,m.title,m.wordbook_id,m.unit_index,m.training_track,m.cefr_level,
               m.duration_sec, group_concat(s.text,' ') transcript
        FROM media_items m JOIN subtitles s ON s.media_id=m.id
        WHERE m.archived_at IS NULL GROUP BY m.id ORDER BY m.id
    """).fetchall()
    choices = []
    for row in rows:
        exact = (row["wordbook_id"] == book and row["unit_index"] == unit
                 and row["training_track"] == "textbook")
        if not exact and primary_cefr_token(row["cefr_level"]) != level:
            continue
        text = _tokens(row["transcript"])
        hits = [w for w in words if _tokens(w).strip() and _tokens(w) in text]
        key = (exact, len(hits), row["training_track"] == "context", -row["id"])
        choices.append((key, dict(id=row["id"], title=row["title"], exact=exact, hits=hits[:6],
                                  seconds=round(row["duration_sec"]))))
    choices.sort(key=lambda entry: entry[0], reverse=True)
    return dict(book=book,unit=unit,level=level,words=words[:8],
                lessons=[lesson for _,lesson in choices[:3]])
