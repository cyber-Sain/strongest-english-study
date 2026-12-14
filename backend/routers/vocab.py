"""Module 1 router: Vocabulary FSRS queue, review, add, and CSV import."""

import csv
import json
import io
from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, File, HTTPException, Query, UploadFile

from services.csv_input import csv_rows
from database import (
    db_session,
    ensure_today_log,
    get_learning_settings,
    increment_daily_log,
    add_to_notebook,
    daily_reviews,
    today_date_str,
)
from models import (
    VocabAddRequest,
    VocabEnrichBatchRequest,
    VocabImportResponse,
    VocabQueueResponse,
    VocabReviewRequest,
    VocabReviewResponse,
    WordItem,
)
from services.curriculum_sync import get_active_learning_context
from services.fsrs_service import create_initial_card_json, review_word_card
from services.llm_service import LLMUnavailableError
from services.word_detail_service import (
    enrich_single_word,
    enrich_words_batch,
    parse_word_detail,
)

router = APIRouter(prefix="/api/vocab", tags=["vocab"])


def _row_to_word_item(row) -> WordItem:
    return WordItem(
        id=row["id"],
        word=row["word"],
        phonetic=row["phonetic"] or "",
        meaning=row["meaning"],
        example_sentence=row["example_sentence"] or "",
        source=row["source"] or "ngsl",
        due_date=row["due_date"],
        last_reviewed_at=row["last_reviewed_at"],
        is_new=row["last_reviewed_at"] is None,
        detail=parse_word_detail(row),
        unit_index=row["unit_index"] if "unit_index" in row.keys() else 0,
        in_notebook=bool(row["in_notebook"]) if "in_notebook" in row.keys() else False,
    )


def _lesson_item(row):
    item = _row_to_word_item(row)
    ctx = json.loads(row["context"])
    if ctx and item.detail:
        import re
        from models import WordDefinition
        m=re.match(r"^([A-Za-z]{1,6}\.)\s*(.+)",ctx["zh"])
        pos,text=(m[1],m[2]) if m else ("",ctx["zh"])
        first=WordDefinition(pos=pos,meaning_zh=text)
        item.detail.definitions=[first]+[d for d in item.detail.definitions if d.meaning_zh!=text]
        item.meaning=ctx["zh"]
    return item


def _lesson_queue(conn, book, unit, scope, limit, log, now, new_limit, review_limit):
    day=log["date_str"]
    rows=conn.execute("""
        SELECT w.*,l.lesson_id,l.is_core,l.unit_index,l.context,p.rating,p.typed
        FROM lesson_words l JOIN words w ON w.id=l.word_id
        LEFT JOIN lesson_practice p ON p.word_id=w.id AND p.lesson_id=l.lesson_id AND p.date_str=?
        WHERE l.wordbook_id=? AND l.unit_index=? ORDER BY l.order_index
    """,(day,book["id"],unit)).fetchall()
    if not rows: raise HTTPException(404,"该课没有对应词表。")
    core=[r for r in rows if r["is_core"]]
    done=daily_reviews(conn,day)
    reviews_left=max(0,review_limit-done)
    bonus=log["bonus_new"] or 0
    new_left=max(0,new_limit+bonus-log["new_words_learned"])
    due=conn.execute("""SELECT w.*,0 unit_index,'{}' context FROM study_words w
        WHERE w.last_reviewed_at IS NOT NULL AND (w.due_date IS NULL OR w.due_date<=?)
        AND EXISTS(SELECT 1 FROM lesson_words lw WHERE lw.word_id=w.id)
        ORDER BY w.due_date,w.id""",(now,)).fetchall()
    available=0
    if scope=="book":
        book_rows=conn.execute("""SELECT w.*,bw.unit_index,'{}' context,0 typed FROM wordbook_words bw JOIN words w
                        ON w.id=bw.word_id WHERE bw.wordbook_id=? AND w.last_reviewed_at IS NULL
                        ORDER BY bw.unit_index=0,bw.unit_index,bw.order_index""",(book["id"],)).fetchall()
        pending=book_rows
        result=pending[:min(new_left,limit)]
    elif scope=="due":
        pending=due[:reviews_left]
        result=pending[:limit]
    else:
        selected=rows if scope=="full" else core
        pending=[r for r in selected if scope=="repeat" or not r["typed"]]
        result=[]
        for r in pending:
            if not r["last_reviewed_at"]:
                if available>=new_left:continue
                available+=1
            result.append(r)
            if len(result)>=limit:break
    return VocabQueueResponse(
        items=[_lesson_item(r) for r in result],due_count=len(pending),
        total_words=len(rows),reviewed_today=log["words_reviewed"],
        active_wordbook_id=book["id"],active_wordbook_name=book["name"],active_cefr_level=book["cefr_level"],
        current_unit_index=unit,active_unit_index=unit,daily_new_limit=new_limit,
        new_learned_today=log["new_words_learned"],remaining_new_today=new_left,
        due_review_count=min(len(due),reviews_left),reviews_done=done,daily_review_limit=review_limit,
        reviews_deferred=max(0,len(due)-reviews_left),bonus_new=bonus,
        quota_completed=bool(pending and not result and not new_left),
        lesson_id=rows[0]["lesson_id"],core_done=sum(bool(r["typed"]) for r in core),
        core_total=len(core),lesson_total=len(rows),pending=len(pending))


