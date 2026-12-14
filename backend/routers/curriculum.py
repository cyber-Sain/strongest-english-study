"""Curriculum & Wordbooks router: selectable wordbooks, NCE-style stage roadmap, unit progress, and daily pace."""

import csv
import io
import math
import uuid
from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, File, Form, HTTPException, UploadFile

from services.csv_input import csv_rows
from database import (
    classify_fsrs_mastery,
    db_session,
    get_learning_settings,
    set_learning_setting,
    add_to_notebook,
)
from models import (
    CurriculumOverviewResponse,
    LearningSettingsOut,
    LearningSettingsUpdate,
    UnitProgressOut,
    WordbookOut,
)
from services.fsrs_service import create_initial_card_json

router = APIRouter(prefix="/api/curriculum", tags=["curriculum"])


def _build_wordbook_out(conn, wb_row, daily_new_limit: int, now_iso: str) -> WordbookOut:
    rows = conn.execute(
        """
        SELECT w.fsrs_card_json, w.last_reviewed_at, w.due_date
        FROM wordbook_words wbw
        JOIN words w ON w.id = wbw.word_id
        WHERE wbw.wordbook_id = ?
        """,
        (wb_row["id"],),
    ).fetchall()

    total = len(rows)
    unseen = 0
    learning = 0
    familiar = 0
    mastered = 0
    due = 0

    for r in rows:
        bucket = classify_fsrs_mastery(r["fsrs_card_json"], r["last_reviewed_at"])
        if bucket == "unseen":
            unseen += 1
        elif bucket == "learning":
            learning += 1
        elif bucket == "familiar":
            familiar += 1
        else:
            mastered += 1

        if r["last_reviewed_at"] is not None and (r["due_date"] is None or r["due_date"] <= now_iso):
            due += 1

    learned = total - unseen
    progress_pct = round((learned / total) * 100) if total > 0 else 0
    est_days = math.ceil(unseen / max(1, daily_new_limit)) if unseen > 0 else 0

    return WordbookOut(
        id=wb_row["id"],
        name=wb_row["name"],
        subtitle=wb_row["subtitle"] or "",
        category=wb_row["category"] or "nce",
        cefr_level=wb_row["cefr_level"] or "A1",
        stage_order=int(wb_row["stage_order"] or 0),
        unit_size=int(wb_row["unit_size"] or 20),
        description=wb_row["description"] or "",
        is_builtin=bool(wb_row["is_builtin"]),
        total_words=total,
        unseen_words=unseen,
        learning_words=learning,
        familiar_words=familiar,
        mastered_words=mastered,
        due_words=due,
        progress_pct=progress_pct,
        estimated_days_left=est_days,
    )


def _build_units_for_book(conn, book_id: str, now_iso: str) -> list[UnitProgressOut]:
    rows = conn.execute(
        """
        SELECT
            wbw.unit_index,
            w.word,
            w.fsrs_card_json,
            w.last_reviewed_at,
            w.due_date
        FROM unit_words wbw
        JOIN words w ON w.id = wbw.word_id
        WHERE wbw.wordbook_id = ?
        ORDER BY wbw.unit_index ASC, wbw.order_index ASC
        """,
        (book_id,),
    ).fetchall()

    grouped: dict[int, list] = {}
    for r in rows:
        uidx = int(r["unit_index"] or 1)
        grouped.setdefault(uidx, []).append(r)

    units: list[UnitProgressOut] = []
    found_first_active = False

    for uidx in sorted(grouped.keys()):
        items = grouped[uidx]
        total = len(items)
        learned = 0
        mastered = 0
        due = 0
        samples: list[str] = []

        for r in items:
            if len(samples) < 4:
                samples.append(r["word"])
            bucket = classify_fsrs_mastery(r["fsrs_card_json"], r["last_reviewed_at"])
            if bucket != "unseen":
                learned += 1
            if bucket in ("familiar", "mastered"):
                mastered += 1
            if r["last_reviewed_at"] is not None and (r["due_date"] is None or r["due_date"] <= now_iso):
                due += 1

        pct = round((learned / total) * 100) if total > 0 else 0
        if learned >= total:
            status = "completed"
        elif not found_first_active:
            status = "active"
            found_first_active = True
        else:
            status = "upcoming"

        units.append(
            UnitProgressOut(
                unit_index=uidx,
                title=f"第 {uidx} 课" if book_id.startswith("ncebook_") else f"Unit {uidx}",
                total_words=total,
                learned_words=learned,
                mastered_words=mastered,
                due_words=due,
                progress_pct=pct,
                status=status,  # type: ignore[arg-type]
                sample_words=samples,
            )
        )

    return units


