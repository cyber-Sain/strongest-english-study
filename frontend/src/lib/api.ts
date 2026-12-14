import {checkAccount, studyFetch} from "@/lib/account";
export type StudyModule = "vocab" | "listening" | "speaking";
export type ActiveModule = StudyModule | "checkin" | "course" | "dictation";
export type PracticeScope = "core" | "full" | "repeat" | "due" | "book";

export interface WordDefinition {
  pos: string;
  meaning_zh: string;
  meaning_en: string;
}

export interface MorphemePart {
  part: string;
  kind: "prefix" | "root" | "suffix" | "stem";
  meaning: string;
}

export interface RootAnalysis {
  has_roots: boolean;
  formula: string;
  parts: MorphemePart[];
  origin_story: string;
  memory_tip: string;
}

export interface WordFamilyItem {
  word: string;
  pos: string;
  meaning_zh: string;
}

export interface WordCollocation {
  phrase: string;
  meaning_zh: string;
}

export interface WordExample {
  en: string;
  zh: string;
}

export interface WordSynonym {
  word: string;
  diff_zh: string;
}

export interface WordDetail {
  uk_phonetic: string;
  us_phonetic: string;
  level_tags: string[];
  definitions: WordDefinition[];
  root_analysis: RootAnalysis | null;
  word_family: WordFamilyItem[];
  collocations: WordCollocation[];
  examples: WordExample[];
  word_forms: string[];
  synonyms: WordSynonym[];
  enriched: boolean;
}

export interface WordItem {
  id: number;
  word: string;
  phonetic: string;
  meaning: string;
  example_sentence: string;
  source: string;
  due_date: string | null;
  last_reviewed_at: string | null;
  is_new: boolean;
  detail?: WordDetail | null;
  unit_index: number;
  in_notebook: boolean;
}

export interface VocabQueueResponse {
  items: WordItem[];
  due_count: number;
  total_words: number;
  reviewed_today: number;
  active_wordbook_id: string;
  active_wordbook_name: string;
  active_cefr_level: string;
  current_unit_index: number;
  daily_new_limit: number;
  new_learned_today: number;
  remaining_new_today: number;
  due_review_count: number;
  quota_completed: boolean;
  lesson_id: string;
  core_done: number;
  core_total: number;
  lesson_total: number;
  pending: number;
  active_unit_index: number;
  reviews_done: number;
  daily_review_limit: number;
  reviews_deferred: number;
  bonus_new: number;
}

export interface WordbookItem {
  id: string;
  name: string;
  subtitle: string;
  category: string;
  cefr_level: string;
  stage_order: number;
  unit_size: number;
  description: string;
  is_builtin: boolean;
  total_words: number;
  unseen_words: number;
  learning_words: number;
  familiar_words: number;
  mastered_words: number;
  due_words: number;
  progress_pct: number;
  estimated_days_left: number;
}

export interface UnitProgress {
  unit_index: number;
  title: string;
  total_words: number;
  learned_words: number;
  mastered_words: number;
  due_words: number;
  progress_pct: number;
  status: "completed" | "active" | "upcoming";
  sample_words: string[];
}

export interface LearningSettings {
  active_wordbook_id: string;
  daily_new_limit: number;
  daily_review_limit: number;
  active_unit_index: number;
}

export interface CurriculumOverview {
  settings: LearningSettings;
  active_wordbook: WordbookItem;
  wordbooks: WordbookItem[];
  stage_roadmap: WordbookItem[];
  active_units: UnitProgress[];
  recommended_next_stage: WordbookItem | null;
  recommendation_text: string;
}

export interface EnrichStatusWordbook {
  id: string;
  name: string;
  enriched: number;
  total: number;
  percent: number;
}

export interface EnrichStatusResponse {
  enriched_total: number;
  total_words: number;
  percent: number;
  by_wordbook: EnrichStatusWordbook[];
}

export interface StudyPlan {
  book: string;
  unit: number;
  level: string;
  words: string[];
  lessons: { id: number; title: string; exact: boolean; hits: string[]; seconds: number }[];
}

export interface VocabReviewResponse {
  new_learned_today: number;
  reviews_done: number;
  current_unit_index: number;
  word_id: number;
  rating: number;
  due_date: string;
  next_interval_label: string;
  reviewed_today: number;
}

export interface GrammarNote {
  title: string;
  pattern: string;
  explanation_zh: string;
}

export interface SubtitleSegment {
  id?: number;
  seq_index: number;
  start_time: number;
  end_time: number;
  text: string;
  zh_text?: string;
}