@router.get("/queue", response_model=VocabQueueResponse)
def get_vocab_queue(
    limit: int = Query(default=20, ge=1, le=100),
    wordbook_id: Optional[str] = Query(default=None),
    unit_index: Optional[int] = Query(default=None, ge=0),
    scope: str = "core",
) -> VocabQueueResponse:
    """Return review-first + daily-capped new words from the active wordbook & unit progression."""
    now_iso = datetime.now(timezone.utc).isoformat()
    with db_session() as conn:
        today_log = ensure_today_log(conn)
        settings_map = get_learning_settings(conn)

        active_book_id = (wordbook_id or settings_map.get("active_wordbook_id") or "nce_1").strip()
        daily_new_limit = max(5, min(60, int(settings_map.get("daily_new_limit", "15"))))
        daily_review_limit = max(10, min(200, int(settings_map.get("daily_review_limit", "60"))))
        effective_unit = (
            unit_index
            if unit_index is not None
            else max(0, int(settings_map.get("active_unit_index", "0")))
        )

        wb_row = conn.execute("SELECT * FROM study_books WHERE id = ?", (active_book_id,)).fetchone()
        if wb_row is None:
            wb_row = conn.execute("SELECT * FROM study_books ORDER BY stage_order ASC LIMIT 1").fetchone()
            if wb_row is not None:
                active_book_id = wb_row["id"]


        if scope not in {"core","full","repeat","due","book"}:
            raise HTTPException(400,"无效练习类型。")
        if active_book_id.startswith("ncebook_"):
            return _lesson_queue(conn, wb_row, effective_unit or 1, scope, limit, today_log,
                                 now_iso, daily_new_limit, daily_review_limit)
        wb_name = wb_row["name"] if wb_row else "NGSL 核心词库"
        wb_cefr = wb_row["cefr_level"] if wb_row else "A1"

        total_words = conn.execute(
            "SELECT COUNT(*) FROM wordbook_words WHERE wordbook_id = ?",
            (active_book_id,),
        ).fetchone()[0]

        unit_clause = "AND wbw.unit_index = ?" if effective_unit > 0 else ""
        unit_params: tuple = (effective_unit,) if effective_unit > 0 else ()

        due_review_count = conn.execute(
            f"""
            SELECT COUNT(*)
            FROM wordbook_words wbw
            JOIN words w ON w.id = wbw.word_id
            WHERE wbw.wordbook_id = ?
              {unit_clause}
              AND w.last_reviewed_at IS NOT NULL
              AND (w.due_date IS NULL OR w.due_date <= ?)
            """,
            (active_book_id, *unit_params, now_iso),
        ).fetchone()[0]

        total_unseen_in_book = conn.execute(
            f"""
            SELECT COUNT(*)
            FROM wordbook_words wbw
            JOIN words w ON w.id = wbw.word_id
            WHERE wbw.wordbook_id = ?
              {unit_clause}
              AND w.last_reviewed_at IS NULL
            """,
            (active_book_id, *unit_params),
        ).fetchone()[0]

        reviews_done = daily_reviews(conn, today_log["date_str"])
        review_slots = max(0, daily_review_limit - reviews_done)
        available = min(due_review_count, review_slots)
        bonus = int(today_log["bonus_new"] or 0)
        review_limit = min(limit, available)
        review_rows = conn.execute(
            f"""
            SELECT w.*, wbw.unit_index
            FROM wordbook_words wbw
            JOIN words w ON w.id = wbw.word_id
            WHERE wbw.wordbook_id = ?
              {unit_clause}
              AND w.last_reviewed_at IS NOT NULL
              AND (w.due_date IS NULL OR w.due_date <= ?)
            ORDER BY w.due_date ASC, wbw.unit_index ASC, wbw.order_index ASC
            LIMIT ?
            """,
            (active_book_id, *unit_params, now_iso, review_limit),
        ).fetchall()

        new_learned_today = int(today_log["new_words_learned"] or 0)
        remaining_new_today = max(0, daily_new_limit + bonus - new_learned_today)
        slots_left = max(0, limit - len(review_rows))
        new_take = min(slots_left, remaining_new_today)

        new_rows = []
        if new_take > 0:
            new_rows = conn.execute(
                f"""
                SELECT w.*, wbw.unit_index
                FROM wordbook_words wbw
                JOIN words w ON w.id = wbw.word_id
                WHERE wbw.wordbook_id = ?
                  {unit_clause}
                  AND w.last_reviewed_at IS NULL
                ORDER BY wbw.unit_index ASC, wbw.order_index ASC
                LIMIT ?
                """,
                (active_book_id, *unit_params, new_take),
            ).fetchall()

        combined = list(review_rows) + list(new_rows)
        current_unit_index = get_active_learning_context(conn, active_book_id, effective_unit)["current_unit_index"]

        quota_completed = (
            len(combined) == 0
            and available == 0
            and total_unseen_in_book > 0
            and remaining_new_today == 0
        )

        return VocabQueueResponse(
            items=[_row_to_word_item(r) for r in combined],
            due_count=available + min(remaining_new_today, total_unseen_in_book),
            total_words=total_words,
            reviewed_today=int(today_log["words_reviewed"]),
            active_wordbook_id=active_book_id,
            active_wordbook_name=wb_name,
            active_cefr_level=wb_cefr,
            current_unit_index=current_unit_index,
            daily_new_limit=daily_new_limit,
            new_learned_today=new_learned_today,
            remaining_new_today=remaining_new_today,
            due_review_count=available,
            reviews_done=reviews_done,
            daily_review_limit=daily_review_limit,
            active_unit_index=effective_unit,
            bonus_new=bonus,
            reviews_deferred=due_review_count - available,
            quota_completed=quota_completed,
        )