def _build_overview(conn) -> CurriculumOverviewResponse:
    raw_settings = get_learning_settings(conn)
    daily_new_limit = max(5, min(60, int(raw_settings.get("daily_new_limit", "15"))))
    daily_review_limit = max(10, min(200, int(raw_settings.get("daily_review_limit", "60"))))
    active_unit_index = max(0, int(raw_settings.get("active_unit_index", "0")))
    active_wordbook_id = raw_settings.get("active_wordbook_id", "nce_1")

    now_iso = datetime.now(timezone.utc).isoformat()
    wb_rows = conn.execute(
        """
        SELECT * FROM study_books
        ORDER BY
            CASE WHEN stage_order > 0 THEN 0 ELSE 1 END ASC,
            stage_order ASC,
            is_builtin DESC,
            created_at ASC
        """
    ).fetchall()

    wordbooks = [_build_wordbook_out(conn, r, daily_new_limit, now_iso) for r in wb_rows]
    wb_map = {wb.id: wb for wb in wordbooks}

    if active_wordbook_id not in wb_map and wordbooks:
        active_wordbook_id = wordbooks[0].id
        set_learning_setting(conn, "active_wordbook_id", active_wordbook_id)

    active_wb = wb_map[active_wordbook_id]
    stage_roadmap = sorted(
        [wb for wb in wordbooks if wb.stage_order > 0],
        key=lambda wb: wb.stage_order,
    )
    active_units = _build_units_for_book(conn, active_wb.id, now_iso)

    recommended_next: Optional[WordbookOut] = None
    if active_wb.stage_order > 0 and active_wb.progress_pct >= 85:
        for st in stage_roadmap:
            if st.stage_order == active_wb.stage_order + 1:
                recommended_next = st
                break

    if active_wb.total_words == 0:
        rec_text = "当前词本暂无词条，可在精听点词、同根词族点击 + 或导入 CSV 添加单词。"
    elif recommended_next is not None:
        rec_text = (
            f"太棒了！你在「{active_wb.name}」已学习 {active_wb.progress_pct}%，"
            f"可以随时晋级下一阶段「{recommended_next.name}」继续进阶。"
        )
    elif active_wb.due_words > 0:
        rec_text = (
            f"科学复习策略：优先完成本词书 {active_wb.due_words} 个到期复习词，"
            f"再推进 {daily_new_limit} 个新词（预计约 {active_wb.estimated_days_left} 天学完本书）。"
        )
    else:
        rec_text = (
            f"当前处于「{active_wb.name}」（{active_wb.cefr_level}），"
            f"按每天 {daily_new_limit} 新词稳步推进，预计还需 {active_wb.estimated_days_left} 天完成本阶段。"
        )

    return CurriculumOverviewResponse(
        settings=LearningSettingsOut(
            active_wordbook_id=active_wb.id,
            daily_new_limit=daily_new_limit,
            daily_review_limit=daily_review_limit,
            active_unit_index=active_unit_index,
        ),
        active_wordbook=active_wb,
        wordbooks=wordbooks,
        stage_roadmap=stage_roadmap,
        active_units=active_units,
        recommended_next_stage=recommended_next,
        recommendation_text=rec_text,
    )


@router.get("/overview", response_model=CurriculumOverviewResponse)
def get_curriculum_overview() -> CurriculumOverviewResponse:
    """Return all selectable wordbooks, 4-stage NCE roadmap, active unit progress, and settings."""
    with db_session() as conn:
        return _build_overview(conn)


@router.get("/wordbooks/{book_id}/units", response_model=list[UnitProgressOut])
def get_wordbook_units(book_id: str) -> list[UnitProgressOut]:
    """Return unit-by-unit progression breakdown for any wordbook."""
    now_iso = datetime.now(timezone.utc).isoformat()
    with db_session() as conn:
        exists = conn.execute("SELECT id FROM study_books WHERE id = ?", (book_id,)).fetchone()
        if exists is None:
            raise HTTPException(status_code=404, detail="Wordbook not found")
        return _build_units_for_book(conn, book_id, now_iso)


@router.put("/settings", response_model=CurriculumOverviewResponse)
def update_curriculum_settings(payload: LearningSettingsUpdate) -> CurriculumOverviewResponse:
    """Switch active wordbook, target unit, or daily new/review quotas."""
    with db_session() as conn:
        if payload.active_wordbook_id is not None:
            wb = conn.execute(
                "SELECT id FROM study_books WHERE id = ?",
                (payload.active_wordbook_id,),
            ).fetchone()
            if wb is None:
                raise HTTPException(status_code=404, detail="指定的词书不存在")
            set_learning_setting(conn, "active_wordbook_id", payload.active_wordbook_id)
            if payload.active_unit_index is None:
                set_learning_setting(conn, "active_unit_index", "0")

        if payload.daily_new_limit is not None:
            set_learning_setting(conn, "daily_new_limit", str(payload.daily_new_limit))
        if payload.daily_review_limit is not None:
            set_learning_setting(conn, "daily_review_limit", str(payload.daily_review_limit))
        if payload.active_unit_index is not None:
            book = get_learning_settings(conn)["active_wordbook_id"]
            if payload.active_unit_index and not conn.execute(
                "SELECT 1 FROM unit_words WHERE wordbook_id=? AND unit_index=? LIMIT 1",
                (book, payload.active_unit_index),
            ).fetchone():
                raise HTTPException(400, "当前词书不存在此单元")
            set_learning_setting(conn, "active_unit_index", str(payload.active_unit_index))

        active = get_learning_settings(conn)
        if active["active_wordbook_id"].startswith("ncebook_"):
            book_id=active["active_wordbook_id"]
            unit=int(active["active_unit_index"]) or 1
            source=conn.execute("SELECT lesson_id FROM lesson_words WHERE wordbook_id=? AND unit_index=? LIMIT 1",(book_id,unit)).fetchone()
            if source:
                set_learning_setting(conn,"nce_current",source["lesson_id"])
                set_learning_setting(conn,"active_unit_index",str(unit))
        return _build_overview(conn)


