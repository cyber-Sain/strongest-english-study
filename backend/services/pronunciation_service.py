"""Local zero-API pronunciation & rhythm evaluator built on Faster-Whisper word probabilities."""

import json
import re
import sqlite3
from difflib import SequenceMatcher
from typing import Iterable

_CONTRACTIONS: dict[str, list[str]] = {
    "don't": ["do", "not"],
    "doesn't": ["does", "not"],
    "didn't": ["did", "not"],
    "can't": ["can", "not"],
    "won't": ["will", "not"],
    "isn't": ["is", "not"],
    "aren't": ["are", "not"],
    "wasn't": ["was", "not"],
    "weren't": ["were", "not"],
    "haven't": ["have", "not"],
    "hasn't": ["has", "not"],
    "couldn't": ["could", "not"],
    "wouldn't": ["would", "not"],
    "shouldn't": ["should", "not"],
    "i'm": ["i", "am"],
    "you're": ["you", "are"],
    "we're": ["we", "are"],
    "they're": ["they", "are"],
    "it's": ["it", "is"],
    "that's": ["that", "is"],
    "there's": ["there", "is"],
    "what's": ["what", "is"],
    "who's": ["who", "is"],
    "he's": ["he", "is"],
    "she's": ["she", "is"],
    "i've": ["i", "have"],
    "we've": ["we", "have"],
    "you've": ["you", "have"],
    "they've": ["they", "have"],
    "i'll": ["i", "will"],
    "you'll": ["you", "will"],
    "we'll": ["we", "will"],
    "they'll": ["they", "will"],
    "i'd": ["i", "would"],
    "you'd": ["you", "would"],
    "we'd": ["we", "would"],
    "let's": ["let", "us"],
}

_NUMBER_WORDS: dict[str, str] = {
    "0": "zero", "1": "one", "2": "two", "3": "three", "4": "four", "5": "five",
    "6": "six", "7": "seven", "8": "eight", "9": "nine", "10": "ten",
    "11": "eleven", "12": "twelve", "13": "thirteen", "14": "fourteen", "15": "fifteen",
    "16": "sixteen", "17": "seventeen", "18": "eighteen", "19": "nineteen", "20": "twenty",
    "1st": "first", "2nd": "second", "3rd": "third", "4th": "fourth", "5th": "fifth",
}

