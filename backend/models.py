"""Pydantic request and response models for EnglishHub Local API."""

from typing import Literal, Optional
from pydantic import BaseModel, Field


# ---------- Vocab ----------
class WordDefinition(BaseModel):
    pos: str = ""
    meaning_zh: str
    meaning_en: str = ""


class MorphemePart(BaseModel):
    part: str
    kind: Literal["prefix", "root", "suffix", "stem"] = "root"
    meaning: str


class RootAnalysis(BaseModel):
    has_roots: bool = False
    formula: str = ""
    parts: list[MorphemePart] = []
    origin_story: str = ""
    memory_tip: str = ""


class WordFamilyItem(BaseModel):
    word: str
    pos: str = ""
    meaning_zh: str = ""


class WordCollocation(BaseModel):
    phrase: str
    meaning_zh: str


class WordExample(BaseModel):
    en: str
    zh: str = ""


class WordSynonym(BaseModel):
    word: str
    diff_zh: str


class WordDetail(BaseModel):
    uk_phonetic: str = ""
    us_phonetic: str = ""
    level_tags: list[str] = []
    definitions: list[WordDefinition] = []
    root_analysis: Optional[RootAnalysis] = None
    word_family: list[WordFamilyItem] = []
    collocations: list[WordCollocation] = []
    examples: list[WordExample] = []
    word_forms: list[str] = []
    synonyms: list[WordSynonym] = []
    enriched: bool = False


class WordItem(BaseModel):
    id: int
    word: str
    phonetic: str = ""
    meaning: str
    example_sentence: str = ""
    source: str = "ngsl"
    due_date: Optional[str] = None
    last_reviewed_at: Optional[str] = None
    is_new: bool = True
    detail: Optional[WordDetail] = None
    unit_index: int = 0
    in_notebook: bool = False


class VocabQueueResponse(BaseModel):
    items: list[WordItem]
    due_count: int
    total_words: int
    reviewed_today: int
    active_wordbook_id: str = "nce_1"
    active_wordbook_name: str = ""
    active_cefr_level: str = "A1"
    current_unit_index: int = 1
    daily_new_limit: int = 15
    new_learned_today: int = 0
    remaining_new_today: int = 15
    due_review_count: int = 0
    quota_completed: bool = False
    active_unit_index: int = 0
    bonus_new: int = 0
    daily_review_limit: int = 60
    reviews_done: int = 0
    reviews_deferred: int = 0
    lesson_id: str = ""
    core_done: int = 0
    core_total: int = 0
    lesson_total: int = 0
    pending: int = 0


class VocabReviewRequest(BaseModel):
    word_id: int
    rating: Literal[1, 2, 3, 4]
    card_version: Optional[str] = None
    lesson_id: Optional[str] = None
    typed: bool = False


class VocabReviewResponse(BaseModel):
    word_id: int
    rating: int
    due_date: str
    next_interval_label: str
    current_unit_index: int
    new_learned_today: int
    reviews_done: int
    reviewed_today: int


class VocabAddRequest(BaseModel):
    word: str = Field(..., min_length=1, max_length=80)
    meaning: str = Field(..., min_length=1, max_length=300)
    phonetic: str = Field(default="", max_length=120)
    example_sentence: str = Field(default="", max_length=500)
    source: str = Field(default="custom", max_length=40)


class VocabImportResponse(BaseModel):
    imported: int
    skipped: int


class VocabEnrichBatchRequest(BaseModel):
    word_ids: list[int] = Field(..., min_length=1, max_length=15)
    force: bool = False


# ---------- Media & Listening ----------
class GrammarNote(BaseModel):
    title: str
    pattern: str = ""
    explanation_zh: str = ""


class SubtitleSegment(BaseModel):
    id: Optional[int] = None
    seq_index: int
    start_time: float
    end_time: float
    text: str
    zh_text: str = ""


class MediaItemOut(BaseModel):
    id: int
    title: str
    file_path: str
    playback_url: str
    media_type: str
    duration_sec: float
    subtitle_count: int = 0
    wordbook_id: str = ""
    unit_index: int = 0
    cefr_level: str = "A1"
    category: str = ""
    source_tag: str = ""
    source_url: str = ""
    description: str = ""
    target_words: list[str] = []
    grammar_notes: list[GrammarNote] = []
    wpm: int = 0
    training_track: str = "context"
    matches_active_curriculum: bool = False
    created_at: Optional[str] = None


