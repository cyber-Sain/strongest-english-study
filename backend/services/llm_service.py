"""LLM service connecting to local Ollama or any OpenAI-compatible endpoint."""

import asyncio
import json
from urllib.parse import urlparse
import re
from typing import Any

import httpx
from openai import APIStatusError, APIConnectionError, APITimeoutError, AsyncOpenAI, AuthenticationError

from config import settings


class LLMUnavailableError(RuntimeError):
    """Raised when the configured LLM endpoint (Ollama or Cloud API) is unreachable."""


_clients = {}


def _client() -> AsyncOpenAI:
    # One connection pool per server event loop. Never share a conversation history.
    loop = asyncio.get_running_loop()
    client = _clients.get(loop)
    if client is None or client.is_closed():
        client = AsyncOpenAI(
            base_url=settings.llm_base_url,
            api_key=settings.llm_api_key or "ollama",
            timeout=45.0,
        )
        _clients[loop] = client
    return client


async def close_client():
    client = _clients.pop(asyncio.get_running_loop(), None)
    if client is not None:
        await client.close()


async def _read_coach_stream(stream, on_reply):
    # Expose only a complete, decoded reply. A split escape or partial JSON
    # object must never appear in the lesson or be sent to the speech engine.
    raw = ""
    announced = False
    async with stream:
        async for chunk in stream:
            if not chunk.choices:
                continue
            raw += chunk.choices[0].delta.content or ""
            if announced:
                continue
            match = re.match(r'^\s*(?:```(?:json)?\s*)?\{\s*"reply"\s*:\s*', raw, re.I)
            if match:
                try:
                    value, _ = json.JSONDecoder().raw_decode(raw, match.end())
                except ValueError:
                    continue
                if isinstance(value, str) and 0 < len(value.strip()) <= 1000:
                    announced = True
                    on_reply(value.strip())
    return raw


def _parse_json_response(raw: str) -> dict[str, Any]:
    """Extract JSON from an LLM response, stripping markdown fences if present."""
    text = (raw or "").strip()
    fence_match = re.search(r"```(?:json)?\s*([\s\S]*?)```", text, re.IGNORECASE)
    if fence_match:
        text = fence_match.group(1).strip()

    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end != -1 and end > start:
        text = text[start : end + 1]

    return json.loads(text)


async def explain_word_in_context(word: str, sentence: str) -> dict[str, str]:
    """Explain an English word in its listening context in concise Chinese."""
    system_prompt = (
        "You are a concise English-to-Chinese dictionary assistant for A1-B1 learners. "
        "Always reply in valid JSON only with keys: "
        '{"word": "...", "phonetic": "/.../", "pos": "v.", "meaning_zh": "...", '
        '"root_hint": "...", "context_explanation": "...", "example_sentence": "..."}. '
        "Keep meaning_zh under 20 Chinese characters, root_hint under 35 Chinese characters "
        "(give authentic root/affix breakdown if any, otherwise a short memory tip or empty string), "
        "context_explanation under 60 Chinese characters, "
        "and example_sentence a short natural A1-B1 English sentence."
    )
    user_prompt = (
        f'Word: "{word.strip()}"\n'
        f'Context sentence: "{sentence.strip() or "No sentence provided."}"\n'
        "Explain this word clearly in JSON."
    )

    try:
        resp = await _client().chat.completions.create(
            model=settings.llm_model,
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            temperature=0.2,
        )
        raw = resp.choices[0].message.content or ""
        data = _parse_json_response(raw)
        return {
            "word": str(data.get("word") or word).strip().lower(),
            "phonetic": str(data.get("phonetic") or "").strip(),
            "pos": str(data.get("pos") or "").strip(),
            "meaning_zh": str(data.get("meaning_zh") or "暂无释义").strip(),
            "root_hint": str(data.get("root_hint") or "").strip(),
            "context_explanation": str(data.get("context_explanation") or "").strip(),
            "example_sentence": str(data.get("example_sentence") or sentence).strip(),
        }
    except (APIConnectionError, APITimeoutError, AuthenticationError, APIStatusError) as exc:
        raise LLMUnavailableError(
            "无法连接语境解析模型，请检查服务端模型设置。"
        ) from exc
    except Exception as exc:
        raise LLMUnavailableError("语境解析暂不可用，请稍后再试。") from exc