_BUILTIN_IPA: dict[str, str] = {
    "the": "/ðiː/", "a": "/ə/", "an": "/ən/", "and": "/ænd/", "or": "/ɔːr/", "but": "/bʌt/",
    "is": "/ɪz/", "are": "/ɑːr/", "am": "/æm/", "was": "/wɒz/", "were": "/wɜːr/",
    "be": "/biː/", "been": "/biːn/", "have": "/hæv/", "has": "/hæz/", "had": "/hæd/",
    "do": "/duː/", "does": "/dʌz/", "did": "/dɪd/", "not": "/nɒt/", "no": "/nəʊ/", "yes": "/jes/",
    "i": "/aɪ/", "you": "/juː/", "he": "/hiː/", "she": "/ʃiː/", "it": "/ɪt/", "we": "/wiː/", "they": "/ðeɪ/",
    "my": "/maɪ/", "your": "/jɔːr/", "his": "/hɪz/", "her": "/hɜːr/", "our": "/aʊər/", "their": "/ðeər/",
    "this": "/ðɪs/", "that": "/ðæt/", "these": "/ðiːz/", "those": "/ðəʊz/",
    "there": "/ðeər/", "here": "/hɪər/", "where": "/weər/", "when": "/wen/", "what": "/wɒt/", "which": "/wɪtʃ/",
    "with": "/wɪð/", "without": "/wɪˈðaʊt/", "within": "/wɪˈðɪn/", "for": "/fɔːr/", "from": "/frɒm/",
    "in": "/ɪn/", "on": "/ɒn/", "at": "/æt/", "to": "/tuː/", "of": "/ɒv/", "by": "/baɪ/", "as": "/æz/",
    "think": "/θɪŋk/", "thought": "/θɔːt/", "three": "/θriː/", "through": "/θruː/", "thank": "/θæŋk/",
    "thanks": "/θæŋks/", "thing": "/θɪŋ/", "both": "/bəʊθ/", "month": "/mʌnθ/", "earth": "/ɜːθ/",
    "breathe": "/briːð/", "breath": "/breθ/", "weather": "/ˈweðər/", "together": "/təˈɡeðər/",
    "sheep": "/ʃiːp/", "ship": "/ʃɪp/", "leave": "/liːv/", "live": "/lɪv/", "seat": "/siːt/", "sit": "/sɪt/",
    "feel": "/fiːl/", "fill": "/fɪl/", "reach": "/riːtʃ/", "rich": "/rɪtʃ/", "bad": "/bæd/", "bed": "/bed/",
    "man": "/mæn/", "men": "/men/", "full": "/fʊl/", "fool": "/fuːl/", "pull": "/pʊl/", "pool": "/puːl/",
    "right": "/raɪt/", "light": "/laɪt/", "read": "/riːd/", "lead": "/liːd/", "world": "/wɜːrld/",
    "word": "/wɜːrd/", "work": "/wɜːrk/", "walk": "/wɔːk/", "very": "/ˈveri/", "well": "/wel/",
    "will": "/wɪl/", "would": "/wʊd/", "could": "/kʊd/", "should": "/ʃʊd/", "can": "/kæn/",
    "must": "/mʌst/", "may": "/meɪ/", "might": "/maɪt/", "also": "/ˈɔːlsəʊ/", "only": "/ˈəʊnli/",
    "first": "/fɜːrst/", "second": "/ˈsekənd/", "good": "/ɡʊd/", "great": "/ɡreɪt/", "new": "/njuː/",
    "old": "/əʊld/", "time": "/taɪm/", "day": "/deɪ/", "people": "/ˈpiːpl/", "way": "/weɪ/",
    "make": "/meɪk/", "take": "/teɪk/", "come": "/kʌm/", "go": "/ɡəʊ/", "see": "/siː/", "know": "/nəʊ/",
    "say": "/seɪ/", "tell": "/tel/", "speak": "/spiːk/", "talk": "/tɔːk/", "listen": "/ˈlɪsn/",
    "present": "/ˈpreznt/", "record": "/ˈrekɔːrd/", "project": "/ˈprɒdʒekt/", "contrast": "/ˈkɒntrɑːst/",
}


def strip_speaker_prefix(text: str) -> str:
    """Remove leading speaker tags like 'Claire:' or 'Host 1:' from dialogue subtitles."""
    return re.sub(r"^[A-Za-z][A-Za-z0-9\s\-]{0,20}:\s*", "", (text or "").strip())


def tokenize_for_alignment(text: str, expand_contractions: bool = True) -> list[dict]:
    """Return ordered list of {'display': raw_token, 'norm': normalized_word}."""
    cleaned = strip_speaker_prefix(text).replace("’", "'").replace("‘", "'")
    raw_tokens = re.findall(r"[A-Za-z0-9]+(?:'[A-Za-z]+)?", cleaned)
    out: list[dict] = []
    for group, raw in enumerate(raw_tokens):
        low = raw.lower()
        if low in _NUMBER_WORDS:
            low = _NUMBER_WORDS[low]
        if expand_contractions and low in _CONTRACTIONS:
            parts = _CONTRACTIONS[low]
            for idx, p in enumerate(parts):
                out.append({"display": raw, "norm": p, "group": group})
        else:
            norm = low.replace("'", "")
            if norm in _NUMBER_WORDS:
                norm = _NUMBER_WORDS[norm]
            if norm:
                out.append({"display": raw, "norm": norm, "group": group})
    return out