class WordPronunciationDiff(BaseModel):
    target: str
    spoken: str = ""
    status: Literal["good", "weak", "wrong", "missed"]
    confidence: float = 0.0
    ipa: str = ""
    tip_zh: str = ""


class ShadowEvalResponse(BaseModel):
    attempt_id: Optional[int] = None
    clip_start: Optional[float] = None
    clip_end: Optional[float] = None
    media_id: int
    seq_index: int
    target_text: str
    spoken_text: str
    overall_score: int
    accuracy_score: int
    clarity_score: int
    completeness_score: int
    fluency_score: int
    ref_wpm: int = 0
    user_wpm: int = 0
    user_duration_sec: float = 0.0
    words: list[WordPronunciationDiff] = []
    extra_words: list[str] = []
    tips_zh: list[str] = []


class ShadowSessionResponse(BaseModel):
    media_id: int
    spoken_text: str
    overall_score: int
    accuracy_score: int
    clarity_score: int
    completeness_score: int
    fluency_score: int
    evaluated_count: int
    sentences: list[ShadowEvalResponse] = []
    tips_zh: list[str] = []


class ShadowSentenceBest(BaseModel):
    seq_index: int
    best_score: int
    attempts: int
    last_overall: int


class MediaDetailResponse(BaseModel):
    media: MediaItemOut
    subtitles: list[SubtitleSegment]


class GenerateUnitLessonRequest(BaseModel):
    wordbook_id: Optional[str] = None
    unit_index: Optional[int] = None
    style: Literal["dialogue", "podcast", "story"] = "dialogue"


class YouTubeImportRequest(BaseModel):
    url: str = Field(..., min_length=10, max_length=500)


class ExplainWordRequest(BaseModel):
    word: str = Field(..., min_length=1, max_length=80)
    sentence: str = Field(default="", max_length=600)


class ExplainWordResponse(BaseModel):
    word: str
    phonetic: str = ""
    pos: str = ""
    meaning_zh: str
    root_hint: str = ""
    context_explanation: str
    example_sentence: str = ""
    in_vocab: bool = False


# ---------- AI Speaking Coach ----------
class SpeakingScenarioOut(BaseModel):
    id: str
    title: str
    subtitle: str
    badge: str
    scenario_prompt: str
    target_words: list[str] = []
    source_media_id: Optional[int] = None
    cefr_level: str = "A1"


class SpeakingScenariosResponse(BaseModel):
    wordbook_id: str
    wordbook_name: str
    cefr_level: str
    current_unit_index: int
    recommended_tts_speed: float
    unit_words: list[str] = []
    scenarios: list[SpeakingScenarioOut] = []


class ChatSessionStartRequest(BaseModel):
    scenario_id: Optional[str] = None
    topic: Optional[str] = None
    scenario_title: Optional[str] = None
    scenario_prompt: Optional[str] = None
    source_media_id: Optional[int] = None
    tts_speed: Optional[float] = Field(default=None, ge=0.7, le=1.35)


class ChatMessageOut(BaseModel):
    id: int
    session_id: int
    role: Literal["user", "assistant"]
    content: str
    audio_url: str = ""
    feedback_score: Optional[int] = None
    feedback_rewrite: str = ""
    created_at: Optional[str] = None


class ChatSessionOut(BaseModel):
    id: int
    topic: str
    target_words: list[str]
    listening_topics: list[str] = []
    used_target_words: list[str] = []
    wordbook_id: str = ""
    wordbook_name: str = ""
    unit_index: int = 0
    cefr_level: str = "A1"
    scenario_title: str = ""
    source_media_id: Optional[int] = None
    recommended_tts_speed: float = 1.0
    hint_en: str = ""
    created_at: Optional[str] = None
    messages: list[ChatMessageOut] = []


class TextTurnRequest(BaseModel):
    session_id: int
    text: str = Field(..., min_length=1, max_length=1000)
    tts_speed: Optional[float] = Field(default=None, ge=0.7, le=1.35)