def build_stage_opening(
    cefr_level: str,
    wordbook_name: str,
    unit_index: int,
    scenario_title: str,
    target_words: list[str],
    source_lesson_title: str = "",
    source_lesson_excerpt: str = "",
) -> tuple[str, str]:
    """Build a zero-LLM stage- & unit-calibrated opening message and beginner hint."""
    cefr = (cefr_level or "A1").strip().upper()
    w1 = target_words[0] if len(target_words) > 0 else "hello"
    w2 = target_words[1] if len(target_words) > 1 else "today"
    w3 = target_words[2] if len(target_words) > 2 else "please"
    short_book = wordbook_name.split("（")[0].strip() if wordbook_name else "English"

    if source_lesson_title:
        if cefr.startswith("A1"):
            opening = (
                f"Hi! We just listened to {source_lesson_title}. "
                f"Can you tell me one short sentence using {w1} or {w2}?"
            )
            hint = f"Sure! I heard about {w1}, and I like using {w2}."
        elif cefr.startswith("A2"):
            opening = (
                f"Welcome back! Let's talk about {source_lesson_title}. "
                f"In your own words, what happened first, and can you use '{w1}' or '{w2}'?"
            )
            hint = f"First, the speaker talked about {w1}, and then mentioned {w2}."
        else:
            opening = (
                f"Great listening session on {source_lesson_title}! "
                f"What stood out most to you, and how would you connect '{w1}' or '{w2}' to real life?"
            )
            hint = f"One key point that stood out was {w1}, which reminds me of..."
        return opening, hint

    if "句型" in scenario_title or "Grammar" in scenario_title:
        if cefr.startswith("A1"):
            opening = (
                f"Hello! Today we practice {short_book} Unit {unit_index}. "
                f"Let's use simple 'Is this your...' or 'I am...' sentences with '{w1}' and '{w3}'!"
            )
            hint = f"Excuse me, is this your {w1}? Yes, thank you!"
        elif cefr.startswith("A2"):
            opening = (
                f"Hi there! Ready for Unit {unit_index} grammar practice? "
                f"Tell me a short past-tense story using '{w1}' and '{w2}'."
            )
            hint = f"Yesterday I saw a {w1} and felt quite excited about {w2}."
        else:
            opening = (
                f"Welcome to your {cefr} structure drill for Unit {unit_index}. "
                f"Try building a complex sentence with '{w1}' and '{w2}' to explain a clear reason."
            )
            hint = f"Although {w1} can be challenging, it actually helps us {w2}."
        return opening, hint

    if cefr.startswith("A1"):
        opening = (
            f"Hi! Welcome to {short_book} Unit {unit_index}: {scenario_title}. "
            f"Let's speak slowly. Try saying hello and using '{w1}' or '{w2}'!"
        )
        hint = f"Hello! Today I am practicing {w1} and {w2}."
    elif cefr.startswith("A2"):
        opening = (
            f"Hey! Glad to practice {scenario_title} with you ({short_book} Unit {unit_index}). "
            f"Try weaving in '{w1}' or '{w2}'. How would you start?"
        )
        hint = f"Hi! Let's talk about {w1}—I noticed {w2} earlier today."
    else:
        opening = (
            f"Hello! Let's dive into {scenario_title} at the {cefr} level ({short_book} Unit {unit_index}). "
            f"Try naturally integrating '{w1}' and '{w2}'. What's your opening thought?"
        )
        hint = f"In my view, {w1} plays an important role whenever we consider {w2}."
    return opening, hint