def _normalize_hyp_words(asr_words: list[dict]) -> list[dict]:
    out: list[dict] = []
    for item in asr_words:
        raw = str(item.get("word") or "").strip()
        start = float(item.get("start") or 0.0)
        end = float(item.get("end") or start)
        prob = float(item.get("prob") or 0.0)
        raw = raw.replace("’", "'").replace("‘", "'")
        parts = re.findall(r"[A-Za-z0-9]+(?:'[A-Za-z]+)?", raw)
        if not parts:
            continue
        for p in parts:
            group = len(out)
            low = p.lower()
            if low in _NUMBER_WORDS:
                low = _NUMBER_WORDS[low]
            if low in _CONTRACTIONS:
                for sub in _CONTRACTIONS[low]:
                    out.append({"display": p, "group": group, "norm": sub, "start": start, "end": end, "prob": prob})
            else:
                norm = low.replace("'", "")
                if norm in _NUMBER_WORDS:
                    norm = _NUMBER_WORDS[norm]
                if norm:
                    out.append({"display": p, "group": group, "norm": norm, "start": start, "end": end, "prob": prob})
    return out


def lookup_ipa_map(conn: sqlite3.Connection | None, words: Iterable[str]) -> dict[str, str]:
    """Look up IPA strings from local SQLite words table + built-in function word dict."""
    ipa_map: dict[str, str] = {}
    unique = {w.lower().strip() for w in words if w and w.strip()}
    for w in unique:
        if w in _BUILTIN_IPA:
            ipa_map[w] = _BUILTIN_IPA[w]
    if conn is not None and unique:
        placeholders = ",".join("?" for _ in unique)
        rows = conn.execute(
            f"SELECT word, phonetic, detail_json FROM words WHERE word IN ({placeholders})",
            tuple(unique),
        ).fetchall()
        for r in rows:
            lw = str(r["word"]).lower()
            ph = (r["phonetic"] or "").strip()
            if not ph and r["detail_json"]:
                try:
                    d = json.loads(r["detail_json"])
                    ph = (d.get("uk_phonetic") or d.get("us_phonetic") or "").strip()
                except Exception:
                    ph = ""
            if ph:
                ipa_map[lw] = ph
    return ipa_map


def _word_tip(target: str, status: str, spoken: str, prob: float) -> str:
    if status == "good":
        return ""
    if status == "missed":
        return f"漏读了「{target}」，跟读时留意弱读音节也不要吞掉。"
    lw = target.lower()
    if status == "weak":
        if spoken and spoken.lower() != lw:
            return f"音近偏差：把「{target}」读成了「{spoken}」，注意元/辅音对比。"
        return f"读音置信度偏低（{round(prob * 100)}%），留意重音或词尾收音。"
    # wrong
    if "th" in lw:
        return f"「{target}」含 th 咬舌音 /θ/ 或 /ð/，注意舌尖轻抵上下齿间。"
    return f"识别为「{spoken or '?'}」，点击该词先听原音再跟读纠正。"


def _build_tips_zh(
    word_diffs: list[dict],
    accuracy_score: int,
    fluency_score: int,
    ref_wpm: int,
    user_wpm: int,
    long_pauses: int,
) -> list[str]:
    tips: list[str] = []
    trouble = [w for w in word_diffs if w["status"] in ("weak", "wrong", "missed")]

    th_words = [w["target"] for w in trouble if "th" in w["target"].lower()]
    if th_words:
        tips.append(f"咬舌音注意：{'、'.join(th_words[:3])} 中的 th 需轻咬舌尖送气或震动。")

    rl_words = [
        w["target"]
        for w in trouble
        if any(p in w["target"].lower() for p in ("r", "l")) and w["status"] in ("weak", "wrong")
    ]
    if len(rl_words) >= 2:
        tips.append(f"舌位提示：注意 {'、'.join(rl_words[:3])} 中 /r/（舌尖悬空微卷）与 /l/（舌尖抵上齿龈）的区别。")

    vowel_pairs = {"sheep", "ship", "leave", "live", "seat", "sit", "feel", "fill", "bad", "bed", "man", "men", "full", "fool"}
    vp_hit = [w["target"] for w in trouble if w["target"].lower() in vowel_pairs]
    if vp_hit:
        tips.append(f"长短元音对比：{'、'.join(vp_hit[:3])} 需拉足长元音或收紧短元音。")

    missed_words = [w["target"] for w in word_diffs if w["status"] == "missed"]
    if missed_words:
        tips.append(f"完整度建议：漏掉了 {'、'.join(missed_words[:4])}，可先点「单句循环」放慢到 0.9x 听清节奏。")

    if long_pauses >= 2 or (user_wpm > 0 and ref_wpm > 0 and user_wpm < ref_wpm * 0.72):
        tips.append(f"流畅度建议：原声语速约 {ref_wpm} 词/分，你本次约 {user_wpm} 词/分，试着把意群连起来读减少卡顿。")
    elif user_wpm > 0 and ref_wpm > 0 and user_wpm > ref_wpm * 1.45:
        tips.append(f"节奏提示：你的语速偏快（{user_wpm} vs {ref_wpm} 词/分），重读词可适当放慢拉长。")

    if not tips:
        if accuracy_score >= 88 and fluency_score >= 82:
            tips.append("识别结果与原句匹配，节奏接近原声，可以挑战盲听或加速 1.15x 巩固。")
        else:
            tips.append("整体不错！点击上方标黄/标红的单词可单独听标准发音并重试一次。")
    return tips[:4]