class ChatTurnResponse(BaseModel):
    user_message: ChatMessageOut
    assistant_message: ChatMessageOut
    used_target_words: list[str]
    hint_en: str = ""


# ---------- Stats, Check-in & Health ----------
class TodayStatsResponse(BaseModel):
    date_str: str
    vocab_seconds: int
    listening_seconds: int
    speaking_seconds: int
    words_reviewed: int
    vocab_goal_seconds: int = 600
    listening_goal_seconds: int = 900
    speaking_goal_seconds: int = 600
    checked_in: bool = False
    current_streak: int = 0


class HeartbeatRequest(BaseModel):
    module: Literal["vocab", "listening", "speaking"]
    seconds: int = Field(default=15, ge=1, le=120)


class DailyCheckInRecord(BaseModel):
    date_str: str
    vocab_seconds: int = 0
    listening_seconds: int = 0
    speaking_seconds: int = 0
    total_seconds: int = 0
    words_reviewed: int = 0
    new_words_learned: int = 0
    speaking_turns: int = 0
    checked_in: bool = False
    checked_in_at: Optional[str] = None
    note: str = ""
    goal_progress_pct: int = 0
    intensity_level: int = 0


class DailyQuote(BaseModel):
    en: str
    zh: str
    author: str


class CheckInSummaryResponse(BaseModel):
    today: DailyCheckInRecord
    current_streak: int
    longest_streak: int
    total_checkin_days: int
    total_study_seconds: int
    total_vocab_seconds: int
    total_listening_seconds: int
    total_speaking_seconds: int
    total_words_reviewed: int
    learned_words_count: int
    total_words_count: int
    enriched_words_count: int
    daily_quote: DailyQuote


class CheckInCalendarResponse(BaseModel):
    year: int
    month: int
    month_days: list[DailyCheckInRecord]
    heatmap_days: list[DailyCheckInRecord]
    recent_trend: list[DailyCheckInRecord]


class DayReviewedWord(BaseModel):
    word_id: int
    word: str
    phonetic: str = ""
    meaning: str = ""
    rating: Optional[int] = None
    is_new: bool = False
    reviewed_at: Optional[str] = None


class DayDetailResponse(BaseModel):
    record: DailyCheckInRecord
    reviewed_words: list[DayReviewedWord]
    recorded_events: int = 0


class CheckInSignRequest(BaseModel):
    date_str: Optional[str] = None
    note: Optional[str] = None


class CheckInSignResponse(BaseModel):
    record: DailyCheckInRecord
    summary: CheckInSummaryResponse


class CheckInNoteRequest(BaseModel):
    date_str: str
    note: str = Field(default="", max_length=500)


# ---------- Curriculum & Wordbooks ----------
class WordbookOut(BaseModel):
    id: str
    name: str
    subtitle: str = ""
    category: str = "nce"
    cefr_level: str = "A1"
    stage_order: int = 0
    unit_size: int = 20
    description: str = ""
    is_builtin: bool = True
    total_words: int = 0
    unseen_words: int = 0
    learning_words: int = 0
    familiar_words: int = 0
    mastered_words: int = 0
    due_words: int = 0
    progress_pct: int = 0
    estimated_days_left: int = 0


class UnitProgressOut(BaseModel):
    unit_index: int
    title: str
    total_words: int
    learned_words: int
    mastered_words: int
    due_words: int
    progress_pct: int
    status: Literal["completed", "active", "upcoming"]
    sample_words: list[str] = []


class LearningSettingsOut(BaseModel):
    active_wordbook_id: str
    daily_new_limit: int
    daily_review_limit: int
    active_unit_index: int


class LearningSettingsUpdate(BaseModel):
    active_wordbook_id: Optional[str] = None
    daily_new_limit: Optional[int] = Field(default=None, ge=5, le=60)
    daily_review_limit: Optional[int] = Field(default=None, ge=10, le=200)
    active_unit_index: Optional[int] = Field(default=None, ge=0, le=500)


class CurriculumOverviewResponse(BaseModel):
    settings: LearningSettingsOut
    active_wordbook: WordbookOut
    wordbooks: list[WordbookOut]
    stage_roadmap: list[WordbookOut]
    active_units: list[UnitProgressOut]
    recommended_next_stage: Optional[WordbookOut] = None
    recommendation_text: str = ""