@router.post("/extra")
def request_extra_words() -> dict:
    """Grant another ten only after consuming the previous budget; retries do not stack."""
    with db_session() as conn:
        conn.execute("BEGIN IMMEDIATE")
        today = ensure_today_log(conn)
        base = int(get_learning_settings(conn)["daily_new_limit"])
        if today["new_words_learned"] >= base + today["bonus_new"]:
            conn.execute("UPDATE daily_logs SET bonus_new=bonus_new+10 WHERE date_str=?", (today["date_str"],))
        return {"bonus_new": ensure_today_log(conn)["bonus_new"]}


@router.post("/review", response_model=VocabReviewResponse)
def review_word(payload: VocabReviewRequest) -> VocabReviewResponse:
    """Update FSRS schedule for a reviewed word and increment daily review counter."""
    with db_session() as conn:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute("SELECT * FROM words WHERE id = ?", (payload.word_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Word not found")

        was_new = 1 if row["last_reviewed_at"] is None else 0
        if payload.card_version is not None and payload.card_version != (row["last_reviewed_at"] or "new"):
            raise HTTPException(409, "这张卡片已在其他窗口更新，已刷新学习队列。")
        today = ensure_today_log(conn)
        plan = get_learning_settings(conn)
        done = daily_reviews(conn, today["date_str"])
        scheduled = was_new or not row["due_date"] or row["due_date"] <= datetime.now(timezone.utc).isoformat()
        if payload.lesson_id:
            link = conn.execute("SELECT unit_index FROM lesson_words WHERE lesson_id=? AND word_id=?",
                                (payload.lesson_id,payload.word_id)).fetchone()
            if not link: raise HTTPException(409,"单词不在当前课程，请刷新队列。")
            conn.execute("""INSERT INTO lesson_practice(date_str,lesson_id,word_id,rating,typed)
                            VALUES (?,?,?,?,?) ON CONFLICT(date_str,lesson_id,word_id)
                            DO UPDATE SET rating=excluded.rating,typed=MAX(typed,excluded.typed)""",
                         (today["date_str"],payload.lesson_id,payload.word_id,payload.rating,int(payload.typed)))
            if payload.typed:
                remaining=conn.execute("""SELECT COUNT(*) FROM lesson_words l WHERE lesson_id=? AND is_core=1
                       AND NOT EXISTS (SELECT 1 FROM lesson_practice p WHERE p.lesson_id=l.lesson_id AND p.word_id=l.word_id
                             AND p.date_str=? AND p.typed=1)""",(payload.lesson_id,today["date_str"])).fetchone()[0]
                if not remaining:
                    conn.execute("INSERT OR IGNORE INTO nce_progress(lesson) VALUES(?)",(payload.lesson_id,))
                    conn.execute("""UPDATE nce_progress SET status='learning', flags=json_set(flags,'$.words',json('true'))
                               WHERE lesson=? AND status IN ('new','learning')""",(payload.lesson_id,))
            if not scheduled or (not was_new and done>=int(plan["daily_review_limit"])):
                return VocabReviewResponse(word_id=payload.word_id,rating=payload.rating,due_date=row["due_date"] or "",
                      next_interval_label="本课拼写练习，保留原复习时间",reviewed_today=today["words_reviewed"],
                      new_learned_today=today["new_words_learned"],reviews_done=done,current_unit_index=link[0])
        elif not scheduled:
            raise HTTPException(409, "本词已完成复习，请刷新队列。")
        if was_new and today["new_words_learned"] >= int(plan["daily_new_limit"]) + today["bonus_new"]:
            raise HTTPException(409, "已达到今日新词目标，可选择额外加练。")
        if not was_new and done >= int(plan["daily_review_limit"]):
            raise HTTPException(409, "已达到今日复习上限。")
        try:
            result = review_word_card(row["fsrs_card_json"], payload.rating)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        conn.execute(
            """
            UPDATE words
            SET fsrs_card_json = ?, due_date = ?, last_reviewed_at = ?
            WHERE id = ?
            """,
            (
                result["fsrs_card_json"],
                result["due_date"],
                result["last_reviewed_at"],
                payload.word_id,
            ),
        )
        conn.execute(
            """
            INSERT INTO review_events (word_id, word, rating, is_new, date_str, reviewed_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                payload.word_id,
                row["word"],
                payload.rating,
                was_new,
                today_date_str(),
                result["last_reviewed_at"],
            ),
        )
        increment_daily_log(conn, "words_reviewed", 1)
        if was_new:
            increment_daily_log(conn, "new_words_learned", 1)
        today_log = ensure_today_log(conn)

        return VocabReviewResponse(
            word_id=payload.word_id,
            rating=payload.rating,
            due_date=result["due_date"],
            next_interval_label=result["next_interval_label"],
            current_unit_index=link[0] if payload.lesson_id else get_active_learning_context(conn)["current_unit_index"],
            new_learned_today=today_log["new_words_learned"],
            reviews_done=done + (1 - was_new),
            reviewed_today=int(today_log["words_reviewed"]),
        )


@router.post("/add", response_model=WordItem)
def add_word(payload: VocabAddRequest) -> WordItem:
    """Bookmark a word without changing shared dictionary data or review schedules."""
    clean_word = payload.word.strip().lower()
    if not clean_word:
        raise HTTPException(status_code=400, detail="Word cannot be empty")

    card_json, due_iso = create_initial_card_json()
    with db_session() as conn:
        existing = conn.execute("SELECT * FROM words WHERE word = ?", (clean_word,)).fetchone()
        if existing is not None:
            add_to_notebook(conn, existing["id"])
            return _row_to_word_item(existing).model_copy(update={"in_notebook": True})

        cur = conn.execute(
            """
            INSERT INTO words (word, phonetic, meaning, example_sentence, source, fsrs_card_json, due_date)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                clean_word,
                payload.phonetic.strip(),
                payload.meaning.strip(),
                payload.example_sentence.strip(),
                payload.source.strip() or "custom",
                card_json,
                due_iso,
            ),
        )
        add_to_notebook(conn, cur.lastrowid)
        row = conn.execute("SELECT * FROM words WHERE id = ?", (cur.lastrowid,)).fetchone()
        return _row_to_word_item(row).model_copy(update={"in_notebook": True})


@router.post("/import-csv", response_model=VocabImportResponse)
async def import_csv(file: UploadFile = File(...)) -> VocabImportResponse:
    """Import words from a CSV file with headers: word,meaning,phonetic,example."""
    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Uploaded CSV file is empty")

    try:
        text = raw_bytes.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = raw_bytes.decode("gbk", errors="ignore")

    reader = csv.DictReader(io.StringIO(text), strict=True)
    if not {"word", "meaning"}.issubset({x.strip().lower() for x in reader.fieldnames or []}):
        raise HTTPException(status_code=400, detail="CSV must include header row: word,meaning,phonetic,example")

    imported = 0
    skipped = 0
    with db_session() as conn:
        for row in csv_rows(reader):
            # Normalize keys to lowercase
            if None in row:
                raise HTTPException(400, f"CSV 第 {reader.line_num} 行多出字段，含英文逗号的内容请用双引号包住。")
            norm = {(k or "").strip().lower(): (v or "").strip() for k, v in row.items()}
            word = norm.get("word", "").lower()
            meaning = norm.get("meaning", "")
            phonetic = norm.get("phonetic", "")
            example = norm.get("example", "") or norm.get("example_sentence", "")
            if not word or not meaning:
                skipped += 1
                continue
            card_json, due_iso = create_initial_card_json()
            cur = conn.execute(
                """
                INSERT OR IGNORE INTO words
                    (word, phonetic, meaning, example_sentence, source, fsrs_card_json, due_date)
                VALUES (?, ?, ?, ?, 'custom', ?, ?)
                """,
                (word, phonetic, meaning, example, card_json, due_iso),
            )
            word_id = conn.execute("SELECT id FROM words WHERE word=?", (word,)).fetchone()[0]
            if add_to_notebook(conn, word_id):
                imported += 1
            else:
                skipped += 1

    return VocabImportResponse(imported=imported, skipped=skipped)


@router.get("/list", response_model=list[WordItem])
def list_words(
    q: Optional[str] = Query(default=None),
    source: Optional[str] = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
) -> list[WordItem]:
    """Browse or search the vocabulary database."""
    sql = """SELECT w.*, EXISTS(SELECT 1 FROM wordbook_words b
             WHERE b.wordbook_id='my_notebook' AND b.word_id=w.id) in_notebook FROM study_words w WHERE 1=1"""
    params: list = []
    if q and q.strip():
        like = f"%{q.strip().lower()}%"
        sql += " AND (LOWER(word) LIKE ? OR meaning LIKE ?)"
        params.extend([like, like])
    if source and source.strip():
        sql += " AND source = ?"
        params.append(source.strip())
    sql += " ORDER BY id DESC LIMIT ?"
    params.append(limit)

    with db_session() as conn:
        rows = conn.execute(sql, params).fetchall()
        return [_row_to_word_item(r) for r in rows]


@router.delete("/notebook/{word_id}")
@router.delete("/{word_id}", include_in_schema=False)
def delete_word(word_id: int) -> dict:
    """Remove only this bookmark. Shared words and their history remain accessible."""
    with db_session() as conn:
        conn.execute("DELETE FROM wordbook_words WHERE wordbook_id='my_notebook' AND word_id=?", (word_id,))
        if get_learning_settings(conn)["active_wordbook_id"] == "my_notebook":
            conn.execute("UPDATE learning_settings SET value='0' WHERE key='active_unit_index' AND value!='0' AND NOT EXISTS (SELECT 1 FROM wordbook_words WHERE wordbook_id='my_notebook' AND unit_index=CAST(learning_settings.value AS INTEGER))")
        return {"deleted": True, "word_id": word_id}


@router.get("/enrich-status")
def get_enrich_status() -> dict:
    """Return local pre-enrichment progress across all words and per wordbook."""
    with db_session() as conn:
        total_words = conn.execute("SELECT COUNT(*) FROM study_words").fetchone()[0]
        enriched_total = conn.execute(
            "SELECT COUNT(*) FROM study_words WHERE detail_json IS NOT NULL AND TRIM(detail_json) != ''"
        ).fetchone()[0]
        rows = conn.execute(
            """
            SELECT
                wb.id,
                wb.name,
                COUNT(wbw.word_id) AS total_count,
                SUM(
                    CASE
                        WHEN w.detail_json IS NOT NULL AND TRIM(w.detail_json) != '' THEN 1
                        ELSE 0
                    END
                ) AS enriched_count
            FROM study_books wb
            LEFT JOIN wordbook_words wbw ON wbw.wordbook_id = wb.id
            LEFT JOIN words w ON w.id = wbw.word_id
            GROUP BY wb.id
            ORDER BY
                CASE WHEN wb.stage_order > 0 THEN 0 ELSE 1 END ASC,
                wb.stage_order ASC,
                wb.is_builtin DESC,
                wb.created_at ASC
            """
        ).fetchall()

    by_wordbook = []
    for r in rows:
        total = int(r["total_count"] or 0)
        enr = int(r["enriched_count"] or 0)
        pct = round((enr / total) * 100, 1) if total > 0 else 0.0
        by_wordbook.append(
            {
                "id": r["id"],
                "name": r["name"],
                "enriched": enr,
                "total": total,
                "percent": pct,
            }
        )

    overall_pct = round((enriched_total / total_words) * 100, 1) if total_words > 0 else 0.0
    return {
        "enriched_total": enriched_total,
        "total_words": total_words,
        "percent": overall_pct,
        "by_wordbook": by_wordbook,
    }


@router.post("/{word_id}/enrich", response_model=WordItem)
async def enrich_word(word_id: int, force: bool = Query(default=False)) -> WordItem:
    """Enrich a vocabulary word with full POS definitions, roots/affixes, word family, and examples."""
    with db_session() as conn:
        existing = conn.execute("SELECT id FROM words WHERE id = ?", (word_id,)).fetchone()
        if existing is None:
            raise HTTPException(status_code=404, detail="Word not found")

    try:
        updated = await enrich_single_word(word_id, force=force)
    except LLMUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"词条生成失败：{exc}") from exc

    if updated is None:
        raise HTTPException(status_code=404, detail="Word not found")
    return _row_to_word_item(updated)


