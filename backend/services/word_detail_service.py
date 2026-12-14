"""Word detail parser and hybrid LLM enrichment service (BuBeiDanCi VIP style)."""

import asyncio
import json
import re
from datetime import datetime, timezone
from typing import Any

from openai import APIConnectionError, APITimeoutError, AsyncOpenAI, AuthenticationError, BadRequestError

from config import settings
from database import db_session
from models import (
    MorphemePart,
    RootAnalysis,
    WordCollocation,
    WordDefinition,
    WordDetail,
    WordExample,
    WordFamilyItem,
    WordSynonym,
)
from services.llm_service import LLMUnavailableError, _parse_json_response

_POS_SPLIT_RE = re.compile(
    r"(?:^|(?<=[\s,，;；。\.\)\]]))\b(art|aux|vt|vi|v|n|adj|adv|prep|conj|pron|det|num|int)\.",
    re.IGNORECASE,
)
_HAS_POS_PREFIX_RE = re.compile(
    r"^\s*(art|aux|vt|vi|v|n|adj|adv|prep|conj|pron|det|num|int)\.",
    re.IGNORECASE,
)

_ENRICH_LOCKS: dict[int, asyncio.Lock] = {}
_ENRICH_LOCKS_GUARD = asyncio.Lock()
_DB_WRITE_LOCK = asyncio.Lock()


async def _get_word_lock(word_id: int) -> asyncio.Lock:
    async with _ENRICH_LOCKS_GUARD:
        lock = _ENRICH_LOCKS.get(word_id)
        if lock is None:
            lock = asyncio.Lock()
            _ENRICH_LOCKS[word_id] = lock
        return lock


def parse_raw_meaning_to_definitions(meaning: str) -> list[WordDefinition]:
    """Deterministically parse packed CSV POS strings into structured WordDefinition items."""
    raw = (meaning or "").strip()
    if not raw:
        return []

    matches = list(_POS_SPLIT_RE.finditer(raw))
    if not matches:
        cleaned = raw.strip(" ,，;；")
        return [WordDefinition(pos="", meaning_zh=cleaned)] if cleaned else []

    defs: list[WordDefinition] = []
    # If there is leading text before the first POS tag
    leading = raw[: matches[0].start()].strip(" ,，;；")
    if leading:
        defs.append(WordDefinition(pos="", meaning_zh=leading))

    for i, m in enumerate(matches):
        pos_tag = m.group(1).lower() + "."
        start = m.end()
        end = matches[i + 1].start() if i + 1 < len(matches) else len(raw)
        chunk = raw[start:end].strip(" ,，;；")
        if chunk:
            # Normalize comma lists to clean Chinese semicolons where appropriate
            chunk = re.sub(r"\s*,\s*", "；", chunk)
            defs.append(WordDefinition(pos=pos_tag, meaning_zh=chunk))

    return defs or [WordDefinition(pos="", meaning_zh=raw)]


def build_fallback_detail(row: Any) -> WordDetail:
    """Build an immediate, clean WordDetail from raw DB fields without calling an LLM."""
    phonetic = (row["phonetic"] or "").strip()
    meaning = (row["meaning"] or "").strip()
    example = (row["example_sentence"] or "").strip()
    source = (row["source"] or "ngsl").strip().upper()

    defs = parse_raw_meaning_to_definitions(meaning)
    examples = [WordExample(en=example, zh="")] if example else []
    tags = [source] if source else []

    return WordDetail(
        uk_phonetic=phonetic,
        us_phonetic=phonetic,
        level_tags=tags,
        definitions=defs,
        root_analysis=None,
        word_family=[],
        collocations=[],
        examples=examples,
        word_forms=[],
        synonyms=[],
        enriched=False,
    )