def _display_words(words):
    # Expansion is an alignment detail. Present each original token only once.
    return [h for i,h in enumerate(words) if not i or h.get("group",i) != words[i-1].get("group",i-1)]


def _display_diffs(tokens, diffs, ipa_map):
    result = {}
    priority = {"good": 0, "weak": 1, "wrong": 2, "missed": 3}
    for token, diff in zip(tokens, diffs):
        k = token["group"]
        if k not in result or priority[diff["status"]] > priority[result[k]["status"]]:
            result[k] = diff
            if "'" in token["display"]:
                diff["ipa"] = (ipa_map or {}).get(token["display"].lower(), "")
    return list(result.values())


def evaluate_aligned_words(
    target_text: str,
    hyp_words_norm: list[dict],
    spoken_text: str,
    ref_start: float = 0.0,
    ref_end: float = 0.0,
    ipa_map: dict[str, str] | None = None,
) -> dict:
    """Core word alignment, 4-dimension scoring, and Chinese feedback given normalized hyp words."""
    ref_tokens = tokenize_for_alignment(target_text, expand_contractions=True)
    ref_count = len(_display_words(ref_tokens))
    if not ref_tokens:
        return {
            "target_text": strip_speaker_prefix(target_text),
            "spoken_text": spoken_text,
            "overall_score": 0,
            "accuracy_score": 0,
            "clarity_score": 0,
            "completeness_score": 0,
            "fluency_score": 0,
            "ref_wpm": 0,
            "user_wpm": 0,
            "user_duration_sec": 0.0,
            "words": [],
            "extra_words": [],
            "tips_zh": ["当前句子未检测到可评测英文单词。"],
        }

    ref_norms = [t["norm"] for t in ref_tokens]
    hyp_norms = [h["norm"] for h in hyp_words_norm]

    if not hyp_norms:
        diffs = [
            {
                "target": t["display"],
                "spoken": "",
                "status": "missed",
                "confidence": 0.0,
                "ipa": (ipa_map or {}).get(t["norm"], ""),
                "tip_zh": "未检测到清晰语音，请靠近麦克风重试。",
            }
            for t in ref_tokens
        ]
        return {
            "target_text": strip_speaker_prefix(target_text),
            "spoken_text": spoken_text,
            "overall_score": 0,
            "accuracy_score": 0,
            "clarity_score": 0,
            "completeness_score": 0,
            "fluency_score": 0,
            "ref_wpm": round((ref_count / max(0.8, ref_end - ref_start)) * 60) if ref_end > ref_start else 125,
            "user_wpm": 0,
            "user_duration_sec": 0.0,
            "words": _display_diffs(ref_tokens, diffs, ipa_map),
            "extra_words": [],
            "tips_zh": ["没有识别到清晰的英语发音，请检查麦克风输入音量或放慢语速重试。"],
        }

    matcher = SequenceMatcher(None, ref_norms, hyp_norms, autojunk=False)
    word_diffs: list[dict] = []
    extra_words: list[str] = []
    matched_probs: list[float] = []

    good_cnt = 0
    weak_cnt = 0
    wrong_cnt = 0

    for tag, i1, i2, j1, j2 in matcher.get_opcodes():
        if tag == "equal":
            for r_idx, h_idx in zip(range(i1, i2), range(j1, j2)):
                rt = ref_tokens[r_idx]
                hw = hyp_words_norm[h_idx]
                prob = float(hw.get("prob") or 0.0)
                matched_probs.append(prob)
                if prob >= 0.72:
                    status = "good"
                    good_cnt += 1
                else:
                    status = "weak"
                    weak_cnt += 1
                word_diffs.append(
                    {
                        "target": rt["display"],
                        "spoken": hw["display"],
                        "status": status,
                        "confidence": round(prob, 3),
                        "ipa": (ipa_map or {}).get(rt["norm"], ""),
                        "tip_zh": _word_tip(rt["display"], status, hw["display"], prob),
                    }
                )
        elif tag == "replace":
            r_len = i2 - i1
            h_len = j2 - j1
            paired = min(r_len, h_len)
            for k in range(paired):
                rt = ref_tokens[i1 + k]
                hw = hyp_words_norm[j1 + k]
                prob = float(hw.get("prob") or 0.0)
                sim = SequenceMatcher(None, rt["norm"], hw["norm"]).ratio()
                if sim >= 0.65:
                    status = "weak"
                    weak_cnt += 1
                    matched_probs.append(max(0.45, prob * 0.8))
                else:
                    status = "wrong"
                    wrong_cnt += 1
                    matched_probs.append(min(0.4, prob * 0.4))
                word_diffs.append(
                    {
                        "target": rt["display"],
                        "spoken": hw["display"],
                        "status": status,
                        "confidence": round(prob, 3),
                        "ipa": (ipa_map or {}).get(rt["norm"], ""),
                        "tip_zh": _word_tip(rt["display"], status, hw["display"], prob),
                    }
                )
            for k in range(paired, r_len):
                rt = ref_tokens[i1 + k]
                word_diffs.append(
                    {
                        "target": rt["display"],
                        "spoken": "",
                        "status": "missed",
                        "confidence": 0.0,
                        "ipa": (ipa_map or {}).get(rt["norm"], ""),
                        "tip_zh": _word_tip(rt["display"], "missed", "", 0.0),
                    }
                )
            for k in range(paired, h_len):
                extra_words.append(hyp_words_norm[j1 + k]["display"])
        elif tag == "delete":
            for r_idx in range(i1, i2):
                rt = ref_tokens[r_idx]
                word_diffs.append(
                    {
                        "target": rt["display"],
                        "spoken": "",
                        "status": "missed",
                        "confidence": 0.0,
                        "ipa": (ipa_map or {}).get(rt["norm"], ""),
                        "tip_zh": _word_tip(rt["display"], "missed", "", 0.0),
                    }
                )
        elif tag == "insert":
            for h_idx in range(j1, j2):
                extra_words.append(hyp_words_norm[h_idx]["display"])

    total_ref = max(1, len(ref_tokens))
    precision = total_ref / (total_ref + len(extra_words))
    accuracy_score = min(100, round(((good_cnt + 0.68 * weak_cnt) / total_ref) * precision * 100))
    completeness_score = min(100, round(((good_cnt + weak_cnt + 0.35 * wrong_cnt) / total_ref) * 100))

    avg_prob = sum(matched_probs) / len(matched_probs) if matched_probs else 0.0
    coverage_ratio = (good_cnt + weak_cnt) / total_ref
    clarity_score = min(100, round(avg_prob * 100 * (0.45 + 0.55 * min(1.0, coverage_ratio * 1.1))))

    # Fluency & WPM rhythm score
    first_t = float(hyp_words_norm[0].get("start") or 0.0)
    last_t = float(hyp_words_norm[-1].get("end") or first_t + 0.5)
    user_dur = max(0.4, round(last_t - first_t, 2))
    user_wpm = round((len(_display_words(hyp_words_norm)) / user_dur) * 60)
    ref_dur = (ref_end - ref_start) if (ref_end > ref_start + 0.3) else 0.0
    ref_wpm = round((ref_count / ref_dur) * 60) if ref_dur > 0 else 125

    long_pauses = 0
    for idx in range(1, len(hyp_words_norm)):
        gap = float(hyp_words_norm[idx]["start"]) - float(hyp_words_norm[idx - 1]["end"])
        if gap > 0.75:
            long_pauses += 1

    if ref_wpm > 0 and user_wpm > 0:
        ratio = user_wpm / ref_wpm
        pace_score = max(35.0, 100.0 - abs(1.0 - ratio) * 75.0)
    else:
        pace_score = 70.0
    fluency_raw = pace_score * (0.35 + 0.65 * coverage_ratio) - long_pauses * 8.0
    fluency_score = max(0, min(100, round(fluency_raw)))

    overall_score = max(
        0,
        min(
            100,
            round(
                0.35 * accuracy_score
                + 0.30 * clarity_score
                + 0.20 * completeness_score
                + 0.15 * fluency_score
            ),
        ),
    )

    overall_score = round(overall_score * (0.5 + 0.5 * precision))
    word_diffs = _display_diffs(ref_tokens, word_diffs, ipa_map)
    tips_zh = _build_tips_zh(
        word_diffs=word_diffs,
        accuracy_score=accuracy_score,
        fluency_score=fluency_score,
        ref_wpm=ref_wpm,
        user_wpm=user_wpm,
        long_pauses=long_pauses,
    )

    if extra_words:
        tips_zh.insert(0, "检测到额外或重复的词：" + "、".join(extra_words[:5]))
    return {
        "target_text": strip_speaker_prefix(target_text),
        "spoken_text": spoken_text,
        "overall_score": overall_score,
        "accuracy_score": accuracy_score,
        "clarity_score": clarity_score,
        "completeness_score": completeness_score,
        "fluency_score": fluency_score,
        "ref_wpm": ref_wpm,
        "user_wpm": user_wpm,
        "user_duration_sec": user_dur,
        "words": word_diffs,
        "extra_words": extra_words[:8],
        "tips_zh": tips_zh,
    }