@router.post("/enrich-batch", response_model=list[WordItem])
async def enrich_batch(payload: VocabEnrichBatchRequest) -> list[WordItem]:
    """Batch-enrich up to 15 words (typically prefetching upcoming queue items)."""
    try:
        rows = await enrich_words_batch(payload.word_ids, force=payload.force)
    except LLMUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"批量补全失败：{exc}") from exc
    return [_row_to_word_item(r) for r in rows]


@router.post("/enrich-next")
async def enrich_next_words(limit: int = Query(default=10, ge=1, le=20)) -> dict:
    """Enrich the next `limit` unenriched words in review queue order."""
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT id
            FROM study_words
            WHERE detail_json IS NULL OR TRIM(detail_json) = ''
            ORDER BY
                CASE WHEN last_reviewed_at IS NOT NULL THEN 0 ELSE 1 END ASC,
                due_date ASC,
                id ASC
            LIMIT ?
            """,
            (limit,),
        ).fetchall()
        word_ids = [r["id"] for r in rows]

    enriched_now = 0
    if word_ids:
        try:
            updated = await enrich_words_batch(word_ids, force=False)
            enriched_now = sum(1 for r in updated if (r["detail_json"] or "").strip())
        except LLMUnavailableError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        except Exception as exc:
            raise HTTPException(status_code=500, detail=f"批量补全失败：{exc}") from exc

    with db_session() as conn:
        total_words = conn.execute("SELECT COUNT(*) FROM study_words").fetchone()[0]
        enriched_total = conn.execute(
            "SELECT COUNT(*) FROM study_words WHERE detail_json IS NOT NULL AND TRIM(detail_json) != ''"
        ).fetchone()[0]

    return {
        "enriched": enriched_now,
        "enriched_total": enriched_total,
        "total_words": total_words,
    }