def _coerce_detail(raw_dict: dict[str, Any], row: Any) -> WordDetail:
    """Safely coerce parsed JSON into a validated WordDetail object."""
    fallback = build_fallback_detail(row)

    defs: list[WordDefinition] = []
    for item in raw_dict.get("definitions") or []:
        if isinstance(item, dict) and str(item.get("meaning_zh") or "").strip():
            defs.append(
                WordDefinition(
                    pos=str(item.get("pos") or "").strip(),
                    meaning_zh=str(item.get("meaning_zh") or "").strip(),
                    meaning_en=str(item.get("meaning_en") or "").strip(),
                )
            )
    if not defs:
        defs = fallback.definitions

    ra_raw = raw_dict.get("root_analysis")
    root_analysis: RootAnalysis | None = None
    if isinstance(ra_raw, dict):
        parts: list[MorphemePart] = []
        for p in ra_raw.get("parts") or []:
            if isinstance(p, dict) and str(p.get("part") or "").strip():
                kind = str(p.get("kind") or "root").strip().lower()
                if kind not in ("prefix", "root", "suffix", "stem"):
                    kind = "root"
                parts.append(
                    MorphemePart(
                        part=str(p.get("part") or "").strip(),
                        kind=kind,  # type: ignore[arg-type]
                        meaning=str(p.get("meaning") or "").strip(),
                    )
                )
        has_roots = bool(ra_raw.get("has_roots")) and len(parts) > 0
        root_analysis = RootAnalysis(
            has_roots=has_roots,
            formula=str(ra_raw.get("formula") or "").strip() if has_roots else "",
            parts=parts if has_roots else [],
            origin_story=str(ra_raw.get("origin_story") or "").strip(),
            memory_tip=str(ra_raw.get("memory_tip") or "").strip(),
        )

    word_family: list[WordFamilyItem] = []
    for wf in (raw_dict.get("word_family") or [])[:5]:
        if isinstance(wf, dict) and str(wf.get("word") or "").strip():
            word_family.append(
                WordFamilyItem(
                    word=str(wf.get("word") or "").strip(),
                    pos=str(wf.get("pos") or "").strip(),
                    meaning_zh=str(wf.get("meaning_zh") or "").strip(),
                )
            )

    collocations: list[WordCollocation] = []
    for col in (raw_dict.get("collocations") or [])[:5]:
        if isinstance(col, dict) and str(col.get("phrase") or "").strip():
            collocations.append(
                WordCollocation(
                    phrase=str(col.get("phrase") or "").strip(),
                    meaning_zh=str(col.get("meaning_zh") or "").strip(),
                )
            )

    examples: list[WordExample] = []
    for ex in (raw_dict.get("examples") or [])[:4]:
        if isinstance(ex, dict) and str(ex.get("en") or "").strip():
            examples.append(
                WordExample(
                    en=str(ex.get("en") or "").strip(),
                    zh=str(ex.get("zh") or "").strip(),
                )
            )
    if not examples:
        examples = fallback.examples

    word_forms = [
        str(f).strip()
        for f in (raw_dict.get("word_forms") or [])[:5]
        if str(f).strip()
    ]

    synonyms: list[WordSynonym] = []
    for syn in (raw_dict.get("synonyms") or [])[:3]:
        if isinstance(syn, dict) and str(syn.get("word") or "").strip():
            synonyms.append(
                WordSynonym(
                    word=str(syn.get("word") or "").strip(),
                    diff_zh=str(syn.get("diff_zh") or "").strip(),
                )
            )

    level_tags = [
        str(t).strip()
        for t in (raw_dict.get("level_tags") or [])[:4]
        if str(t).strip()
    ] or fallback.level_tags

    uk_phonetic = str(raw_dict.get("uk_phonetic") or "").strip() or fallback.uk_phonetic
    us_phonetic = str(raw_dict.get("us_phonetic") or "").strip() or fallback.us_phonetic

    return WordDetail(
        uk_phonetic=uk_phonetic,
        us_phonetic=us_phonetic,
        level_tags=level_tags,
        definitions=defs,
        root_analysis=root_analysis,
        word_family=word_family,
        collocations=collocations,
        examples=examples,
        word_forms=word_forms,
        synonyms=synonyms,
        enriched=True,
    )