export interface MediaItem {
  id: number;
  title: string;
  file_path: string;
  playback_url: string;
  media_type: "audio" | "video" | string;
  duration_sec: number;
  subtitle_count: number;
  wordbook_id?: string;
  unit_index?: number;
  cefr_level?: string;
  category?: string;
  source_tag?: string;
  source_url?: string;
  description?: string;
  target_words?: string[];
  grammar_notes?: GrammarNote[];
  wpm?: number;
  training_track?: string;
  matches_active_curriculum?: boolean;
  created_at?: string;
}

export interface WordPronunciationDiff {
  target: string;
  spoken: string;
  status: "good" | "weak" | "wrong" | "missed";
  confidence: number;
  ipa: string;
  tip_zh: string;
}

export interface ShadowEvalResponse {
  attempt_id?: number | null;
  clip_start?: number | null;
  clip_end?: number | null;
  media_id: number;
  seq_index: number;
  target_text: string;
  spoken_text: string;
  overall_score: number;
  accuracy_score: number;
  clarity_score: number;
  completeness_score: number;
  fluency_score: number;
  ref_wpm: number;
  user_wpm: number;
  user_duration_sec: number;
  words: WordPronunciationDiff[];
  extra_words: string[];
  tips_zh: string[];
}

export interface ShadowSessionResponse {
  media_id: number;
  spoken_text: string;
  overall_score: number;
  accuracy_score: number;
  clarity_score: number;
  completeness_score: number;
  fluency_score: number;
  evaluated_count: number;
  sentences: ShadowEvalResponse[];
  tips_zh: string[];
}

export interface ShadowSentenceBest {
  seq_index: number;
  best_score: number;
  attempts: number;
  last_overall: number;
}

export interface MediaDetailResponse {
  media: MediaItem;
  subtitles: SubtitleSegment[];
}

export interface ExplainWordResponse {
  word: string;
  phonetic: string;
  pos?: string;
  meaning_zh: string;
  root_hint?: string;
  context_explanation: string;
  example_sentence: string;
  in_vocab: boolean;
}

export interface ChatMessage {
  id: number;
  session_id: number;
  role: "user" | "assistant";
  content: string;
  audio_url: string;
  feedback_score: number | null;
  feedback_rewrite: string;
  created_at?: string;
}

export interface SpeakingScenario {
  id: string;
  title: string;
  subtitle: string;
  badge: string;
  scenario_prompt: string;
  target_words: string[];
  source_media_id?: number | null;
  cefr_level: string;
}

export interface SpeakingScenariosResponse {
  wordbook_id: string;
  wordbook_name: string;
  cefr_level: string;
  current_unit_index: number;
  recommended_tts_speed: number;
  unit_words: string[];
  scenarios: SpeakingScenario[];
}

export interface ChatSession {
  id: number;
  topic: string;
  target_words: string[];
  listening_topics: string[];
  used_target_words: string[];
  wordbook_id?: string;
  wordbook_name?: string;
  unit_index?: number;
  cefr_level?: string;
  scenario_title?: string;
  source_media_id?: number | null;
  recommended_tts_speed?: number;
  hint_en?: string;
  created_at?: string;
  messages: ChatMessage[];
}

export interface ChatTurnResponse {
  user_message: ChatMessage;
  assistant_message: ChatMessage;
  used_target_words: string[];
  hint_en?: string;
}

export interface TodayStats {
  date_str: string;
  vocab_seconds: number;
  listening_seconds: number;
  speaking_seconds: number;
  words_reviewed: number;
  vocab_goal_seconds: number;
  listening_goal_seconds: number;
  speaking_goal_seconds: number;
  checked_in: boolean;
  current_streak: number;
}

export interface DailyCheckInRecord {
  date_str: string;
  vocab_seconds: number;
  listening_seconds: number;
  speaking_seconds: number;
  total_seconds: number;
  words_reviewed: number;
  new_words_learned: number;
  speaking_turns: number;
  checked_in: boolean;
  checked_in_at: string | null;
  note: string;
  goal_progress_pct: number;
  intensity_level: number;
}

export interface DailyQuote {
  en: string;
  zh: string;
  author: string;
}

export interface CheckInSummary {
  today: DailyCheckInRecord;
  current_streak: number;
  longest_streak: number;
  total_checkin_days: number;
  total_study_seconds: number;
  total_vocab_seconds: number;
  total_listening_seconds: number;
  total_speaking_seconds: number;
  total_words_reviewed: number;
  learned_words_count: number;
  total_words_count: number;
  enriched_words_count: number;
  daily_quote: DailyQuote;
}