@router.post("/wordbooks/import-csv")
async def import_custom_wordbook(
    name: str = Form(..., min_length=1, max_length=60),
    cefr_level: str = Form(default="A2", max_length=20),
    subtitle: str = Form(default="", max_length=120),
    activate: bool = Form(default=True),
    file: UploadFile = File(...),
) -> dict:
    """Create a custom selectable wordbook from an uploaded CSV (word,meaning,phonetic,example)."""
    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="上传的 CSV 文件为空")

    try:
        text = raw_bytes.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = raw_bytes.decode("gbk", errors="ignore")

    reader = csv.DictReader(io.StringIO(text), strict=True)
    if not {"word", "meaning"}.issubset({x.strip().lower() for x in reader.fieldnames or []}):
        raise HTTPException(status_code=400, detail="CSV 必须包含表头：word,meaning,phonetic,example")

    book_id = f"custom_{uuid.uuid4().hex[:8]}"
    imported = 0
    linked = 0
    now_iso = datetime.now(timezone.utc).isoformat()

    with db_session() as conn:
        conn.execute(
            """
            INSERT INTO wordbooks (id, name, subtitle, category, cefr_level, stage_order, unit_size, description, is_builtin)
            VALUES (?, ?, ?, 'custom', ?, 0, 20, ?, 0)
            """,
            (
                book_id,
                name.strip(),
                subtitle.strip() or f"自定义导入词书 · {cefr_level.strip() or 'ALL'}",
                cefr_level.strip() or "ALL",
                f"由用户通过 CSV 导入创建的专属词书《{name.strip()}》。",
            ),
        )

        order_idx = 0
        for row in csv_rows(reader):
            if None in row:
                raise HTTPException(400, f"CSV 第 {reader.line_num} 行多出字段，含英文逗号的内容请用双引号包住。")
            norm = {(k or "").strip().lower(): (v or "").strip() for k, v in row.items()}
            word = norm.get("word", "").lower()
            meaning = norm.get("meaning", "")
            phonetic = norm.get("phonetic", "")
            example = norm.get("example", "") or norm.get("example_sentence", "")
            if not word or not meaning:
                continue

            existing = conn.execute("SELECT id FROM words WHERE word = ?", (word,)).fetchone()
            if existing is None:
                card_json, due_iso = create_initial_card_json()
                cur = conn.execute(
                    """
                    INSERT INTO words (word, phonetic, meaning, example_sentence, source, fsrs_card_json, due_date)
                    VALUES (?, ?, ?, ?, 'custom', ?, ?)
                    """,
                    (word, phonetic, meaning, example, card_json, due_iso),
                )
                word_id = int(cur.lastrowid)
                imported += 1
            else:
                word_id = int(existing["id"])

            add_to_notebook(conn, word_id)
            cur_link = conn.execute(
                """
                INSERT OR IGNORE INTO wordbook_words (wordbook_id, word_id, unit_index, order_index)
                VALUES (?, ?, ?, ?)
                """,
                (book_id, word_id, (order_idx // 20) + 1, order_idx),
            )
            if cur_link.rowcount > 0:
                linked += 1
                order_idx += 1

        if linked == 0:
            conn.execute("DELETE FROM wordbooks WHERE id = ?", (book_id,))
            raise HTTPException(status_code=400, detail="CSV 中未解析到有效的 word + meaning 词条")

        if activate:
            set_learning_setting(conn, "active_wordbook_id", book_id)
            set_learning_setting(conn, "active_unit_index", "0")

        wb_row = conn.execute("SELECT * FROM study_books WHERE id = ?", (book_id,)).fetchone()
        raw_settings = get_learning_settings(conn)
        daily_new_limit = int(raw_settings.get("daily_new_limit", "15"))
        wb_out = _build_wordbook_out(conn, wb_row, daily_new_limit, now_iso)

    return {
        "wordbook": wb_out,
        "imported": imported,
        "linked": linked,
    }


@router.get("/plan")
def get_study_plan():
    from services.study_plan import build_plan
    with db_session() as conn:
        return build_plan(conn)


@router.get("/guided-status")
def guided_status():
    """Only offer the course link after the separate content bundle and page are ready."""
    from config import settings
    manifest = settings.course_dir/"catalog.json"
    route = settings.base_dir/"frontend/src/app/course/page.tsx"
    return {"ready": route.is_file() and manifest.is_file() and manifest.stat().st_size > 0}