def parse_word_detail(row: Any) -> WordDetail:
    """Return cached enriched WordDetail if present, else deterministic fallback."""
    raw_json = ""
    try:
        raw_json = (row["detail_json"] or "").strip()
    except (KeyError, IndexError):
        raw_json = ""

    if raw_json:
        try:
            parsed = json.loads(raw_json)
            if isinstance(parsed, dict):
                return _coerce_detail(parsed, row)
        except Exception:
            pass
    return build_fallback_detail(row)


def _llm_client() -> AsyncOpenAI:
    return AsyncOpenAI(
        base_url=settings.llm_base_url,
        api_key=settings.llm_api_key or "ollama",
        timeout=60.0,
    )


def _build_enrich_system_prompt() -> str:
    return (
        "You are an expert bilingual English lexicographer & etymology teacher designing VIP vocabulary cards "
        "(modeled after BuBeiDanCi / 不背单词 最高级会员版) for Chinese English learners.\n"
        "For EACH given English word, produce rich, accurate, strictly verified JSON data.\n\n"
        "CRITICAL RULES:\n"
        "1. `definitions`: Cover ALL common parts of speech (n., v./vt./vi., adj., adv., prep., conj., pron., etc.) "
        "with accurate Chinese meanings (`meaning_zh`) and concise learner-friendly English explanations (`meaning_en`).\n"
        "2. `root_analysis`: ONLY set `has_roots: true` and populate `parts` + `formula` when the word has GENUINE "
        "etymological prefixes/roots/suffixes or clear compound morphemes (e.g., `com- + fort + -able`, `de- + cide + -ion`, "
        "`pre- + pare`, `re- + member`). NEVER fabricate fake roots for basic atomic/function words like `the`, `in`, `coffee`, `sun`, `water`: "
        "for those, set `has_roots: false`, `formula: \"\"`, `parts: []`, and still provide an authentic `origin_story` & vivid `memory_tip`.\n"
        "3. `uk_phonetic` and `us_phonetic`: Standard IPA wrapped in `/.../`.\n"
        "4. `word_family`: 2-4 authentic derived/related words with `word`, `pos`, `meaning_zh`.\n"
        "5. `collocations`: 2-4 high-frequency natural phrases with `phrase`, `meaning_zh`.\n"
        "6. `examples`: 2 natural A1-B1 bilingual sentences (`en`, `zh`). If an existing example is provided in the input, keep it as example #1 and translate it accurately to Chinese, then add 1 fresh practical sentence.\n"
        "7. `word_forms`: Inflections labeled in Chinese (e.g. `复数: decisions`, `过去式: prepared`, `比较级: more comfortable`), or `[]` if invariable.\n"
        "8. `synonyms`: 1-2 synonyms or easily confused words with `diff_zh` explaining the nuance.\n"
        "9. `level_tags`: 2-3 tags such as CEFR (`A1`/`A2`/`B1`) and exam tags (`NGSL`/`中考`/`高考`/`四级`).\n\n"
        "Output STRICT VALID JSON ONLY in the shape:\n"
        '{"items": [{"word": "...", "uk_phonetic": "/.../", "us_phonetic": "/.../", '
        '"level_tags": ["A1", "NGSL"], '
        '"definitions": [{"pos": "v.", "meaning_zh": "...", "meaning_en": "..."}], '
        '"root_analysis": {"has_roots": true, "formula": "pre- (提前) + pare (准备)", '
        '"parts": [{"part": "pre-", "kind": "prefix", "meaning": "提前、预先"}, {"part": "pare", "kind": "root", "meaning": "安排、准备"}], '
        '"origin_story": "...", "memory_tip": "..."}, '
        '"word_family": [{"word": "preparation", "pos": "n.", "meaning_zh": "准备；筹备"}], '
        '"collocations": [{"phrase": "prepare for...", "meaning_zh": "为……做准备"}], '
        '"examples": [{"en": "...", "zh": "..."}], '
        '"word_forms": ["过去式: prepared", "过去分词: prepared"], '
        '"synonyms": [{"word": "ready", "diff_zh": "..."}]}]}'
    )