export interface CheckInCalendar {
  year: number;
  month: number;
  month_days: DailyCheckInRecord[];
  heatmap_days: DailyCheckInRecord[];
  recent_trend: DailyCheckInRecord[];
}

export interface DayReviewedWord {
  word_id: number;
  word: string;
  phonetic: string;
  meaning: string;
  rating: number | null;
  is_new: boolean;
  reviewed_at: string | null;
}

export interface DayDetail {
  record: DailyCheckInRecord;
  reviewed_words: DayReviewedWord[];
  recorded_events: number;
}

export interface CheckInSignResponse {
  record: DailyCheckInRecord;
  summary: CheckInSummary;
}

export interface HealthStatus {
  status: string;
  db: string;
  word_count: number;
  asr: {
    model_name: string;
    configured_device: string;
    active_device: string;
    compute_type: string;
    loaded: boolean;
  };
  tts: {
    configured_engine: string;
    kokoro_ready: boolean;
    active_engine: string;
  };
  llm: {
    reachable: boolean;
    base_url: string;
    model: string;
  };
}

const API_BASE = process.env.NEXT_PUBLIC_API_BASE || "";

const BACKEND_OFFLINE_MSG =
  "暂时无法连接自习室，请检查本机学习服务器是否已启动。";

async function requestChecked(url: string, init?: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await studyFetch(url, init);
  } catch {
    throw new Error(BACKEND_OFFLINE_MSG);
  }

  if (!res.ok) {
    let msg = `请求失败 (${res.status})`;
    const contentType = res.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      try {
        const data = await res.json();
        if (data?.detail) {
          msg = typeof data.detail === "string" ? data.detail : JSON.stringify(data.detail);
        }
      } catch {
        // ignore parse failure
      }
    } else if (res.status >= 500) {
      msg = BACKEND_OFFLINE_MSG;
    }
    throw Object.assign(new Error(msg), { status: res.status });
  }
  return res;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await requestChecked(url, init);
  return (await res.json()) as T;
}

type CoachPreview = {heard?: string; reply?: string};
type OnPreview = (event: CoachPreview) => void;

async function requestTurn(url: string, init: RequestInit, preview?: OnPreview): Promise<ChatTurnResponse> {
  if (!preview || typeof ReadableStream === "undefined") return requestJson(url, init);
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/x-ndjson");
  const res = await requestChecked(url, {...init, headers});
  // Older servers send a complete JSON response. Never re-submit a paid request.
  if (!res.headers.get("content-type")?.includes("application/x-ndjson")) return res.json();
  if (!res.body) throw new Error("外教回复中断，请检查对话记录。");
  const reader = res.body.getReader(), decoder = new TextDecoder();
  let pending = "";
  try {
    while (true) {
      const {value, done} = await reader.read();
      if (!checkAccount()) throw new Error("账号已切换，请刷新。");
      pending += decoder.decode(value, {stream: !done});
      const lines = pending.split("\n");
      pending = lines.pop() || "";
      if (done && pending) lines.push(pending);
      for (const line of lines) {
        if (!line.trim()) continue;
        const event = JSON.parse(line);
        if (event.error) throw new Error(event.error);
        if (event.result) return event.result;
        preview(event);
      }
      if (done) throw new Error("外教回复中断，请检查对话记录。");
    }
  } finally {
    reader.releaseLock();
  }
}

function audioName(blob: Blob) {
  return "speech." + (blob.type.includes("mp4") ? "m4a" : blob.type.includes("ogg") ? "ogg" : "webm");
}