def evaluate_pronunciation(
    conn: sqlite3.Connection | None,
    target_text: str,
    asr_result: dict,
    ref_start: float = 0.0,
    ref_end: float = 0.0,
) -> dict:
    """Evaluate a single sentence recording against target_text using SQLite IPA lookup."""
    hyp_norm = _normalize_hyp_words(asr_result.get("words") or [])
    ref_tokens = tokenize_for_alignment(target_text, expand_contractions=True)
    ipa_map = lookup_ipa_map(conn, [t["norm"] for t in ref_tokens])
    return evaluate_aligned_words(
        target_text=target_text,
        hyp_words_norm=hyp_norm,
        spoken_text=str(asr_result.get("text") or "").strip(),
        ref_start=ref_start,
        ref_end=ref_end,
        ipa_map=ipa_map,
    )


def evaluate_shadow_session(
    conn: sqlite3.Connection | None,
    segments: list[dict],
    asr_result: dict,
) -> dict:
    """Align one continuous real-time shadowing recording across multiple subtitle sentences."""
    hyp_norm = _normalize_hyp_words(asr_result.get("words") or [])
    full_spoken = str(asr_result.get("text") or "").strip()

    flat_ref_norms: list[str] = []
    seg_spans: list[tuple[dict, int, int]] = []
    all_norms: list[str] = []

    for seg in segments:
        toks = tokenize_for_alignment(str(seg.get("text") or ""), expand_contractions=True)
        if not toks:
            continue
        start_idx = len(flat_ref_norms)
        for t in toks:
            flat_ref_norms.append(t["norm"])
            all_norms.append(t["norm"])
        end_idx = len(flat_ref_norms)
        seg_spans.append((seg, start_idx, end_idx))

    ipa_map = lookup_ipa_map(conn, all_norms)

    if not seg_spans:
        return {
            "spoken_text": full_spoken,
            "overall_score": 0,
            "accuracy_score": 0,
            "clarity_score": 0,
            "completeness_score": 0,
            "fluency_score": 0,
            "evaluated_count": 0,
            "sentences": [],
            "tips_zh": ["未检测到可评测的句子范围。"],
        }

    # Map each flat ref index -> matching hyp index slice via global SequenceMatcher
    ref_to_hyp: dict[int, list[dict]] = {i: [] for i in range(len(flat_ref_norms))}
    hyp_norms = [h["norm"] for h in hyp_norm]
    matcher = SequenceMatcher(None, flat_ref_norms, hyp_norms, autojunk=False)
    for tag, i1, i2, j1, j2 in matcher.get_opcodes():
        if tag == "insert":
            ref_to_hyp[max(0, i1-1)].extend(hyp_norm[j1:j2])
        elif tag in ("equal", "replace"):
            span_r = i2 - i1
            span_h = j2 - j1
            if span_r <= 0 or span_h <= 0:
                continue
            for k in range(span_h):
                r_pos = i1 + min(span_r - 1, (k * span_r) // span_h)
                ref_to_hyp[r_pos].append(hyp_norm[j1 + k])

    evaluated_sentences: list[dict] = []
    for seg, s_idx, e_idx in seg_spans:
        slice_hyp: list[dict] = []
        for r_idx in range(s_idx, e_idx):
            slice_hyp.extend(ref_to_hyp[r_idx])
        if not slice_hyp and len(seg_spans) > 1:
            # Skip sentences after user stopped speaking early, unless nothing at all was spoken
            if s_idx > 0 and evaluated_sentences and not any(ref_to_hyp[x] for x in range(s_idx, len(flat_ref_norms))):
                break
        seg_spoken = " ".join(h["display"] for h in _display_words(slice_hyp))
        ev = evaluate_aligned_words(
            target_text=str(seg.get("text") or ""),
            hyp_words_norm=slice_hyp,
            spoken_text=seg_spoken,
            ref_start=float(seg.get("start_time") or 0.0),
            ref_end=float(seg.get("end_time") or 0.0),
            ipa_map=ipa_map,
        )
        ev["seq_index"] = int(seg["seq_index"])
        if slice_hyp:
            ev["clip_start"] = max(0.0, slice_hyp[0]["start"] - 0.08)
            ev["clip_end"] = slice_hyp[-1]["end"] + 0.08
        evaluated_sentences.append(ev)

    if not evaluated_sentences:
        return {
            "spoken_text": full_spoken,
            "overall_score": 0,
            "accuracy_score": 0,
            "clarity_score": 0,
            "completeness_score": 0,
            "fluency_score": 0,
            "evaluated_count": 0,
            "sentences": [],
            "tips_zh": ["未检测到跟读语音，请靠近麦克风跟读后再结束评分。"],
        }

    n = len(evaluated_sentences)
    overall = round(sum(s["overall_score"] for s in evaluated_sentences) / n)
    accuracy = round(sum(s["accuracy_score"] for s in evaluated_sentences) / n)
    clarity = round(sum(s["clarity_score"] for s in evaluated_sentences) / n)
    completeness = round(sum(s["completeness_score"] for s in evaluated_sentences) / n)
    fluency = round(sum(s["fluency_score"] for s in evaluated_sentences) / n)

    agg_tips: list[str] = []
    for s in evaluated_sentences:
        for tip in s.get("tips_zh") or []:
            if tip not in agg_tips and len(agg_tips) < 4:
                agg_tips.append(tip)

    return {
        "spoken_text": full_spoken,
        "overall_score": overall,
        "accuracy_score": accuracy,
        "clarity_score": clarity,
        "completeness_score": completeness,
        "fluency_score": fluency,
        "evaluated_count": n,
        "sentences": evaluated_sentences,
        "tips_zh": agg_tips,
    }
