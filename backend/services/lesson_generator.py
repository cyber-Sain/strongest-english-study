"""Local, zero-DeepSeek unit-synced listening lesson builder from pre-enriched wordbook data."""

import json
import sqlite3
import uuid

from services.audio_builder import build_multispeaker_mp3
from services.curriculum_sync import primary_cefr_token

_RATE_BY_CEFR = {
    "A1": ("-12%", 96),
    "A2": ("-5%", 122),
    "B1": ("+0%", 138),
    "B2": ("+0%", 145),
    "C1": ("+0%", 150),
}

_STYLE_LABELS = {
    "dialogue": "双人语境精听课",
    "podcast": "主播精讲播客课",
    "story": "连贯情境短文课",
}


def _extract_word_assets(conn: sqlite3.Connection, wordbook_id: str, unit_index: int) -> list[dict]:
    rows = conn.execute(
        """
        SELECT w.word, w.phonetic, w.meaning, w.example_sentence, w.detail_json
        FROM unit_words wbw
        JOIN words w ON w.id = wbw.word_id
        WHERE wbw.wordbook_id = ? AND wbw.unit_index = ?
        ORDER BY wbw.order_index ASC
        """,
        (wordbook_id, unit_index),
    ).fetchall()

    if not rows:
        rows = conn.execute(
            """
            SELECT w.word, w.phonetic, w.meaning, w.example_sentence, w.detail_json
            FROM unit_words wbw
            JOIN words w ON w.id = wbw.word_id
            WHERE wbw.wordbook_id = ?
            ORDER BY wbw.unit_index ASC, wbw.order_index ASC
            LIMIT 12
            """,
            (wordbook_id,),
        ).fetchall()

    assets: list[dict] = []
    for r in rows:
        word = str(r["word"]).strip()
        if not word:
            continue
        detail = {}
        if r["detail_json"]:
            try:
                detail = json.loads(r["detail_json"])
            except Exception:
                detail = {}

        examples = detail.get("examples") or []
        best_en = ""
        best_zh = ""
        for ex in examples:
            if isinstance(ex, dict) and str(ex.get("en") or "").strip():
                best_en = str(ex["en"]).strip()
                best_zh = str(ex.get("zh") or "").strip()
                break

        if not best_en and str(r["example_sentence"] or "").strip():
            best_en = str(r["example_sentence"]).strip()
            best_zh = f"重点词「{word}」例句（{r['meaning']}）"
        if not best_en:
            best_en = f"Let us practice using the word {word} clearly in daily life."
            best_zh = f"让我们在日常表达中清晰地练习使用「{word}」（{r['meaning']}）。"

        collocations = detail.get("collocations") or []
        root_info = detail.get("root_analysis") or {}
        assets.append(
            {
                "word": word,
                "meaning": str(r["meaning"] or "").strip(),
                "en": best_en,
                "zh": best_zh or f"重点词：{word}（{r['meaning']}）",
                "collocations": collocations,
                "root": root_info,
            }
        )
    return assets