async def _call_llm_enrich_batch(rows: list[Any]) -> dict[str, dict[str, Any]]:
    """Call LLM once for up to 8 words with retry/backoff and return {lowercase_word: raw_dict}."""
    entries = []
    for r in rows:
        entries.append(
            {
                "word": r["word"],
                "existing_phonetic": r["phonetic"] or "",
                "existing_meaning": r["meaning"] or "",
                "existing_example": r["example_sentence"] or "",
            }
        )

    user_prompt = (
        "Generate complete word detail cards for the following words:\n"
        + json.dumps(entries, ensure_ascii=False)
    )
    messages = [
        {"role": "system", "content": _build_enrich_system_prompt()},
        {"role": "user", "content": user_prompt},
    ]

    client = _llm_client()
    last_exc: Exception | None = None
    for attempt, backoff in enumerate((2.0, 5.0, 0.0), start=1):
        try:
            try:
                resp = await client.chat.completions.create(
                    model=settings.llm_model,
                    messages=messages,
                    temperature=0.2,
                    max_tokens=6000,
                    response_format={"type": "json_object"},
                )
            except BadRequestError:
                resp = await client.chat.completions.create(
                    model=settings.llm_model,
                    messages=messages,
                    temperature=0.2,
                    max_tokens=6000,
                )

            raw_text = resp.choices[0].message.content or ""
            parsed = _parse_json_response(raw_text)
            items = parsed.get("items")
            if items is None and isinstance(parsed, dict) and "word" in parsed:
                items = [parsed]
            if not isinstance(items, list):
                raise ValueError("LLM returned unexpected JSON structure without 'items' array")

            out: dict[str, dict[str, Any]] = {}
            for item in items:
                if isinstance(item, dict) and item.get("word"):
                    out[str(item["word"]).strip().lower()] = item
            return out
        except AuthenticationError as exc:
            raise LLMUnavailableError(
                f"LLM 鉴权失败 ({settings.llm_base_url})：{exc}"
            ) from exc
        except (APIConnectionError, APITimeoutError, Exception) as exc:
            last_exc = exc
            if attempt < 3:
                await asyncio.sleep(backoff)
                continue
            if isinstance(exc, (APIConnectionError, APITimeoutError)):
                raise LLMUnavailableError(
                    f"无法连接本地/云端 LLM ({settings.llm_base_url}) 以生成词根与完整词义：{exc}"
                ) from exc
            raise exc

    raise LLMUnavailableError(f"LLM 请求失败：{last_exc}")


def _persist_enriched_detail(word_id: int, raw_dict: dict[str, Any]) -> Any:
    """Validate and save enriched detail JSON into SQLite and return updated row."""
    now_iso = datetime.now(timezone.utc).isoformat()
    with db_session() as conn:
        row = conn.execute("SELECT * FROM words WHERE id = ?", (word_id,)).fetchone()
        if row is None:
            return None

        detail = _coerce_detail(raw_dict, row)
        detail_payload = detail.model_dump()
        detail_json_str = json.dumps(detail_payload, ensure_ascii=False)

        new_phonetic = (row["phonetic"] or "").strip() or detail.us_phonetic or detail.uk_phonetic
        new_example = (row["example_sentence"] or "").strip() or (
            detail.examples[0].en if detail.examples else ""
        )

        # Upgrade bare starter meanings (lacking POS prefix) into clean POS-annotated summary
        current_meaning = (row["meaning"] or "").strip()
        new_meaning = current_meaning
        if current_meaning and not _HAS_POS_PREFIX_RE.match(current_meaning) and detail.definitions:
            parts = []
            for d in detail.definitions[:2]:
                prefix = f"{d.pos} " if d.pos else ""
                parts.append(f"{prefix}{d.meaning_zh}")
            summarized = "；".join(parts)
            if summarized:
                new_meaning = summarized[:280]

        conn.execute(
            """
            UPDATE words
            SET detail_json = ?,
                enriched_at = ?,
                phonetic = ?,
                example_sentence = ?,
                meaning = ?
            WHERE id = ?
            """,
            (detail_json_str, now_iso, new_phonetic, new_example, new_meaning, word_id),
        )
        return conn.execute("SELECT * FROM words WHERE id = ?", (word_id,)).fetchone()


