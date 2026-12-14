"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BookMarked,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  FileSpreadsheet,
  GitBranch,
  GraduationCap,
  Keyboard,
  Layers,
  Lightbulb,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Volume2,
  X,
} from "lucide-react";
import WordbookModal from "@/components/WordbookModal";
import {
  api,
  type EnrichStatusResponse,
  type PracticeScope,
  type WordDetail,
  type WordItem,
} from "@/lib/api";

interface VocabTabProps {
  onStatsChange: () => void;
  compactMobile?: boolean;
  initialScope: "core"|"due";
  onBack: ()=>void;
}

function playTone(type: "key" | "error" | "success") {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    const now = ctx.currentTime;
    if (type === "key") {
      osc.type = "sine";
      osc.frequency.setValueAtTime(620, now);
      gain.gain.setValueAtTime(0.05, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
      osc.start(now);
      osc.stop(now + 0.055);
    } else if (type === "error") {
      osc.type = "triangle";
      osc.frequency.setValueAtTime(190, now);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      osc.start(now);
      osc.stop(now + 0.15);
    } else {
      osc.type = "sine";
      osc.frequency.setValueAtTime(523.25, now);
      osc.frequency.setValueAtTime(659.25, now + 0.07);
      gain.gain.setValueAtTime(0.07, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc.start(now);
      osc.stop(now + 0.24);
    }
    setTimeout(() => ctx.close().catch(() => {}), 300);
  } catch {
    // ignore Web Audio restrictions
  }
}

function maskWordInSentence(sentence: string, word: string): string {
  if (!sentence || !word) return sentence;
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(`\\b${escaped}\\b`, "gi");
  return sentence.replace(regex, "_____");
}

function highlightWordInSentence(sentence: string, word: string): React.ReactNode {
  if (!sentence || !word) return sentence;
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(`(\\b${escaped}\\b)`, "gi");
  const parts = sentence.split(regex);
  return parts.map((part, i) =>
    i % 2 === 1 ? (
      <strong
        key={i}
        className="font-semibold text-indigo-700 underline decoration-indigo-300 underline-offset-2"
      >
        {part}
      </strong>
    ) : (
      <React.Fragment key={i}>{part}</React.Fragment>
    )
  );
}

function getPosBadgeStyle(pos: string): string {
  const p = pos.toLowerCase().trim();
  if (p.startsWith("n")) return "bg-sky-50 text-sky-700 border-sky-200";
  if (p.startsWith("v") || p.startsWith("aux")) return "bg-indigo-50 text-indigo-700 border-indigo-200";
  if (p.startsWith("adj")) return "bg-emerald-50 text-emerald-700 border-emerald-200";
  if (p.startsWith("adv")) return "bg-amber-50 text-amber-700 border-amber-200";
  if (p.startsWith("prep") || p.startsWith("conj")) return "bg-purple-50 text-purple-700 border-purple-200";
  return "bg-slate-100 text-slate-700 border-slate-200";
}

function getMorphemeStyle(kind: string): { box: string; tag: string; label: string } {
  switch (kind) {
    case "prefix":
      return {
        box: "border-indigo-200 bg-indigo-50/90 text-indigo-900",
        tag: "text-indigo-600",
        label: "前缀",
      };
    case "suffix":
      return {
        box: "border-teal-200 bg-teal-50/90 text-teal-900",
        tag: "text-teal-600",
        label: "后缀",
      };
    case "root":
      return {
        box: "border-amber-300 bg-amber-50 text-amber-950 shadow-sm",
        tag: "text-amber-700",
        label: "词根",
      };
    default:
      return {
        box: "border-slate-200 bg-slate-50 text-slate-900",
        tag: "text-slate-600",
        label: "词干",
      };
  }
}

export default function VocabTab({ onStatsChange, initialScope, onBack, compactMobile = false }: VocabTabProps) {
  const [queue, setQueue] = useState<WordItem[]>([]);
  const [index, setIndex] = useState(0);
  const [scope, setScope]=useState<PracticeScope>(initialScope);
  const [currentLesson,setCurrentLesson]=useState("");
  const [progress,setProgress]=useState({core:0,done:0,total:0});
  const [repeatFinished, setRepeatFinished]=useState(false);
  const queueVersion = useRef(0);
  const [deferred,setDeferred] = useState(0);
  const [reviewsDone,setReviewsDone] = useState(0);
  const [totalWords, setTotalWords] = useState(0);
  const [activeBookName, setActiveBookName] = useState("跟学词书");
  const [activeCefr, setActiveCefr] = useState("A1");
  const [currentUnitIdx, setCurrentUnitIdx] = useState(1);
  const [focusedUnitIdx, setFocusedUnitIdx] = useState(0);
  const [dailyNewLimit, setDailyNewLimit] = useState(15);
  const [newLearnedToday, setNewLearnedToday] = useState(0);
  const [dueReviewCount, setDueReviewCount] = useState(0);
  const [quotaCompleted, setQuotaCompleted] = useState(false);
  const [showWordbookModal, setShowWordbookModal] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [typed, setTyped] = useState("");
  const [shake, setShake] = useState(false);
  const [studyMode, setStudyMode] = useState<"study" | "quiz">("study");
  const [showGhostHint, setShowGhostHint] = useState(true);
  const [showRootHintPeek, setShowRootHintPeek] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [lastIntervalMsg, setLastIntervalMsg] = useState<string | null>(null);

  // Enrichment state (manual refresh only; automatic per-word calls disabled)
  const [enrichingId, setEnrichingId] = useState<number | null>(null);
  const [addedFamilyWords, setAddedFamilyWords] = useState<Record<string, boolean>>({});
  const [enrichStatus, setEnrichStatus] = useState<EnrichStatusResponse | null>(null);

  // Add / Manage modal
  const [showManageModal, setShowManageModal] = useState(false);
  const [newWord, setNewWord] = useState("");
  const [newMeaning, setNewMeaning] = useState("");
  const [newPhonetic, setNewPhonetic] = useState("");
  const [newExample, setNewExample] = useState("");
  const [manageMsg, setManageMsg] = useState<string | null>(null);
  const [wordList, setWordList] = useState<WordItem[]>([]);
  const [searchQ, setSearchQ] = useState("");
  const [expandedListWordId, setExpandedListWordId] = useState<number | null>(null);
  const [batchEnriching, setBatchEnriching] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const mobileInputRef = useRef<HTMLInputElement | null>(null);

  const currentWord = queue[index] ?? null;
  const isCompleted =
    currentWord !== null &&
    (revealed || typed.toLowerCase() === currentWord.word.toLowerCase());

  const detail: WordDetail | null = currentWord?.detail ?? null;
  const showDetailSection = studyMode === "study" || isCompleted;

  const playWordAudio = useCallback((wordText: string, voice?: string) => {
    if (!wordText) return;
    try {
      if (audioRef.current) {
        audioRef.current.pause();
      }
      const audio = new Audio(api.getTtsUrl(wordText, 0.95, voice));
      audioRef.current = audio;
      audio.play().catch(() => {});
    } catch {
      // ignore autoplay block
    }
  }, []);

  const patchQueueItem = useCallback((updated: WordItem) => {
    setQueue((prev) =>
      prev.map((item) => (item.id === updated.id ? updated : item))
    );
  }, []);

  const loadQueue = useCallback(async (opts?: { extraNew?: number; selected?: string }) => {
    const version=++queueVersion.current;
    setLoading(true);
    setError(null);
    try {
      if (opts?.extraNew) await api.addExtraWords();
      const data = await api.getVocabQueue(20,{scope});
      if(version!==queueVersion.current) return;
      setCurrentLesson(data.lesson_id || "");
      setProgress({core:data.core_total||0,done:data.core_done||0,total:data.lesson_total||0});
      setRepeatFinished(false);

      if (data.reviews_done === undefined) {
        setError("检测到旧版后端。请重启自习室服务器并刷新，以启用课程计划和新版学习记录。");
      }
      setDeferred(data.reviews_deferred);
      setReviewsDone(data.reviews_done ?? 0);
      setQueue(data.items);
      setIndex(0);
      setTotalWords(data.total_words);
      setActiveBookName(data.active_wordbook_name || "跟学词书");
      setActiveCefr(data.active_cefr_level || "A1");
      setCurrentUnitIdx(data.current_unit_index || 1);
      setDailyNewLimit((data.daily_new_limit || 15) + (data.bonus_new || 0));
      setNewLearnedToday(data.new_learned_today || 0);
      setDueReviewCount(data.due_review_count || 0);
      setQuotaCompleted(Boolean(data.quota_completed));
      setFocusedUnitIdx(data.active_unit_index || 0);
      setTyped("");
      setRevealed(false);
      setShowRootHintPeek(false);
    } catch (err) {
      if(version!==queueVersion.current) return;
      setQueue([]);
      setError(err instanceof Error ? err.message : "加载词库失败");
    } finally {
      if(version===queueVersion.current) setLoading(false);
    }
  }, [scope]);

  useEffect(() => {
    loadQueue();
    return () => {queueVersion.current++;audioRef.current?.pause();};
  }, [loadQueue]);

  // Play audio & reset typing state on word change (100% local SQLite read, zero automatic LLM calls)
  useEffect(() => {
    if (currentWord) {
      setTyped("");
      setRevealed(false);
      setShowRootHintPeek(false);
      playWordAudio(currentWord.word);
    }
  }, [currentWord?.id, playWordAudio]);

  const handleForceEnrich = async () => {
    if (!currentWord || enrichingId === currentWord.id) return;
    setEnrichingId(currentWord.id);
    try {
      const updated = await api.enrichVocab(currentWord.id, true);
      patchQueueItem(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "重新生成词条详解失败");
    } finally {
      setEnrichingId(null);
    }
  };

  const handleAddFamilyWord = async (wfWord: string, wfPos: string, wfMeaning: string) => {
    const clean = wfWord.trim().toLowerCase();
    if (!clean) return;
    try {
      await api.addVocab({
        word: clean,
        meaning: wfPos ? `${wfPos} ${wfMeaning}` : wfMeaning || "派生词",
        source: "word_family",
      });
      setAddedFamilyWords((prev) => ({ ...prev, [clean]: true }));

      setLastIntervalMsg(`已将同根词「${clean}」加入 FSRS 生词本`);
      onStatsChange();
    } catch (err) {
      setError(err instanceof Error ? err.message : "加入生词本失败");
    }
  };

  const handleRating = useCallback(
    async (rating: 1 | 2 | 3 | 4) => {
      if (!currentWord || submitting) return;
      setSubmitting(true);
      try {
        const typedAll = typed.toLowerCase() === currentWord.word.toLowerCase();
        const res = await api.reviewVocab(currentWord.id, rating, currentWord.last_reviewed_at || "new",
          scope==="due" || scope==="book" ? undefined : currentLesson||undefined,typedAll);
        if (scope==="core" && typedAll) setProgress(p=>({...p,done:Math.min(p.core,p.done+1)}));
        setNewLearnedToday(n=>res.new_learned_today ?? n+Number(currentWord.is_new));
        setReviewsDone(n=>res.reviews_done ?? n+Number(!currentWord.is_new));
        if (res.current_unit_index) setCurrentUnitIdx(res.current_unit_index);
        setLastIntervalMsg(
          `「${currentWord.word}」· ${res.next_interval_label}`
        );
        onStatsChange();

        if (index + 1 < queue.length) {
          setIndex((i) => i + 1);
          if (!currentWord.is_new && (!currentLesson || scope==="due")) setDueReviewCount((d) => Math.max(0, d - 1));
        } else if (scope==="repeat") {
          setRepeatFinished(true);
          setQueue([]);
        } else {
          await loadQueue();
        }
      } catch (err) {
        if ((err as {status?:number})?.status === 409) await loadQueue();
        setError(err instanceof Error ? err.message : "提交复习失败");
      } finally {
        setSubmitting(false);
      }
    },
    [currentWord, index, loadQueue, onStatsChange, queue.length, submitting, scope, currentLesson, typed]
  );

  const handleVirtualChar = useCallback(
    (char: string) => {
      if (!currentWord || isCompleted) return;
      const target = currentWord.word;
      const nextPos = typed.length;
      if (nextPos >= target.length) return;
      if (char.toLowerCase() === target[nextPos].toLowerCase()) {
        const nextTyped = typed + target[nextPos];
        setTyped(nextTyped);
        if (nextTyped.toLowerCase() === target.toLowerCase()) {
          playTone("success");
          playWordAudio(target);
        } else {
          playTone("key");
        }
      } else {
        playTone("error");
        setShake(true);
        setTimeout(() => setShake(false), 320);
      }
    },
    [currentWord, isCompleted, playWordAudio, typed]
  );

  // Global keyboard typing listener (supports letters, hyphen, apostrophe, and space for multi-word phrases)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (showManageModal || showWordbookModal || !currentWord || loading || submitting || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      const targetEl = e.target as HTMLElement | null;
      const tag = targetEl?.tagName;
      if (
        (tag === "INPUT" || tag === "TEXTAREA") &&
        targetEl !== mobileInputRef.current
      ) {
        return;
      }

      if (targetEl?.closest("[data-plan]") && (e.key === " " || e.key === "Enter")) return;
      if (tag === "SUMMARY" || tag === "SELECT") return;
      if (targetEl === mobileInputRef.current && !isCompleted && e.key !== "Backspace") return;
      if (e.key === "Tab" && tag !== "BUTTON" && !e.shiftKey) {
        e.preventDefault();
        playWordAudio(currentWord.word);
        return;
      }

      if (isCompleted) {
        if (e.key === "1") handleRating(1);
        else if (e.key === "2") handleRating(2);
        else if (e.key === "3") handleRating(3);
        else if (e.key === "4") handleRating(4);
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key === "Backspace") {
        e.preventDefault();
        setTyped((prev) => prev.slice(0, -1));
        return;
      }

      if (e.key.length === 1 && (e.key === currentWord.word[typed.length] || /^[a-zA-Z\-' .]$/.test(e.key))) {
        if (e.key === " ") {
          e.preventDefault();
        }
        handleVirtualChar(e.key);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    currentWord,
    handleRating,
    handleVirtualChar,
    loading,
    submitting,
    isCompleted,
    playWordAudio,
    showManageModal,
    showWordbookModal,
  ]);

  const loadWordList = useCallback(async (q = "") => {
    try {
      const items = await api.listVocab(q);
      setWordList(items);
    } catch {
      // ignore
    }
  }, []);

  const loadEnrichStatus = useCallback(async () => {
    try {
      const st = await api.getEnrichStatus();
      setEnrichStatus(st);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (showManageModal) {
      loadWordList(searchQ);
      loadEnrichStatus();
    }
  }, [showManageModal, searchQ, loadWordList, loadEnrichStatus]);

  const handleAddWord = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWord.trim() || !newMeaning.trim()) return;
    try {
      const created = await api.addVocab({
        word: newWord.trim(),
        meaning: newMeaning.trim(),
        phonetic: newPhonetic.trim(),
        example_sentence: newExample.trim(),
        source: "custom",
      });
      setManageMsg(`已将「${created.word}」加入生词本，原有释义和复习进度已保留。`);
      setNewWord("");
      setNewMeaning("");
      setNewPhonetic("");
      setNewExample("");

      await loadWordList(searchQ);
      await loadQueue();
    } catch (err) {
      setManageMsg(err instanceof Error ? err.message : "添加失败");
    }
  };

  const handleCsvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const res = await api.importVocabCsv(file);
      setManageMsg(`CSV 导入完成：加入生词本 ${res.imported} 词，跳过 ${res.skipped} 词`);
      await loadWordList(searchQ);
      await loadQueue();
    } catch (err) {
      setManageMsg(err instanceof Error ? err.message : "CSV 导入失败");
    } finally {
      e.target.value = "";
    }
  };

  const handleBatchEnrichNext = async () => {
    if (batchEnriching) return;
    setBatchEnriching(true);
    setManageMsg("正在调用 AI 批量补全后续 10 个单词的词根、完整词性与例句...");
    try {
      const res = await api.enrichNextWords(10);
      setManageMsg(
        `本批已补全 ${res.enriched} 词！当前词库已深度解析 ${res.enriched_total} / ${res.total_words} 词`
      );
      await loadEnrichStatus();
      await loadWordList(searchQ);
      await loadQueue();
    } catch (err) {
      setManageMsg(err instanceof Error ? err.message : "批量补全失败");
    } finally {
      setBatchEnriching(false);
    }
  };

  const primaryExample = useMemo(() => {
    if (detail?.examples && detail.examples.length > 0) {
      return detail.examples[0];
    }
    if (currentWord?.example_sentence) {
      return { en: currentWord.example_sentence, zh: "" };
    }
    return null;
  }, [currentWord?.example_sentence, detail?.examples]);

  const ukPhonetic = detail?.uk_phonetic || currentWord?.phonetic || "";
  const usPhonetic = detail?.us_phonetic || currentWord?.phonetic || "";
  const definitions = detail?.definitions ?? [];
  const rootAnalysis = detail?.root_analysis ?? null;

  return (
    <div className="mx-auto max-w-6xl space-y-3">
      {currentLesson && <div data-plan className="flex flex-wrap items-center justify-between gap-3 py-1 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <button onClick={onBack} className="font-semibold text-indigo-700 hover:underline">返回本课</button>
          <span className="text-slate-600">{activeBookName} · 第 {currentUnitIdx} 课</span>
          <span className="tabular-nums text-emerald-800">已拼写 {progress.done}/{progress.core}</span>
        </div>
        <div className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1">
          {(["core","full","due","repeat","book"] as PracticeScope[]).map(s=><button type="button" key={s}
            disabled={submitting||loading} aria-pressed={s===scope}
            className={`rounded-lg px-3 py-2 text-xs font-semibold ${s===scope?"bg-indigo-700 text-white":"text-indigo-900 hover:bg-indigo-50"}`}
            onClick={()=>{if(scope===s)void loadQueue();else setScope(s);}}>
            {s==="core"?`核心 ${progress.core}`:s==="due"?`到期复习 ${dueReviewCount}`:s==="full"?`全课 ${progress.total}`:s==="book"?"整册新词":"重练核心"}
          </button>)}
        </div>
      </div>}
      {/* Top Wordbook & Scientific Quota Strip (single compact line on desktop) */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-3.5 py-2 shadow-sm sm:px-4">
        <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-600">
          <button
            type="button"
            onClick={() => setShowWordbookModal(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50/80 px-2.5 py-1 font-semibold text-indigo-800 hover:bg-indigo-100"
          >
            <BookOpen className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
            <span className="max-w-[175px] truncate">{activeBookName}</span>
            <span className="rounded bg-indigo-600 px-1.5 py-0.5 font-mono text-[10px] text-white">
              {activeCefr}
            </span>
            <span className="whitespace-nowrap text-[11px] text-indigo-600">
              · 词书 U{currentUnitIdx}
            </span>
          </button>

          {!currentLesson && focusedUnitIdx > 0 && (
            <button
              type="button"
              onClick={async () => {
                await api.updateCurriculumSettings({ active_unit_index: 0 });
                await loadQueue();
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800 hover:bg-amber-200"
              title="点击恢复按单元顺序自动推进"
            >
              <span>专注 U{focusedUnitIdx}</span>
              <X className="h-3 w-3" />
            </button>
          )}

          <span className="whitespace-nowrap">
            待复习
            <strong className="ml-1 text-indigo-600">{dueReviewCount}</strong>
          </span>
          <span className="whitespace-nowrap">
            新词
            <strong className="ml-1 text-emerald-600">
              {newLearnedToday}/{dailyNewLimit}
            </strong>
          </span>
          <span className="hidden whitespace-nowrap text-slate-400 lg:inline">
            队列 {queue.length > 0 ? `${index + 1}/${queue.length}` : "0"} · 词书{" "}
            {totalWords} 词
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => {
                setStudyMode("study");
                setShowGhostHint(true);
              }}
              className={`rounded-md px-2 py-1 font-medium transition-colors ${
                studyMode === "study"
                  ? "bg-white text-indigo-700 shadow-sm"
                  : "text-slate-500 hover:text-slate-800"
              }`}
            >
              精学模式
            </button>
            <button
              type="button"
              onClick={() => {
                setStudyMode("quiz");
                setShowGhostHint(false);
              }}
              className={`rounded-md px-2 py-1 font-medium transition-colors ${
                studyMode === "quiz"
                  ? "bg-white text-slate-900 shadow-sm"
                  : "text-slate-500 hover:text-slate-800"
              }`}
            >
              听写测验
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowWordbookModal(true)}
            className="flex items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <GraduationCap className="h-3.5 w-3.5 text-indigo-600" />
            <span>切换课程 / 配额</span>
          </button>

          <button
            type="button"
            onClick={() => setShowManageModal(true)}
            className="flex items-center gap-1 whitespace-nowrap rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>词库管理</span>
          </button>
        </div>
      </div>

      {deferred > 0 && <p className="text-xs text-slate-600">按今日复习上限，还有 {deferred} 个到期词留待后续复习。</p>}
      {lastIntervalMsg && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs text-emerald-700">
          <span className="flex items-center gap-1.5">
            <Check className="h-3.5 w-3.5" />
            {lastIntervalMsg}
          </span>
          <button
            type="button"
            onClick={() => setLastIntervalMsg(null)}
            className="text-emerald-500 hover:text-emerald-700"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {error && (
        <div className="flex items-center justify-between rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)}>
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Main Content: Clean Top-to-Bottom Stacked Layout */}
      {loading ? (
        <div className="flex h-80 items-center justify-center rounded-3xl border border-slate-200 bg-white text-sm text-slate-500 shadow-sm">
          正在加载 FSRS 记忆队列...
        </div>
      ) : !currentWord ? (
        <div className="flex h-80 flex-col items-center justify-center gap-4 rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <div className="rounded-full bg-emerald-50 p-4 text-emerald-600">
            <Check className="h-8 w-8" />
          </div>
          <div>
            <h3 className="text-lg font-semibold text-slate-900">
              {quotaCompleted
                ? `今日科学配额已达标！（复习 ${reviewsDone} 次 / 新学 ${newLearnedToday} 词）`
                : repeatFinished ? "本轮重练结束" : scope==="due" ? "本轮到期复习已完成" : "本课拼写已完成"}
            </h3>
            <p className="mt-1 text-sm text-slate-500">
              {quotaCompleted?"可以增加新词额度，或先去听课。":scope==="due"?"切回本课核心词，继续今天的学习。":"回到英语跟学，听本课示范并完成问答。"}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            {currentLesson && <button type="button" onClick={scope==="due"?()=>setScope("core"):onBack}
              className="rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white">{scope==="due"?"继续核心词":"返回英语跟学"}</button>}
            {quotaCompleted && (
              <button
                type="button"
                onClick={() => loadQueue({ extraNew: 10 })}
                className="flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>额外加练 +10 个新词</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowWordbookModal(true)}
              className="flex items-center gap-1.5 rounded-xl border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <GraduationCap className="h-3.5 w-3.5 text-indigo-600" />
              <span>切换词典 / 调整计划</span>
            </button>
            <button
              type="button"
              onClick={() => loadQueue()}
              className="flex items-center gap-1.5 rounded-xl border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>刷新队列</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-3.5">
          {/* Upper Full-Width Card: Compact Word Typing Box & FSRS Rating */}
          <div
            className={`rounded-2xl border border-slate-200 bg-white shadow-sm ${
              compactMobile ? "p-3.5" : "p-4 sm:px-6 sm:py-4"
            }`}
          >
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700">
                  {currentWord.is_new ? "新词" : "FSRS 复习"}{currentWord.unit_index ? " · U"+currentWord.unit_index : ""}
                </span>
                {detail?.level_tags.map((tag) => (
                  <span
                    key={tag}
                    className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600"
                  >
                    {tag}
                  </span>
                ))}
                {detail?.enriched && (
                  <span className="shrink-0 whitespace-nowrap rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                    本地词卡
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => playWordAudio(currentWord.word, "en-GB-SoniaNeural")}
                  className="flex items-center gap-1 whitespace-nowrap rounded-full border border-slate-200 px-2 py-0.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  title="播放英式发音"
                >
                  <Volume2 className="h-3 w-3 text-sky-600" />
                  <span className="text-[11px] text-slate-500">英</span>
                  <span className="font-mono text-[11px] text-slate-700">
                    {ukPhonetic || "/.../"}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => playWordAudio(currentWord.word, "en-US-AriaNeural")}
                  className="flex items-center gap-1 whitespace-nowrap rounded-full border border-slate-200 px-2 py-0.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  title="播放美式发音 (Tab)"
                >
                  <Volume2 className="h-3 w-3 text-indigo-600" />
                  <span className="text-[11px] text-slate-500">美</span>
                  <span className="font-mono text-[11px] text-slate-700">
                    {usPhonetic || "/.../"}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowGhostHint((v) => !v)}
                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-slate-200 px-2 py-0.5 text-[11px] text-slate-600 hover:bg-slate-50"
                >
                  {showGhostHint ? (
                    <Eye className="h-3 w-3" />
                  ) : (
                    <EyeOff className="h-3 w-3" />
                  )}
                  <span>{showGhostHint ? "半透" : "盲拼"}</span>
                </button>
                <button
                  type="button"
                  disabled={enrichingId === currentWord.id}
                  onClick={handleForceEnrich}
                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-slate-200 px-2 py-0.5 text-[11px] text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                  title="重新调用 AI 刷新词条解析"
                >
                  <RefreshCw
                    className={`h-3 w-3 ${
                      enrichingId === currentWord.id ? "animate-spin" : ""
                    }`}
                  />
                  <span>{enrichingId === currentWord.id ? "解析中" : "刷新"}</span>
                </button>
              </div>
            </div>

            {/* Concise Primary Meaning */}
            <div className="mx-auto max-w-3xl text-center">
              {definitions.length > 0 ? (
                <div className="flex flex-wrap items-baseline justify-center gap-x-4 gap-y-1">
                  {definitions.slice(0, 2).map((d, i) => (
                    <div
                      key={`${d.pos}-${i}`}
                      className="inline-flex items-center gap-1.5"
                    >
                      {d.pos && (
                        <span
                          className={`rounded border px-1.5 py-0.5 font-mono text-[11px] font-semibold ${getPosBadgeStyle(
                            d.pos
                          )}`}
                        >
                          {d.pos}
                        </span>
                      )}
                      <span
                        className={
                          i === 0
                            ? "text-xl font-bold text-slate-900 sm:text-2xl"
                            : "text-sm font-medium text-slate-600"
                        }
                      >
                        {d.meaning_zh}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <h2 className="text-xl font-bold text-slate-900 sm:text-2xl">
                  {currentWord.meaning}
                </h2>
              )}
            </div>

            {/* Typing Letter Slots (tap to focus mobile keyboard) */}
            <div
              onClick={() => mobileInputRef.current?.focus()}
              className={`relative my-3.5 flex cursor-text flex-wrap items-center justify-center gap-1.5 sm:gap-2 ${
                shake ? "animate-shake" : ""
              }`}
            >
              <input
                ref={mobileInputRef}
                type="text"
                value=""
                inputMode="text"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                aria-label="输入单词拼写"
                onChange={(e) => {
                  const val = e.target.value;
                  if (val) {
                    const lastChar = val[val.length - 1];
                    if (lastChar === currentWord.word[typed.length] || /^[a-zA-Z\-' .]$/.test(lastChar)) {
                      handleVirtualChar(lastChar);
                    }
                  }
                }}
                className="pointer-events-none absolute h-px w-px text-base opacity-0"
              />
              {currentWord.word.split("").map((ch, idx) => {
                const isSpace = ch === " ";
                const isTyped = idx < typed.length;
                const isCursor = !isCompleted && idx === typed.length;
                const showChar = isTyped || revealed;

                if (isSpace) {
                  return (
                    <div
                      key={`${currentWord.id}-${idx}`}
                      className={`flex items-center justify-center rounded-xl border-2 font-mono text-xs transition-all ${
                        compactMobile
                          ? "h-10 w-4"
                          : "h-10 w-4 sm:h-12 sm:w-5 sm:text-sm"
                      } ${
                        isTyped
                          ? "border-emerald-400 bg-emerald-50 text-emerald-600"
                          : isCursor
                            ? "border-indigo-500 bg-indigo-50/40 text-indigo-500"
                            : "border-dashed border-slate-200 bg-slate-50/60 text-slate-300"
                      }`}
                    >
                      ␣
                    </div>
                  );
                }

                return (
                  <div
                    key={`${currentWord.id}-${idx}`}
                    className={`flex items-center justify-center rounded-xl border-2 font-mono font-bold transition-all ${
                      compactMobile
                        ? "h-10 min-w-[1.9rem] px-1.5 text-lg"
                        : "h-10 min-w-[2rem] px-1.5 text-lg sm:h-12 sm:min-w-[2.4rem] sm:px-2 sm:text-xl"
                    } ${
                      isTyped
                        ? "border-emerald-500 bg-emerald-50 text-emerald-700"
                        : isCursor
                          ? "border-indigo-500 bg-indigo-50/40 text-indigo-950 shadow-sm"
                          : "border-slate-200 bg-slate-50 text-slate-300"
                    }`}
                  >
                    {showChar ? (
                      <span>{ch}</span>
                    ) : showGhostHint ? (
                      <span className="opacity-25">{ch}</span>
                    ) : (
                      <span className="opacity-20">_</span>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Compact Primary Example Sentence */}
            {primaryExample && (
              <div className="mx-auto flex max-w-2xl flex-wrap items-center justify-center gap-x-2 gap-y-0.5 rounded-xl bg-slate-50 px-4 py-2 text-center">
                <span className="text-xs sm:text-sm text-slate-700">
                  {isCompleted
                    ? highlightWordInSentence(primaryExample.en, currentWord.word)
                    : maskWordInSentence(primaryExample.en, currentWord.word)}
                </span>
                {primaryExample.zh && (
                  <span className="text-xs text-slate-500">· {primaryExample.zh}</span>
                )}
                {isCompleted && (
                  <button
                    type="button"
                    onClick={() => playWordAudio(primaryExample.en)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-700"
                  >
                    <Volume2 className="h-3.5 w-3.5" />
                    <span>朗读</span>
                  </button>
                )}
              </div>
            )}

            {/* Single-Row Compact Footer */}
            {!isCompleted ? (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-2 text-slate-400">
                  <button
                    type="button"
                    onClick={() => mobileInputRef.current?.focus()}
                    className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-slate-600 hover:bg-slate-100 md:hidden"
                  >
                    <Keyboard className="h-3.5 w-3.5 text-indigo-600" />
                    <span>唤起手机键盘</span>
                  </button>
                  <span className="hidden items-center gap-1.5 md:inline-flex">
                    <Keyboard className="h-3.5 w-3.5" />
                    <span>敲击键盘拼写单词 · Tab 重播美音</span>
                  </span>
                  {studyMode === "quiz" && rootAnalysis && (
                    <button
                      type="button"
                      onClick={() => setShowRootHintPeek((v) => !v)}
                      className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-medium text-amber-800 hover:bg-amber-100"
                    >
                      <Lightbulb className="h-3 w-3" />
                      <span>{showRootHintPeek ? "隐藏线索" : "词根线索"}</span>
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setRevealed(true)}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                >
                  查看答案并评分（仍需独立拼写）
                </button>

                {studyMode === "quiz" && showRootHintPeek && rootAnalysis && (
                  <div className="w-full rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-1.5 text-center text-xs text-amber-900">
                    {rootAnalysis.has_roots && rootAnalysis.parts.length > 0 ? (
                      <span>
                        构词线索：
                        {rootAnalysis.parts
                          .map((p) => `${getMorphemeStyle(p.kind).label}「${p.meaning}」`)
                          .join(" + ")}
                      </span>
                    ) : (
                      <span>{rootAnalysis.memory_tip || rootAnalysis.origin_story}</span>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="mt-3 space-y-2 border-t border-slate-100 pt-3">
                <div className="flex items-center justify-between text-[11px] text-slate-500">
                  <span>选择记忆掌握程度</span>
                  <span>
                    快捷键 <kbd className="rounded bg-slate-100 px-1 font-mono">1</kbd>–
                    <kbd className="rounded bg-slate-100 px-1 font-mono">4</kbd>
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {[
                    {
                      rating: 1 as const,
                      label: "1: 忘记",
                      sub: "Again",
                      cls: "border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100",
                    },
                    {
                      rating: 2 as const,
                      label: "2: 模糊",
                      sub: "Hard",
                      cls: "border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100",
                    },
                    {
                      rating: 3 as const,
                      label: "3: 认识",
                      sub: "Good",
                      cls: "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100",
                    },
                    {
                      rating: 4 as const,
                      label: "4: 简单",
                      sub: "Easy",
                      cls: "border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100",
                    },
                  ].map((btn) => (
                    <button
                      key={btn.rating}
                      type="button"
                      disabled={submitting}
                      onClick={() => handleRating(btn.rating)}
                      className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-all disabled:opacity-50 ${btn.cls}`}
                    >
                      <span>{btn.label}</span>
                      <span className="text-[10px] opacity-70">{btn.sub}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Lower Full-Width 3-Column Section (immediately visible on first screen!) */}
          {!showDetailSection ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed border-slate-300 bg-white/90 px-4 py-3 text-xs text-slate-600">
              <span>
                听写测验模式：拼写完成或点击「直接查看答案并评分」后，下方会自动展开词根拆解、完整词性与例句。
              </span>
              <button
                type="button"
                onClick={() => setStudyMode("study")}
                className="rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-1 font-semibold text-indigo-700 hover:bg-indigo-100"
              >
                切回精学模式
              </button>
            </div>
          ) : (
            detail && (
              <div
                className={`grid items-stretch gap-3.5 ${
                  compactMobile
                    ? "grid-cols-1"
                    : "grid-cols-1 md:grid-cols-2 lg:grid-cols-12"
                }`}
              >
                {/* Col 1 (5 cols): 词根词缀拆解 & 同根词族 */}
                <div
                  className={`flex h-full flex-col justify-between rounded-2xl border border-amber-200/80 bg-gradient-to-br from-amber-50/70 via-white to-white p-4 shadow-sm ${
                    compactMobile ? "" : "lg:col-span-5"
                  }`}
                >
                  <div>
                    <div className="mb-2.5 flex items-center justify-between">
                      <h3 className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                        <GitBranch className="h-4 w-4 text-amber-600" />
                        <span>
                          {rootAnalysis?.has_roots ? "词根词缀拆解" : "词源与记忆法"}
                        </span>
                      </h3>
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                        {rootAnalysis?.has_roots ? "构词公式" : "核心词助记"}
                      </span>
                    </div>

                    {enrichingId === currentWord.id && !rootAnalysis ? (
                      <div className="flex items-center gap-2 py-4 text-xs text-slate-500">
                        <Loader2 className="h-4 w-4 animate-spin text-indigo-500" />
                        <span>正在生成词根词缀与助记解析...</span>
                      </div>
                    ) : rootAnalysis ? (
                      <div className="space-y-2.5">
                        {rootAnalysis.has_roots && rootAnalysis.parts.length > 0 && (
                          <>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {rootAnalysis.parts.map((p, idx) => {
                                const st = getMorphemeStyle(p.kind);
                                return (
                                  <React.Fragment key={`${p.part}-${idx}`}>
                                    {idx > 0 && (
                                      <span className="text-xs font-bold text-slate-400">
                                        +
                                      </span>
                                    )}
                                    <div
                                      className={`rounded-xl border px-2.5 py-1 text-center ${st.box}`}
                                    >
                                      <div className="font-mono text-xs font-bold">
                                        {p.part}
                                      </div>
                                      <div className={`text-[10px] font-medium ${st.tag}`}>
                                        {st.label} · {p.meaning}
                                      </div>
                                    </div>
                                  </React.Fragment>
                                );
                              })}
                            </div>
                            {rootAnalysis.formula && (
                              <p className="rounded-lg bg-white/90 px-2.5 py-1 text-[11px] font-medium text-slate-700 ring-1 ring-amber-200/60">
                                推导：{rootAnalysis.formula}
                              </p>
                            )}
                          </>
                        )}

                        {rootAnalysis.origin_story && (
                          <p className="text-xs leading-relaxed text-slate-700">
                            <span className="font-semibold text-slate-900">词源：</span>
                            {rootAnalysis.origin_story}
                          </p>
                        )}
                        {rootAnalysis.memory_tip && (
                          <div className="rounded-xl bg-amber-100/60 px-3 py-2 text-xs leading-relaxed text-amber-950">
                            <span className="font-semibold">助记：</span>
                            {rootAnalysis.memory_tip}
                          </div>
                        )}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-400">
                        暂无词根信息，可点击右上角「刷新」生成或运行全库预解析。
                      </p>
                    )}
                  </div>

                  {detail.word_family.length > 0 && (
                    <div className="mt-3 border-t border-amber-200/60 pt-2.5">
                      <div className="mb-1.5 text-[11px] font-semibold text-slate-700">
                        同根派生词族（点击朗读 · 点 + 加入生词本）
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {detail.word_family.map((wf) => {
                          const lower = wf.word.trim().toLowerCase();
                          const added = Boolean(addedFamilyWords[lower]);
                          return (
                            <div
                              key={wf.word}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-0.5 text-[11px] shadow-sm"
                            >
                              <button
                                type="button"
                                onClick={() => playWordAudio(wf.word)}
                                className="flex items-center gap-1 text-left hover:text-indigo-700"
                              >
                                <span className="font-semibold text-slate-900">
                                  {wf.word}
                                </span>
                                {wf.pos && (
                                  <span className="font-mono text-[10px] text-slate-400">
                                    {wf.pos}
                                  </span>
                                )}
                                <span className="text-slate-600">{wf.meaning_zh}</span>
                              </button>
                              <button
                                type="button"
                                disabled={added}
                                onClick={() =>
                                  handleAddFamilyWord(wf.word, wf.pos, wf.meaning_zh)
                                }
                                title="加入 FSRS 生词本"
                                className={`rounded p-0.5 transition-colors ${
                                  added
                                    ? "bg-emerald-100 text-emerald-700"
                                    : "bg-slate-100 text-indigo-800 hover:bg-indigo-100 hover:text-indigo-900"
                                }`}
                              >
                                {added ? (
                                  <Check className="h-3 w-3" />
                                ) : (
                                  <Plus className="h-3 w-3" />
                                )}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {/* Col 2 (4 cols): 完整多词性释义 & 词形辨析 */}
                <div
                  className={`flex h-full flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-sm ${
                    compactMobile ? "" : "lg:col-span-4"
                  }`}
                >
                  <div>
                    <h3 className="mb-2.5 flex items-center gap-1.5 text-xs font-bold text-slate-900">
                      <Layers className="h-4 w-4 text-indigo-600" />
                      <span>完整多词性与双语释义</span>
                    </h3>

                    <div className="space-y-1.5">
                      {definitions.map((d, idx) => (
                        <div
                          key={`${d.pos}-${idx}`}
                          className="rounded-xl bg-slate-50/90 px-3 py-2"
                        >
                          <div className="flex flex-wrap items-baseline gap-1.5">
                            {d.pos && (
                              <span
                                className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${getPosBadgeStyle(
                                  d.pos
                                )}`}
                              >
                                {d.pos}
                              </span>
                            )}
                            <span className="text-xs font-semibold text-slate-900">
                              {d.meaning_zh}
                            </span>
                          </div>
                          {d.meaning_en && (
                            <p className="mt-0.5 text-[11px] leading-snug text-slate-500">
                              {d.meaning_en}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    {detail.word_forms.length > 0 && (
                      <div className="mt-3 border-t border-slate-100 pt-2.5">
                        <div className="mb-1 text-[11px] font-semibold text-slate-600">
                          词形变化
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {detail.word_forms.map((form) => (
                            <span
                              key={form}
                              className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] text-slate-700"
                            >
                              {form}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {detail.synonyms.length > 0 && (
                      <div className="border-t border-slate-100 pt-2.5">
                        <div className="mb-1 text-[11px] font-semibold text-slate-600">
                          近义 / 易混辨析
                        </div>
                        <div className="space-y-1">
                          {detail.synonyms.map((syn) => (
                            <div
                              key={syn.word}
                              className="rounded-lg border border-indigo-100 bg-indigo-50/40 px-2.5 py-1.5 text-[11px] text-indigo-950"
                            >
                              <span className="mr-1 font-mono font-bold text-indigo-700">
                                {syn.word}
                              </span>
                              <span>{syn.diff_zh}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Col 3 (3 cols): 高频词组搭配 & 双语语境例句 */}
                <div
                  className={`flex h-full flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-sm ${
                    compactMobile ? "" : "md:col-span-2 lg:col-span-3"
                  }`}
                >
                  <div className="space-y-3">
                    {detail.collocations.length > 0 && (
                      <div>
                        <h3 className="mb-2 flex items-center gap-1.5 text-xs font-bold text-slate-900">
                          <BookMarked className="h-4 w-4 text-emerald-600" />
                          <span>高频词组搭配</span>
                        </h3>
                        <div className="space-y-1.5">
                          {detail.collocations.map((col) => (
                            <button
                              key={col.phrase}
                              type="button"
                              onClick={() => playWordAudio(col.phrase)}
                              className="flex w-full items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50 px-2.5 py-1.5 text-left text-[11px] hover:border-emerald-200 hover:bg-emerald-50/60"
                            >
                              <div className="min-w-0">
                                <div className="truncate font-semibold text-slate-900">
                                  {col.phrase}
                                </div>
                                <div className="truncate text-slate-500">
                                  {col.meaning_zh}
                                </div>
                              </div>
                              <Volume2 className="h-3 w-3 shrink-0 text-emerald-600" />
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {detail.examples.length > 0 && (
                      <div
                        className={
                          detail.collocations.length > 0
                            ? "border-t border-slate-100 pt-2.5"
                            : ""
                        }
                      >
                        <h3 className="mb-2 flex items-center gap-1.5 text-xs font-bold text-slate-900">
                          <Volume2 className="h-3.5 w-3.5 text-indigo-600" />
                          <span>双语语境例句</span>
                        </h3>
                        <div className="space-y-2">
                          {detail.examples.map((ex, idx) => (
                            <div
                              key={`${ex.en}-${idx}`}
                              className="flex items-start justify-between gap-1.5 rounded-xl bg-slate-50 px-2.5 py-2"
                            >
                              <div className="space-y-0.5 text-[11px]">
                                <p className="leading-snug text-slate-800">
                                  {isCompleted
                                    ? highlightWordInSentence(ex.en, currentWord.word)
                                    : maskWordInSentence(ex.en, currentWord.word)}
                                </p>
                                {ex.zh && (
                                  <p className="text-slate-500">{ex.zh}</p>
                                )}
                              </div>
                              {isCompleted && (
                                <button
                                  type="button"
                                  onClick={() => playWordAudio(ex.en)}
                                  className="mt-0.5 shrink-0 rounded-full border border-slate-200 bg-white p-1 text-indigo-600 hover:bg-indigo-50"
                                  title="朗读例句"
                                >
                                  <Volume2 className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {detail.collocations.length === 0 && detail.examples.length === 0 && (
                      <p className="py-4 text-center text-xs text-slate-400">
                        暂无搭配与例句
                      </p>
                    )}
                  </div>
                </div>
              </div>
            )
          )}
        </div>
      )}

      {/* Wordbook & Scientific Curriculum Modal */}
      <WordbookModal
        open={showWordbookModal}
        onClose={() => setShowWordbookModal(false)}
        onChanged={() => {
          setScope("core");

          void loadQueue({selected:""});
          onStatsChange();
        }}
      />

      {/* Manage / CSV Import Modal */}
      {showManageModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-sm">
          <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <h3 className="text-sm font-semibold text-slate-900">
                词库管理与词根批量补全
              </h3>
              <button
                type="button"
                onClick={() => setShowManageModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-5 overflow-y-auto p-5">
              {manageMsg && (
                <div className="rounded-xl bg-indigo-50 px-3.5 py-2 text-xs text-indigo-700">
                  {manageMsg}
                </div>
              )}

              {/* Local Batch Pre-Enrichment Progress Panel */}
              <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-amber-950">
                      本地词库预解析进度（已脱离每次背词调用 API）
                    </div>
                    <div className="text-[11px] text-amber-800">
                      {enrichStatus
                        ? `已离线缓存 ${enrichStatus.enriched_total} / ${enrichStatus.total_words} 词 (${enrichStatus.percent}%)`
                        : "正在读取本地解析进度..."}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={loadEnrichStatus}
                      className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-amber-900 hover:bg-amber-100"
                    >
                      <RefreshCw className="h-3 w-3" />
                      <span>刷新进度</span>
                    </button>
                    <button
                      type="button"
                      disabled={batchEnriching}
                      onClick={handleBatchEnrichNext}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 font-medium text-white hover:bg-amber-700 disabled:opacity-50"
                    >
                      {batchEnriching ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5" />
                      )}
                      <span>{batchEnriching ? "补全中..." : "手动补全 10 词"}</span>
                    </button>
                  </div>
                </div>

                {enrichStatus && (
                  <>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-amber-200/70">
                      <div
                        className="h-full rounded-full bg-amber-600 transition-all"
                        style={{ width: `${Math.min(100, enrichStatus.percent)}%` }}
                      />
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {enrichStatus.by_wordbook
                        .filter((b) => b.total > 0)
                        .map((b) => (
                          <span
                            key={b.id}
                            className="rounded-lg border border-amber-200 bg-white/90 px-2 py-1 text-[10px] text-slate-700"
                          >
                            {b.name.split("（")[0]}：
                            <strong className="text-amber-800">
                              {b.enriched}/{b.total}
                            </strong>{" "}
                            ({b.percent}%)
                          </span>
                        ))}
                    </div>
                  </>
                )}
              </div>

              {/* Add Single Word */}
              <form
                onSubmit={handleAddWord}
                className="grid grid-cols-1 gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-2"
              >
                <input
                  type="text"
                  required
                  placeholder="英文单词 (如 schedule)"
                  value={newWord}
                  onChange={(e) => setNewWord(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none"
                />
                <input
                  type="text"
                  required
                  placeholder="中文释义 (如 n. 日程表；v. 安排)"
                  value={newMeaning}
                  onChange={(e) => setNewMeaning(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none"
                />
                <input
                  type="text"
                  placeholder="音标 (可选，如 /ˈskedʒuːl/)"
                  value={newPhonetic}
                  onChange={(e) => setNewPhonetic(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none"
                />
                <input
                  type="text"
                  placeholder="例句 (可选)"
                  value={newExample}
                  onChange={(e) => setNewExample(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none"
                />
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 sm:col-span-2">
                  <button
                    type="button"
                    onClick={() => csvInputRef.current?.click()}
                    className="flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
                    <span>批量导入 CSV (word,meaning,phonetic,example)</span>
                  </button>
                  <input
                    ref={csvInputRef}
                    type="file"
                    accept=".csv"
                    onChange={handleCsvUpload}
                    className="hidden"
                  />
                  <button
                    type="submit"
                    className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-indigo-700"
                  >
                    添加单词
                  </button>
                </div>
              </form>

              {/* Search & Browse */}
              <div className="space-y-2.5">
                <input
                  type="text"
                  placeholder="搜索词库单词或中文释义..."
                  value={searchQ}
                  onChange={(e) => setSearchQ(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-xs focus:border-indigo-500 focus:outline-none"
                />
                <div className="max-h-64 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200">
                  {wordList.map((w) => {
                    const isExpanded = expandedListWordId === w.id;
                    const wDetail = w.detail;
                    return (
                      <div key={w.id} className="px-3.5 py-2.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedListWordId(isExpanded ? null : w.id)
                            }
                            className="flex flex-1 flex-wrap items-center gap-1.5 text-left"
                          >
                            <span className="font-semibold text-slate-900">
                              {w.word}
                            </span>
                            {w.phonetic && (
                              <span className="font-mono text-slate-400">
                                {w.phonetic}
                              </span>
                            )}
                            <span className="line-clamp-1 text-slate-600">
                              {w.meaning}
                            </span>
                            {wDetail?.enriched && (
                              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                                本地词卡
                              </span>
                            )}
                            {isExpanded ? (
                              <ChevronUp className="h-3.5 w-3.5 text-slate-400" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                            )}
                          </button>
                          <button type="button" onClick={async () => {
                            try {
                              if (w.in_notebook) await api.deleteVocab(w.id);
                              else await api.addVocab({word:w.word,meaning:w.meaning.slice(0,300),source:"custom"});
                              setManageMsg(w.in_notebook ? "已从生词本移除，学习记录保留。" : "已加入生词本。");
                              await loadWordList(searchQ);
                              await loadQueue();
                            } catch (err) { setManageMsg(err instanceof Error ? err.message : "更新失败"); }
                          }} className="rounded p-1 text-xs text-indigo-700 hover:bg-indigo-50">
                            {w.in_notebook ? "移出生词本" : "加入生词本"}
                          </button>
                        </div>

                        {isExpanded && wDetail && (
                          <div className="mt-2 space-y-1.5 rounded-xl bg-slate-50 p-3 text-[11px] text-slate-700">
                            {wDetail.definitions.map((d, di) => (
                              <div key={di} className="flex items-baseline gap-1.5">
                                {d.pos && (
                                  <span className="font-mono font-semibold text-indigo-700">
                                    {d.pos}
                                  </span>
                                )}
                                <span>{d.meaning_zh}</span>
                              </div>
                            ))}
                            {wDetail.root_analysis?.formula && (
                              <div className="text-amber-800">
                                词根：{wDetail.root_analysis.formula}
                              </div>
                            )}
                            {wDetail.root_analysis?.memory_tip && (
                              <div className="text-slate-500">
                                助记：{wDetail.root_analysis.memory_tip}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {wordList.length === 0 && (
                    <div className="py-6 text-center text-xs text-slate-400">
                      暂无匹配词条
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