async def generate_unit_listening_lesson(
    conn: sqlite3.Connection,
    wordbook_id: str,
    wordbook_name: str,
    cefr_level: str,
    unit_index: int,
    style: str = "dialogue",
) -> dict:
    """Synthesize a bilingual listening + grammar lesson directly from unit words & detail_json.

    Text comes from SQLite. Audio synthesis requires network access to Edge-TTS.
    """
    assets = _extract_word_assets(conn, wordbook_id, unit_index)
    if not assets:
        raise ValueError("当前词书单元暂无可用词条，请先切换有词条的单元或词书。")

    picked = assets[:8]
    target_words = [a["word"] for a in picked]
    cefr_token = primary_cefr_token(cefr_level)
    rate_str, wpm = _RATE_BY_CEFR.get(cefr_token, ("-5%", 122))

    # Build cohesive lines according to style
    lines: list[dict] = []
    short_book = wordbook_name.split("（")[0].strip()
    style_label = _STYLE_LABELS.get(style, "双人语境精听课")

    if style == "dialogue":
        lines.append(
            {
                "speaker": "Claire",
                "voice": "en-GB-SoniaNeural",
                "en": f"Welcome to Unit {unit_index}! Let's practice today's key words together.",
                "zh": f"欢迎来到第 {unit_index} 单元！让我们一起在语境中练习今天的核心词汇。",
            }
        )
        lines.append(
            {
                "speaker": "Mark",
                "voice": "en-GB-RyanNeural",
                "en": f"Sounds great! Listen closely to each sentence and repeat after us.",
                "zh": "听起来很棒！仔细听每一句话，并跟着我们大声跟读。",
            }
        )
        for idx, item in enumerate(picked):
            speaker = "Claire" if idx % 2 == 0 else "Mark"
            voice = "en-GB-SoniaNeural" if idx % 2 == 0 else "en-GB-RyanNeural"
            lines.append({"speaker": speaker, "voice": voice, "en": item["en"], "zh": item["zh"]})
        lines.append(
            {
                "speaker": "Claire",
                "voice": "en-GB-SoniaNeural",
                "en": f"Well done! Now try shadowing these {len(picked)} sentences once more.",
                "zh": f"干得漂亮！现在试着再影子跟读一遍这 {len(picked)} 个核心例句吧。",
            }
        )
    elif style == "podcast":
        lines.append(
            {
                "speaker": "Host",
                "voice": "en-US-AndrewNeural",
                "en": f"Hello and welcome to our {cefr_token} listening session for Unit {unit_index}.",
                "zh": f"你好，欢迎收听为 {cefr_token} 阶段第 {unit_index} 单元定制的语境精听课。",
            }
        )
        for idx, item in enumerate(picked):
            voice = "en-US-AndrewNeural" if idx % 2 == 0 else "en-GB-SoniaNeural"
            lines.append({"speaker": "Host", "voice": voice, "en": item["en"], "zh": item["zh"]})
        lines.append(
            {
                "speaker": "Host",
                "voice": "en-US-AndrewNeural",
                "en": "Try clicking any unfamiliar word in the transcript to review its roots.",
                "zh": "试着点击字幕里任何不熟悉的单词，查看它的词根拆解并巩固记忆。",
            }
        )
    else:  # story / connected flow
        connectors_en = [
            "First, notice this everyday situation.",
            "Right after that, consider this expression.",
            "Meanwhile, pay attention to the tone here.",
            "Finally, remember this practical sentence.",
        ]
        connectors_zh = [
            "首先，来听这个日常情景表达。",
            "紧接着，注意下面这句话的用法。",
            "同时，体会这里自然的语调。",
            "最后，记住这个非常实用的句子。",
        ]
        for idx, item in enumerate(picked):
            if idx % 2 == 0 and (idx // 2) < len(connectors_en):
                lines.append(
                    {
                        "speaker": "Narrator",
                        "voice": "en-GB-RyanNeural",
                        "en": connectors_en[idx // 2],
                        "zh": connectors_zh[idx // 2],
                    }
                )
            lines.append(
                {
                    "speaker": "Narrator",
                    "voice": "en-GB-SoniaNeural" if idx % 2 == 0 else "en-US-AriaNeural",
                    "en": item["en"],
                    "zh": item["zh"],
                }
            )

    # Build 3-4 authentic grammar/collocation/root notes from pre-enriched word details
    grammar_notes: list[dict] = []
    for item in picked:
        if len(grammar_notes) >= 4:
            break
        cols = item.get("collocations") or []
        root = item.get("root") or {}
        if cols and isinstance(cols[0], dict):
            phrase_str = " · ".join(str(c.get("phrase") or "") for c in cols[:2] if c.get("phrase"))
            mean_str = "；".join(
                f"{c.get('phrase')}（{c.get('meaning_zh')}）" for c in cols[:2] if c.get("phrase")
            )
            grammar_notes.append(
                {
                    "title": f"高频搭配：{item['word']}",
                    "pattern": phrase_str,
                    "explanation_zh": f"{item['meaning']}。常见搭配：{mean_str}。",
                }
            )
        elif isinstance(root, dict) and root.get("has_roots") and root.get("formula"):
            grammar_notes.append(
                {
                    "title": f"词根助记：{item['word']}",
                    "pattern": str(root.get("formula") or ""),
                    "explanation_zh": str(root.get("memory_tip") or root.get("origin_story") or item["meaning"]),
                }
            )
    if not grammar_notes:
        grammar_notes.append(
            {
                "title": f"Unit {unit_index} 核心词汇总览",
                "pattern": " / ".join(target_words[:5]),
                "explanation_zh": "先盲听抓取主干关键词，再切双语对照跟读语调，最后点选“用本课去练 AI 外教”强化输出。",
            }
        )

    slug = f"unit_{wordbook_id}_u{unit_index}_{uuid.uuid4().hex[:6]}"
    out_name, duration_sec, subtitles = await build_multispeaker_mp3(
        slug=slug,
        lines=lines,
        rate=rate_str,
        pause_sec=0.45,
    )

    title = f"[{short_book} · Unit {unit_index}] {style_label}"
    description = (
        f"围绕「{wordbook_name}」第 {unit_index} 单元词表生成（"
        f"{', '.join(target_words[:5])} 等 {len(target_words)} 词 · Edge-TTS 联网合成）。"
    )

    return {
        "title": title,
        "file_path": out_name,
        "media_type": "audio",
        "duration_sec": duration_sec,
        "wordbook_id": wordbook_id,
        "unit_index": unit_index,
        "cefr_level": cefr_level,
        "category": "单元定制",
        "source_tag": "本单元例句精听课 (Edge-TTS)",
        "source_url": "",
        "description": description,
        "target_words": target_words,
        "grammar_notes": grammar_notes,
        "wpm": wpm,
        "subtitles": subtitles,
    }