async def enrich_words_batch(
    word_ids: list[int],
    force: bool = False,
    chunk_size: int = 6,
) -> list[Any]:
    """Enrich a list of word IDs (deduplicated & chunked) and return updated rows."""
    chunk_size = max(1, min(8, int(chunk_size)))
    unique_ids = list(dict.fromkeys(int(wid) for wid in word_ids))
    if not unique_ids:
        return []

    placeholders = ",".join("?" for _ in unique_ids)
    with db_session() as conn:
        rows = conn.execute(
            f"SELECT * FROM words WHERE id IN ({placeholders})",
            unique_ids,
        ).fetchall()
    row_by_id = {r["id"]: r for r in rows}

    to_enrich: list[Any] = []
    for wid in unique_ids:
        r = row_by_id.get(wid)
        if r is None:
            continue
        has_detail = bool((r["detail_json"] or "").strip())
        if force or not has_detail:
            to_enrich.append(r)

    for i in range(0, len(to_enrich), chunk_size):
        chunk = to_enrich[i : i + chunk_size]
        locks = [await _get_word_lock(r["id"]) for r in chunk]
        ordered = sorted(zip(chunk, locks), key=lambda pair: pair[0]["id"])
        acquired: list[asyncio.Lock] = []
        try:
            for _, lk in ordered:
                await lk.acquire()
                acquired.append(lk)

            pending: list[Any] = []
            with db_session() as conn:
                for r in chunk:
                    fresh = conn.execute("SELECT * FROM words WHERE id = ?", (r["id"],)).fetchone()
                    if fresh is not None and (force or not (fresh["detail_json"] or "").strip()):
                        pending.append(fresh)

            if pending:
                result_map = await _call_llm_enrich_batch(pending)
                missing_rows: list[Any] = []
                async with _DB_WRITE_LOCK:
                    for r in pending:
                        w_lower = r["word"].strip().lower()
                        item = result_map.get(w_lower)
                        if item:
                            _persist_enriched_detail(r["id"], item)
                        else:
                            missing_rows.append(r)

                # Single fallback retry for any words omitted by the batch response
                if 0 < len(missing_rows) <= 3:
                    try:
                        retry_map = await _call_llm_enrich_batch(missing_rows)
                        async with _DB_WRITE_LOCK:
                            for r in missing_rows:
                                item = retry_map.get(r["word"].strip().lower())
                                if item:
                                    _persist_enriched_detail(r["id"], item)
                    except Exception:
                        pass
        finally:
            for lk in reversed(acquired):
                lk.release()

    with db_session() as conn:
        updated_rows = conn.execute(
            f"SELECT * FROM words WHERE id IN ({placeholders})",
            unique_ids,
        ).fetchall()
    updated_map = {r["id"]: r for r in updated_rows}
    return [updated_map[wid] for wid in unique_ids if wid in updated_map]


async def enrich_single_word(word_id: int, force: bool = False) -> Any:
    """Enrich a single word by ID and return the updated SQLite row."""
    rows = await enrich_words_batch([word_id], force=force)
    return rows[0] if rows else None