export const api = {
  getHealth: () => requestJson<HealthStatus>("/api/health"),

  getTodayStats: () => requestJson<TodayStats>("/api/stats/today"),

  postHeartbeat: (module: StudyModule, seconds = 15) =>
    requestJson<TodayStats>("/api/stats/heartbeat", {
      keepalive: true,
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ module, seconds }),
    }),

  getTtsUrl: (text: string, speed = 1.0, voice?: string) => {
    const base = `/api/tts?text=${encodeURIComponent(text)}&speed=${speed.toFixed(2)}`;
    return voice ? `${base}&voice=${encodeURIComponent(voice)}` : base;
  },

  // Module 1: Vocab
  getVocabQueue: (
    limit = 20,
    opts?: { unitIndex?: number; wordbookId?: string; scope?: PracticeScope }
  ) => {
    const params = new URLSearchParams({ limit: String(limit) });
    if (opts?.unitIndex !== undefined) params.set("unit_index", String(opts.unitIndex));
    if (opts?.scope) params.set("scope", opts.scope);
    if (opts?.wordbookId) params.set("wordbook_id", opts.wordbookId);
    return requestJson<VocabQueueResponse>(`/api/vocab/queue?${params.toString()}`);
  },

  // Curriculum & Wordbooks
  getCurriculumOverview: () =>
    requestJson<CurriculumOverview>("/api/curriculum/overview"),

  getWordbookUnits: (bookId: string) =>
    requestJson<UnitProgress[]>(`/api/curriculum/wordbooks/${encodeURIComponent(bookId)}/units`),

  updateCurriculumSettings: (payload: Partial<LearningSettings>) =>
    requestJson<CurriculumOverview>("/api/curriculum/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  importCustomWordbook: async (
    name: string,
    cefrLevel: string,
    file: File,
    subtitle = ""
  ) => {
    const fd = new FormData();
    fd.append("name", name);
    fd.append("cefr_level", cefrLevel);
    fd.append("subtitle", subtitle);
    fd.append("activate", "true");
    fd.append("file", file);
    return requestJson<{ wordbook: WordbookItem; imported: number; linked: number }>(
      `${API_BASE}/api/curriculum/wordbooks/import-csv`,
      { method: "POST", body: fd }
    );
  },

  getGuidedStatus: () => requestJson<{ready:boolean}>("/api/curriculum/guided-status",{cache:"no-store"}),
  getStudyPlan: () => requestJson<StudyPlan>("/api/curriculum/plan"),
  addExtraWords: () => requestJson<{bonus_new: number}>("/api/vocab/extra", {method:"POST"}),
  reviewVocab: (word_id: number, rating: 1 | 2 | 3 | 4, card_version: string, lesson_id?:string, typed=false) =>
    requestJson<VocabReviewResponse>("/api/vocab/review", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ word_id, rating, card_version, lesson_id, typed }),
    }),

  enrichVocab: (wordId: number, force = false) =>
    requestJson<WordItem>(`${API_BASE}/api/vocab/${wordId}/enrich?force=${force}`, {
      method: "POST",
    }),

  enrichVocabBatch: (wordIds: number[], force = false) =>
    requestJson<WordItem[]>(`${API_BASE}/api/vocab/enrich-batch`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ word_ids: wordIds, force }),
    }),

  enrichNextWords: (limit = 10) =>
    requestJson<{ enriched: number; enriched_total: number; total_words: number }>(
      `${API_BASE}/api/vocab/enrich-next?limit=${limit}`,
      { method: "POST" }
    ),

  getEnrichStatus: () =>
    requestJson<EnrichStatusResponse>("/api/vocab/enrich-status"),

  addVocab: (payload: {
    word: string;
    meaning: string;
    phonetic?: string;
    example_sentence?: string;
    source?: string;
  }) =>
    requestJson<WordItem>("/api/vocab/add", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  importVocabCsv: async (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    return requestJson<{ imported: number; skipped: number }>("/api/vocab/import-csv", {
      method: "POST",
      body: fd,
    });
  },

  listVocab: (q = "") =>
    requestJson<WordItem[]>(`/api/vocab/list?q=${encodeURIComponent(q)}&limit=100`),

  deleteVocab: (wordId: number) =>
    requestJson<{ deleted: boolean }>(`/api/vocab/notebook/${wordId}`, { method: "DELETE" }),

  // Module 2: Media & Listening
  listMedia: (opts?: {
    cefr?: string;
    wordbook_id?: string;
    source_type?: string;
    track?: string;
  }) => {
    const params = new URLSearchParams();
    if (opts?.cefr) params.set("cefr", opts.cefr);
    if (opts?.wordbook_id) params.set("wordbook_id", opts.wordbook_id);
    if (opts?.source_type) params.set("source_type", opts.source_type);
    if (opts?.track) params.set("track", opts.track);
    const qs = params.toString();
    return requestJson<MediaItem[]>(`/api/media/list${qs ? `?${qs}` : ""}`);
  },

  evaluateShadowSentence: async (form: {
    mediaId: number;
    seqIndex: number;
    targetText: string;
    refStart: number;
    refEnd: number;
    audioBlob: Blob;
  }) => {
    const fd = new FormData();
    fd.append("media_id", String(form.mediaId));
    fd.append("seq_index", String(form.seqIndex));
    fd.append("target_text", form.targetText);
    fd.append("ref_start", String(form.refStart));
    fd.append("ref_end", String(form.refEnd));
    fd.append("audio", form.audioBlob, audioName(form.audioBlob));
    return requestJson<ShadowEvalResponse>(`${API_BASE}/api/media/shadow-evaluate`, {
      method: "POST",
      body: fd,
    });
  },

  evaluateShadowSession: async (form: {
    mediaId: number;
    segments: Array<{ seq_index: number; start_time: number; end_time: number; text: string }>;
    audioBlob: Blob;
  }) => {
    const fd = new FormData();
    fd.append("media_id", String(form.mediaId));
    fd.append("segments_json", JSON.stringify(form.segments));
    fd.append("audio", form.audioBlob, audioName(form.audioBlob));
    return requestJson<ShadowSessionResponse>(`${API_BASE}/api/media/shadow-evaluate-session`, {
      method: "POST",
      body: fd,
    });
  },

  getShadowHistory: (mediaId: number) =>
    requestJson<ShadowSentenceBest[]>(`/api/media/${mediaId}/shadow-history`),

  getMediaSubtitles: (mediaId: number) =>
    requestJson<MediaDetailResponse>(`/api/media/${mediaId}/subtitles`),

  generateUnitLesson: (payload?: {
    wordbook_id?: string;
    unit_index?: number;
    style?: "dialogue" | "podcast" | "story";
  }) =>
    requestJson<MediaDetailResponse>(`${API_BASE}/api/media/generate-unit-lesson`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload || { style: "dialogue" }),
    }),

  uploadMedia: async (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    return requestJson<MediaDetailResponse>(`${API_BASE}/api/media/upload`, {
      method: "POST",
      body: fd,
    });
  },

  importYouTube: (url: string) =>
    requestJson<MediaDetailResponse>(`${API_BASE}/api/media/youtube`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    }),

  explainWord: (word: string, sentence: string) =>
    requestJson<ExplainWordResponse>("/api/media/explain-word", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ word, sentence }),
    }),

  archivedMedia: () => requestJson<{id:number; title:string}[]>("/api/media/archive/list"),
  restoreMedia: (id:number) => requestJson("/api/media/" + id + "/restore", { method: "POST" }),
  bestAttempt: (id:number,seq:number) => requestJson<ShadowEvalResponse>('/api/media/' + id + '/attempt/' + seq),
  deleteMedia: (mediaId: number) =>
    requestJson<{ deleted: boolean }>(`/api/media/${mediaId}/archive`, { method: "POST" }),

  // Module 3: AI Speaking Coach
  getSpeakingScenarios: () =>
    requestJson<SpeakingScenariosResponse>("/api/chat/scenarios"),

  startChatSession: (payload?: {
    scenario_id?: string;
    topic?: string;
    scenario_title?: string;
    scenario_prompt?: string;
    source_media_id?: number | null;
    tts_speed?: number;
  }) =>
    requestJson<ChatSession>("/api/chat/session/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload || {}),
    }),

  listChatSessions: () => requestJson<ChatSession[]>("/api/chat/sessions"),

  getChatSession: (sessionId: number) =>
    requestJson<ChatSession>(`/api/chat/session/${sessionId}`),

  sendVoiceTurn: async (sessionId: number, audioBlob: Blob, ttsSpeed?: number, preview?: OnPreview) => {
    const fd = new FormData();
    fd.append("session_id", String(sessionId));
    fd.append("audio", audioBlob, audioName(audioBlob));
    if (ttsSpeed) fd.append("tts_speed", String(ttsSpeed));
    return requestTurn(`${API_BASE}/api/chat/voice-turn`, {
      method: "POST",
      body: fd,
    }, preview);
  },

  sendTextTurn: (sessionId: number, text: string, ttsSpeed?: number, preview?: OnPreview) =>
    requestTurn(`${API_BASE}/api/chat/text-turn`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session_id: sessionId, text, tts_speed: ttsSpeed }),
    }, preview),

  // Module 4: Check-In & Learning Calendar
  getCheckInSummary: () => requestJson<CheckInSummary>("/api/checkin/summary"),

  getCheckInCalendar: (year?: number, month?: number) => {
    const params = new URLSearchParams();
    if (year) params.set("year", String(year));
    if (month) params.set("month", String(month));
    const qs = params.toString();
    return requestJson<CheckInCalendar>(`/api/checkin/calendar${qs ? `?${qs}` : ""}`);
  },

  getCheckInDay: (dateStr: string) =>
    requestJson<DayDetail>(`/api/checkin/day/${encodeURIComponent(dateStr)}`),

  signCheckIn: (payload: { date_str?: string; note?: string } = {}) =>
    requestJson<CheckInSignResponse>("/api/checkin/sign", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  updateCheckInNote: (date_str: string, note: string) =>
    requestJson<DailyCheckInRecord>("/api/checkin/note", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ date_str, note }),
    }),
};