async def generate_speaking_reply(
    history: list[dict[str, str]],
    user_text: str,
    target_words: list[str],
    listening_topics: list[str],
    cefr_level: str = "A1-A2",
    scenario_title: str = "",
    scenario_prompt: str = "",
    wordbook_name: str = "",
    unit_index: int = 0,
    source_lesson_excerpt: str = "",
    on_reply=None,
) -> dict[str, Any]:
    """Generate a stage-calibrated conversational reply plus silent non-intrusive feedback."""
    words_str = ", ".join(target_words) if target_words else "morning, practice, favorite"
    topics_str = ", ".join(listening_topics) if listening_topics else "Daily Life"
    level_label = cefr_level.strip() or "A1-A2"

    scaffolding_rules = (
        "For A1: use very simple words, short present/past-be sentences (max 25-35 words total), speak warmly and clearly.\n"
        if level_label.upper().startswith("A1")
        else "For A2: use natural everyday sentences (max 35-45 words total), practice simple past and daily reasons.\n"
        if level_label.upper().startswith("A2")
        else f"For {level_label}: use natural connected discourse (max 3 concise sentences, under 55 words total), encourage nuanced phrasing.\n"
    )

    scenario_block = ""
    if scenario_title or scenario_prompt:
        scenario_block = f"Active roleplay scenario: {scenario_title}. {scenario_prompt}\n"
    if wordbook_name:
        scenario_block += f"Learner textbook progress: {wordbook_name}, Unit {unit_index or 1}.\n"
    if source_lesson_excerpt:
        scenario_block += f"Synced listening clip excerpt:\n{source_lesson_excerpt[:600]}\n"

    system_prompt = (
        f"You are an encouraging, patient English speaking coach for a {level_label} learner.\n"
        f"{scenario_block}"
        f"Today's target vocabulary words from their study session: [{words_str}].\n"
        f"Recent listening topics: [{topics_str}].\n\n"
        "Instructions:\n"
        f"1. {scaffolding_rules}"
        "2. Stay in the active scenario/listening context and gently nudge the learner to use one or two target words.\n"
        f"3. Evaluate the learner's latest utterance in `feedback`: naturalness score (1-100), a natural {level_label} rewrite (`rewrite`), and one short encouraging Chinese tip (`tip_zh`, max 35 chars).\n"
        f"4. Include `hint_en`: one short natural {level_label} example reply starter (under 14 words) the learner could say next.\n"
        "5. Output STRICT VALID JSON ONLY, no markdown or extra text:\n"
        '{"reply": "...", "hint_en": "...", "feedback": {"score": 85, "rewrite": "...", "tip_zh": "..."}}'
    )

    messages: list[dict[str, str]] = [{"role": "system", "content": system_prompt}]
    for msg in history[-8:]:
        role = msg.get("role", "user")
        if role in ("user", "assistant") and msg.get("content"):
            messages.append({"role": role, "content": msg["content"]})
    messages.append({"role": "user", "content": user_text})

    try:
        incremental = on_reply is not None and urlparse(settings.llm_base_url).hostname == "api.deepseek.com"
        resp = await _client().chat.completions.create(
            model=settings.llm_model,
            messages=messages,
            temperature=0.6,
            stream=incremental,
        )
        raw = await _read_coach_stream(resp, on_reply) if incremental else (resp.choices[0].message.content or "")
        try:
            parsed = _parse_json_response(raw)
        except Exception:
            if incremental and raw.lstrip().startswith(("{", chr(96))):
                raise LLMUnavailableError("外教回复不完整，请稍后重试。")
            parsed = {"reply": raw.strip()[:300], "feedback": {}}
        if not isinstance(parsed, dict) or not str(parsed.get("reply") or "").strip():
            raise LLMUnavailableError("外教没有返回有效回复，请重试。")
        reply_text = str(parsed["reply"]).strip()
        hint_en = str(parsed.get("hint_en") or "").strip()
        fb = parsed.get("feedback") if isinstance(parsed.get("feedback"), dict) else {}
        raw_score = fb.get("score")
        score = int(str(raw_score)) if re.fullmatch(r"[1-9][0-9]?|100", str(raw_score)) else None
        rewrite = str(fb.get("rewrite") or "").strip()
        tip_zh = str(fb.get("tip_zh") or "").strip()

        return {
            "reply": reply_text,
            "hint_en": hint_en,
            "feedback": {
                "score": score,
                "rewrite": rewrite,
                "tip_zh": tip_zh,
            },
        }
    except (APIConnectionError, APITimeoutError, AuthenticationError, APIStatusError) as exc:
        raise LLMUnavailableError(
            "外教暂时无法连接，请管理员检查模型服务与 .env 配置。"
        ) from exc


async def check_llm_health() -> dict[str, Any]:
    """Quick 1.5s probe of the configured OpenAI-compatible /models endpoint."""
    url = settings.llm_base_url.rstrip("/") + "/models"
    headers = {}
    if settings.llm_api_key:
        headers["Authorization"] = f"Bearer {settings.llm_api_key}"
    try:
        async with httpx.AsyncClient(timeout=1.5) as client:
            resp = await client.get(url, headers=headers)
            ok = 200 <= resp.status_code < 300
            return {
                "reachable": ok,
                "base_url": urlparse(settings.llm_base_url).hostname or "",
                "model": settings.llm_model,
            }
    except Exception:
        return {
            "reachable": False,
            "base_url": urlparse(settings.llm_base_url).hostname or "",
            "model": settings.llm_model,
        }
