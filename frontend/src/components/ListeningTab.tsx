"use client";

import {useBookAudio} from "@/lib/material";
import {personalStorage} from "@/lib/account";
import useRecorder from "@/hooks/useRecorder";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowRight,
  BookOpenCheck,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Link2,
  Loader2,
  Mic,
  Pause,
  Play,
  Radio,
  Repeat,
  RotateCcw,
  Sparkles,
  Square,
  Archive,
  Upload,
  Volume2,
  X,
} from "lucide-react";
import {
  api,
  type CurriculumOverview,
  type ExplainWordResponse,
  type MediaItem,
  type ShadowEvalResponse,
  type ShadowSentenceBest,
  type ShadowSessionResponse,
  type SubtitleSegment,
} from "@/lib/api";

interface ListeningTabProps {
  onStatsChange: () => void;
  onPracticeInSpeaking?: (mediaId: number) => void;
  initialMediaId?: number;
  onLessonChange?: (id?: number) => void;
  compactMobile?: boolean;
}

type TrackFilter = "all" | "pronunciation" | "grammar" | "context" | "textbook";
type LevelFilter = "all" | "A1" | "A2" | "B1" | "B2+" | "VOA";
type SubtitleMode = "bilingual" | "english" | "blind";
type LessonStyle = "dialogue" | "podcast" | "story";
type RecordMode = "idle" | "waiting_cue" | "single" | "realtime";

function formatSec(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function sourceBadgeClass(tag?: string): string {
  if (!tag) return "bg-slate-100 text-slate-600";
  if (tag.includes("VOA")) return "bg-teal-50 text-teal-700 ring-1 ring-teal-200";
  if (tag.includes("发音")) return "bg-fuchsia-50 text-fuchsia-700 ring-1 ring-fuchsia-200";
  if (tag.includes("语法")) return "bg-sky-50 text-sky-700 ring-1 ring-sky-200";
  if (tag.includes("同步")) return "bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200";
  if (tag.includes("高阶")) return "bg-violet-50 text-violet-700 ring-1 ring-violet-200";
  return "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200";
}

function scoreToneClass(score: number): string {
  if (score >= 85) return "bg-emerald-100 text-emerald-800 ring-1 ring-emerald-300";
  if (score >= 65) return "bg-amber-100 text-amber-800 ring-1 ring-amber-300";
  return "bg-rose-100 text-rose-800 ring-1 ring-rose-300";
}

function playCueBeep(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = 660;
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.14);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.14);
    setTimeout(() => ctx.close().catch(() => {}), 220);
  } catch {
    // ignore Web Audio block
  }
}

export default function ListeningTab({
  onStatsChange,
  onPracticeInSpeaking,
  initialMediaId,
  onLessonChange,
  compactMobile = false,
}: ListeningTabProps) {
  const [curriculum, setCurriculum] = useState<CurriculumOverview | null>(null);
  const [trackFilter, setTrackFilter] = useState<TrackFilter>("all");
  const [levelFilter, setLevelFilter] = useState<LevelFilter>("all");
  const [lessonStyle, setLessonStyle] = useState<LessonStyle>("dialogue");
  const [generatingLesson, setGeneratingLesson] = useState(false);

  const [mediaList, setMediaList] = useState<MediaItem[]>([]);
  const [activeMedia, setActiveMedia] = useState<MediaItem | null>(null);
  const lessonAudio=useBookAudio(activeMedia?.playback_url);
  const [subtitles, setSubtitles] = useState<SubtitleSegment[]>([]);
  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1.0);

  const [subtitleMode, setSubtitleMode] = useState<SubtitleMode>("bilingual");
  const [showGrammarNotes, setShowGrammarNotes] = useState(false);
  const [showImportDrawer, setShowImportDrawer] = useState(false);
  const [loopSentence, setLoopSentence] = useState(false);
  const [activeIdx, setActiveIdx] = useState<number>(0);

  // Upload / YouTube
  const [uploading, setUploading] = useState(false);
  const [ytUrl, setYtUrl] = useState("");
  const [dragActive, setDragActive] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Word Explain Popover
  const [explaining, setExplaining] = useState(false);
  const [wordCard, setWordCard] = useState<ExplainWordResponse | null>(null);
  const [addedToVocab, setAddedToVocab] = useState(false);

  // Shadowing & Pronunciation Studio
  const [recordMode, setRecordMode] = useState<RecordMode>("idle");
  const [autoRecordAfterNative, setAutoRecordAfterNative] = useState(true);
  const [evaluating, setEvaluating] = useState(false);
  const [liveTranscript, setLiveTranscript] = useState("");
  const [archive, setArchive] = useState<{id:number;title:string}[]>([]);
  const [pendingMic,setPendingMic] = useState(false);
  const [resumeAt,setResumeAt] = useState(0);
  const {begin,finish,cancel} = useRecorder();
  const generation = useRef(0);
  const firstId = useRef(initialMediaId);
  const clips = useRef(new Map<number, string>());
  const comparison = useRef<HTMLAudioElement | null>(null);
  const cueTimer = useRef<number | undefined>(undefined);
  const compareTimer = useRef<number | undefined>(undefined);
  const lastSaved = useRef(-1);
  const [activeEval, setActiveEval] = useState<ShadowEvalResponse | null>(null);
  const [sessionSummary, setSessionSummary] = useState<ShadowSessionResponse | null>(null);
  const [sentenceEvals, setSentenceEvals] = useState<Record<number, ShadowEvalResponse>>({});
  const [historyScores, setHistoryScores] = useState<Record<number, ShadowSentenceBest>>({});

  const playerRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const subtitleRefs = useRef<Array<HTMLDivElement | null>>([]);
  const waveCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const micStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const speechRecRef = useRef<{ stop: () => void } | null>(null);

  const coveredSeqsRef = useRef<Set<number>>(new Set());
  const nativeClipEndRef = useRef<number | null>(null);
  const pendingAutoRecordSegRef = useRef<SubtitleSegment | null>(null);
  const activeMediaRef = useRef<MediaItem | null>(null);
  const subtitlesRef = useRef<SubtitleSegment[]>([]);
  const activeIdxRef = useRef<number>(0);

  useEffect(() => {
    activeMediaRef.current = activeMedia;
  }, [activeMedia]);
  useEffect(() => {
    subtitlesRef.current = subtitles;
  }, [subtitles]);
  useEffect(() => {
    activeIdxRef.current = activeIdx;
  }, [activeIdx]);

  const stopWaveformAndMic = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    micStreamRef.current = null;
    if (speechRecRef.current) {
      try {
        speechRecRef.current.stop();
      } catch {
        // ignore
      }
      speechRecRef.current = null;
    }
  }, []);

  const disposeCapture = useCallback(() => {
    generation.current++;
    window.clearTimeout(cueTimer.current);
    window.clearTimeout(compareTimer.current);
    comparison.current?.pause();
    comparison.current = null;
    cancel();
    stopWaveformAndMic();
    new Set(clips.current.values()).forEach(u => URL.revokeObjectURL(u));
    clips.current.clear();
    nativeClipEndRef.current = null;
    pendingAutoRecordSegRef.current = null;
  }, [cancel, stopWaveformAndMic]);

  useEffect(() => disposeCapture, [disposeCapture]);

  const startWaveformVisualization = useCallback((stream: MediaStream) => {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      source.connect(analyser);
      audioCtxRef.current = ctx;

      const dataArray = new Uint8Array(analyser.frequencyBinCount);
      const draw = () => {
        const canvas = waveCanvasRef.current;
        if (!canvas) return;
        const c2d = canvas.getContext("2d");
        if (!c2d) return;

        analyser.getByteFrequencyData(dataArray);
        const w = canvas.width;
        const h = canvas.height;
        c2d.clearRect(0, 0, w, h);
        c2d.fillStyle = "#0f172a";
        c2d.fillRect(0, 0, w, h);

        const bars = 36;
        const gap = 3;
        const barW = Math.max(3, (w - gap * (bars + 1)) / bars);
        for (let i = 0; i < bars; i++) {
          const v = dataArray[i % dataArray.length] / 255;
          const barH = Math.max(4, v * (h - 10));
          const x = gap + i * (barW + gap);
          const y = (h - barH) / 2;
          c2d.fillStyle = v > 0.55 ? "#34d399" : v > 0.25 ? "#6366f1" : "#475569";
          c2d.beginPath();
          c2d.roundRect(x, y, barW, barH, 2);
          c2d.fill();
        }
        rafRef.current = requestAnimationFrame(draw);
      };
      draw();
    } catch {
      // ignore canvas errors
    }
  }, []);

  useEffect(() => {
    if ((recordMode === "single" || recordMode === "realtime") && micStreamRef.current) {
      startWaveformVisualization(micStreamRef.current);
    }
  }, [recordMode,startWaveformVisualization]);

  const loadShadowHistory = useCallback(async (mediaId: number) => {
    const version = generation.current;
    try {
      const hist = await api.getShadowHistory(mediaId);
      const map: Record<number, ShadowSentenceBest> = {};
      for (const h of hist) {
        map[h.seq_index] = h;
      }
      if (generation.current === version) setHistoryScores(map);
    } catch {
      if (generation.current === version) setHistoryScores({});
    }
  }, []);

  const selectMedia = useCallback(
    async (mediaId: number) => {
      playerRef.current?.pause();
      disposeCapture();
      const version = generation.current;
      setRecordMode("idle");
      setPendingMic(false);
      setEvaluating(false);
      setHistoryScores({});
      setSubtitles([]);
      setActiveMedia(null);
      setResumeAt(0);
      setError(null);
      setWordCard(null);
      setActiveEval(null);
      setSessionSummary(null);
      setSentenceEvals({});
      setLiveTranscript("");
      nativeClipEndRef.current = null;
      pendingAutoRecordSegRef.current = null;
      try {
        if (!mediaId) { onLessonChange?.(undefined); return; }
        const detail = await api.getMediaSubtitles(mediaId);
        if (generation.current !== version) return;
        onLessonChange?.(mediaId);
        lastSaved.current = -1;
        try {
          const t = Number(personalStorage.getItem("englishhub.play." + mediaId));
          if (t >= 2 && t < detail.media.duration_sec - 1) setResumeAt(t);
        } catch {}
        setActiveMedia(detail.media);
        setSubtitles(detail.subtitles);
        setActiveIdx(0);
        setCurrentTime(0);
        setIsPlaying(false);
        await loadShadowHistory(mediaId);
      } catch (err) {
        if (generation.current === version) setError(err instanceof Error ? err.message : "读取字幕失败");
      }
    },
    [loadShadowHistory, disposeCapture, onLessonChange]
  );

  const refreshMediaList = useCallback(
    async (selectId?: number) => {
      try {
        const version = generation.current;
        const list = await api.listMedia();
        if (generation.current !== version) return;
        api.archivedMedia().then(setArchive).catch(()=>{});
        setMediaList(list);
        if (selectId !== undefined || !activeMediaRef.current) {
          setTrackFilter("all");
          setLevelFilter("all");
          await selectMedia(list.find(m=>m.id===selectId)?.id ?? list[0]?.id ?? 0);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "加载素材列表失败");
      }
    },
    [selectMedia]
  );

  useEffect(() => {
    refreshMediaList(firstId.current);
    api
      .getCurriculumOverview()
      .then((ov) => setCurriculum(ov))
      .catch(() => {});
  }, [refreshMediaList]);

  const trackCounts = useMemo(() => {
    const counts: Record<TrackFilter, number> = {
      all: mediaList.length,
      pronunciation: 0,
      grammar: 0,
      context: 0,
      textbook: 0,
    };
    for (const m of mediaList) {
      const tr = (m.training_track || "context") as TrackFilter;
      if (tr in counts && tr !== "all") {
        counts[tr] += 1;
      }
    }
    return counts;
  }, [mediaList]);

  const filteredMedia = useMemo(() => {
    return mediaList.filter((m) => {
      if (trackFilter !== "all" && (m.training_track || "context") !== trackFilter) {
        return false;
      }
      if (levelFilter === "VOA") {
        return (m.source_tag || "").includes("VOA");
      }
      if (levelFilter === "B2+") {
        const lv = (m.cefr_level || "").toUpperCase();
        return lv.includes("B2") || lv.includes("C1");
      }
      if (levelFilter !== "all") {
        return (m.cefr_level || "").toUpperCase().startsWith(levelFilter);
      }
      return true;
    });
  }, [levelFilter, mediaList, trackFilter]);

  const activeUnitInfo = useMemo(() => {
    if (!curriculum) return { unitIndex: 1, sampleWords: [] as string[] };
    const requested = curriculum.settings.active_unit_index;
    const activeUnit =
      (requested > 0
        ? curriculum.active_units.find((u) => u.unit_index === requested)
        : curriculum.active_units.find((u) => u.status === "active")) ||
      curriculum.active_units[curriculum.active_units.length-1];
    return {
      unitIndex: activeUnit?.unit_index || 1,
      sampleWords: activeUnit?.sample_words || [],
    };
  }, [curriculum]);

  const highlightedWordsSet = useMemo(() => {
    const s = new Set<string>();
    for (const w of activeMedia?.target_words || []) {
      const clean = w.trim().toLowerCase();
      if (clean) s.add(clean);
    }
    for (const w of activeUnitInfo.sampleWords) {
      const clean = w.trim().toLowerCase();
      if (clean) s.add(clean);
    }
    return s;
  }, [activeMedia?.target_words, activeUnitInfo.sampleWords]);

  const startLiveRecording = useCallback(
    async (mode: "single" | "realtime", segForSingle?: SubtitleSegment) => {
      const media = activeMediaRef.current;
      if (!media || evaluating) return;
      setError(null);
      setLiveTranscript("");
      if (mode === "realtime") {
        coveredSeqsRef.current = new Set([
          subtitlesRef.current[activeIdxRef.current]?.seq_index ?? 0,
        ]);
      }

      const version = generation.current;
      const lines = subtitlesRef.current;
      const startLine = segForSingle || lines[activeIdxRef.current];
      if (!startLine) return;
      setPendingMic(true);
      void begin({
        seconds: mode === "single" ? 90 : 900,
        ready: stream => {
          setPendingMic(false);
          micStreamRef.current = stream;
          setRecordMode(mode);
          // Optional live interim browser captions during shadowing
          const SpeechRec =
            (window as unknown as { SpeechRecognition?: new () => unknown }).SpeechRecognition ||
            (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;
          if (SpeechRec) {
            try {
              const rec = new SpeechRec() as {
                lang: string;
                continuous: boolean;
                interimResults: boolean;
                onresult: (ev: {
                  results: ArrayLike<{ 0: { transcript: string } }>;
                }) => void;
                onerror: () => void;
                start: () => void;
                stop: () => void;
              };
              rec.lang = "en-US";
              rec.continuous = true;
              rec.interimResults = true;
              rec.onresult = (ev) => {
                const parts: string[] = [];
                for (let i = 0; i < ev.results.length; i++) {
                  parts.push(ev.results[i][0].transcript);
                }
                setLiveTranscript(parts.join(" ").trim());
              };
              rec.onerror = () => {};
              rec.start();
              speechRecRef.current = rec;
            } catch {
              // ignore unsupported speech recognition
            }
          }

          if (mode === "realtime") {
            const el = playerRef.current;
            const startSeg = startLine;
            if (el) {
              if (startSeg) {
                el.currentTime = startSeg.start_time;
              }
              el.playbackRate = playbackRate;
              el.play().catch(() => {
                if (generation.current !== version) return;
                cancel();
                stopWaveformAndMic();
                setRecordMode("idle");
                setIsPlaying(false);
                setError("原声无法播放，本次录音已取消。");
              });
              setIsPlaying(true);
            }
          }
        },
        failed: () => {
          stopWaveformAndMic();
          setPendingMic(false);
          setRecordMode("idle");
          setError("无法录音，请检查麦克风权限和浏览器支持。");
        },
        done: async blob => {
          stopWaveformAndMic();
          setRecordMode("idle");
          if (mode === "realtime") playerRef.current?.pause();
          if (blob.size < 400) { setError("录音过短，请重新跟读。"); return; }
          setEvaluating(true);
          try {
            const covered = lines.filter(s=>coveredSeqsRef.current.has(s.seq_index));
            const session = mode === "realtime" ? await api.evaluateShadowSession({
              mediaId:media.id,segments:covered,audioBlob:blob
            }) : null;
            const scores = session ? session.sentences : [await api.evaluateShadowSentence({
              mediaId:media.id, seqIndex:startLine.seq_index, targetText:startLine.text,
              refStart:startLine.start_time,refEnd:startLine.end_time,audioBlob:blob
            })];
            if (version !== generation.current) return;
            const url = URL.createObjectURL(blob);
            const old = new Set([...clips.current.values(),url]);
            const updates: Record<number, ShadowEvalResponse> = {};
            for (const score of scores) {
              updates[score.seq_index] = score;
              if (!session || score.clip_end != null) clips.current.set(score.seq_index, url);
              else clips.current.delete(score.seq_index);
            }
            for (const used of clips.current.values()) old.delete(used);
            old.forEach(u=>URL.revokeObjectURL(u));
            setSessionSummary(session);
            setSentenceEvals(prev=>({...prev,...updates}));
            setActiveEval(scores[0] ?? null);
            if (scores[0]) setActiveIdx(lines.findIndex(s=>s.seq_index===scores[0].seq_index));
            await loadShadowHistory(media.id);
          } catch (err) {
            if (version === generation.current) setError(err instanceof Error ? err.message : "跟读评测失败");
          } finally {
            if (version === generation.current) setEvaluating(false);
          }
        }
      });
    }, [begin,cancel,evaluating,loadShadowHistory,playbackRate,stopWaveformAndMic]
  );

  const stopLiveRecording = useCallback(() => {
    window.clearTimeout(cueTimer.current);
    nativeClipEndRef.current = null;
    pendingAutoRecordSegRef.current = null;
    playerRef.current?.pause();
    setIsPlaying(false);
    if (pendingMic || recordMode === "waiting_cue") {
      cancel();
      setPendingMic(false);
      setRecordMode("idle");
    } else finish();
  }, [pendingMic,recordMode,cancel,finish]);

  const handleTimeUpdate = () => {
    const el = playerRef.current;
    if (!el) return;
    const t = el.currentTime;
    setCurrentTime(t);
    if (activeMedia && Math.floor(t) !== lastSaved.current && t >= 1) {
      lastSaved.current = Math.floor(t);
      setResumeAt(0);
      try { personalStorage.setItem("englishhub.play." + activeMedia.id, String(lastSaved.current)); } catch {}
    }

    // Handle bounded single-sentence native playback (for listen-then-auto-record or A/B compare)
    if (nativeClipEndRef.current !== null && t >= nativeClipEndRef.current) {
      nativeClipEndRef.current = null;
      el.pause();
      setIsPlaying(false);
      const pendingSeg = pendingAutoRecordSegRef.current;
      pendingAutoRecordSegRef.current = null;
      if (pendingSeg) {
        playCueBeep();
        cueTimer.current = window.setTimeout(() => {
          startLiveRecording("single", pendingSeg);
        }, 160);
      }
      return;
    }

    if (subtitles.length === 0) return;

    if (loopSentence && recordMode !== "realtime" && subtitles[activeIdx]) {
      const seg = subtitles[activeIdx];
      if (t >= seg.end_time) {
        el.currentTime = seg.start_time;
        return;
      }
    }

    const foundIdx = subtitles.findIndex(
      (s) => t >= s.start_time && t <= s.end_time
    );
    if (foundIdx !== -1) {
      if (recordMode === "realtime") {
        coveredSeqsRef.current.add(subtitles[foundIdx].seq_index);
      }
      if (foundIdx !== activeIdx) {
        setActiveIdx(foundIdx);
        subtitleRefs.current[foundIdx]?.scrollIntoView({
          behavior: "smooth",
          block: "nearest",
        });
      }
    }
  };

  const jumpToSegment = useCallback(
    (idx: number) => {
      const seg = subtitles[idx];
      const el = playerRef.current;
      if (!seg || !el) return;
      nativeClipEndRef.current = null;
      pendingAutoRecordSegRef.current = null;
      setActiveIdx(idx);
      if (sentenceEvals[seg.seq_index]) {
        setActiveEval(sentenceEvals[seg.seq_index]);
      }
      el.currentTime = seg.start_time;
      el.play().catch(() => {});
      setIsPlaying(true);
    },
    [sentenceEvals, subtitles]
  );

  const playNativeSegment = useCallback((seg: SubtitleSegment) => {
    const el = playerRef.current;
    if (!el || !seg) return;
    pendingAutoRecordSegRef.current = null;
    nativeClipEndRef.current = Math.max(seg.start_time + 0.3, seg.end_time);
    el.currentTime = seg.start_time;
    el.play().catch(() => {});
    setIsPlaying(true);
  }, []);

  const evalSeg = subtitles.find(s=>s.seq_index===activeEval?.seq_index);
  const shadowAudioUrl = activeEval && clips.current.get(activeEval.seq_index);
  const playMine = () => {
    if (!shadowAudioUrl || !activeEval) return;
    comparison.current?.pause();
    const audio = new Audio(shadowAudioUrl);
    comparison.current = audio;
    if (activeEval.clip_end != null) {
      const end = activeEval.clip_end;
      audio.onloadedmetadata = () => { audio.currentTime = activeEval.clip_start ?? 0; };
      audio.ontimeupdate = () => { if (audio.currentTime >= end) audio.pause(); };
    }
    audio.play().catch(()=>setError("录音回放失败，请重新录制。"));
  };
  const compareNativeThenUser = (seg: SubtitleSegment) => {
    window.clearTimeout(compareTimer.current);
    playNativeSegment(seg);
    compareTimer.current = window.setTimeout(playMine,(seg.end_time-seg.start_time)*1000/playbackRate+350);
  };

  const handleSingleSentenceShadowClick = useCallback(() => {
    if (evaluating) return;
    if (pendingMic || recordMode === "single" || recordMode === "waiting_cue") {
      stopLiveRecording();
      return;
    }
    if (recordMode === "realtime") {
      stopLiveRecording();
      return;
    }
    const seg = subtitles[activeIdx];
    if (!seg) return;

    if (autoRecordAfterNative && playerRef.current) {
      pendingAutoRecordSegRef.current = seg;
      nativeClipEndRef.current = Math.max(seg.start_time + 0.3, seg.end_time);
      setRecordMode("waiting_cue");
      playerRef.current.currentTime = seg.start_time;
      playerRef.current.play().catch(() => {
        if (pendingAutoRecordSegRef.current !== seg) return;
        pendingAutoRecordSegRef.current = null;
        nativeClipEndRef.current = null;
        setRecordMode("idle");
        setError("原声播放失败，请重试或关闭自动开录。");
      });
      setIsPlaying(true);
    } else {
      playerRef.current?.pause();
      setIsPlaying(false);
      startLiveRecording("single", seg);
    }
  }, [
    activeIdx,
    autoRecordAfterNative,
    pendingMic,
    evaluating,
    recordMode,
    startLiveRecording,
    stopLiveRecording,
    subtitles,
  ]);

  const replayCurrentSentence = useCallback(() => {
    if (subtitles[activeIdx]) {
      jumpToSegment(activeIdx);
    }
  }, [activeIdx, jumpToSegment, subtitles]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (!activeMedia) return;

      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === "Space") {
        e.preventDefault();
        const el = playerRef.current;
        if (!el) return;
        if (el.paused) {
          el.play().catch(() => {});
          setIsPlaying(true);
        } else {
          el.pause();
          setIsPlaying(false);
        }
      } else if (e.key.toLowerCase() === "r") {
        e.preventDefault();
        replayCurrentSentence();
      } else if (e.key.toLowerCase() === "s") {
        e.preventDefault();
        handleSingleSentenceShadowClick();
      } else if (e.key.toLowerCase() === "l") {
        e.preventDefault();
        setLoopSentence((v) => !v);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeMedia, handleSingleSentenceShadowClick, replayCurrentSentence]);

  const applyTrackOrLevelSwitch = (nextTrack: TrackFilter, nextLevel: LevelFilter) => {
    setTrackFilter(nextTrack);
    setLevelFilter(nextLevel);
    const nextList = mediaList.filter((m) => {
      if (nextTrack !== "all" && (m.training_track || "context") !== nextTrack) return false;
      if (nextLevel === "VOA") return (m.source_tag || "").includes("VOA");
      if (nextLevel === "B2+") {
        const lv = (m.cefr_level || "").toUpperCase();
        return lv.includes("B2") || lv.includes("C1");
      }
      if (nextLevel !== "all") return (m.cefr_level || "").toUpperCase().startsWith(nextLevel);
      return true;
    });
    if (!nextList.some((m) => m.id === activeMedia?.id)) {
      selectMedia(nextList[0]?.id ?? 0);
    }
  };

  const handleGenerateUnitLesson = async () => {
    if (generatingLesson) return;
    setGeneratingLesson(true);
    setError(null);
    try {
      const res = await api.generateUnitLesson({
        wordbook_id: curriculum?.active_wordbook.id,
        unit_index: activeUnitInfo.unitIndex,
        style: lessonStyle,
      });
      await refreshMediaList(res.media.id);
      setTrackFilter("textbook");
      setLevelFilter("all");
    } catch (err) {
      setError(err instanceof Error ? err.message : "合成单元精听课失败");
    } finally {
      setGeneratingLesson(false);
    }
  };

  const handleFileUpload = async (file: File) => {
    setUploading(true);
    setError(null);
    try {
      const res = await api.uploadMedia(file);
      await refreshMediaList(res.media.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "上传与识别失败");
    } finally {
      setUploading(false);
    }
  };

  const handleYouTubeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ytUrl.trim()) return;
    setUploading(true);
    setError(null);
    try {
      const res = await api.importYouTube(ytUrl.trim());
      setYtUrl("");
      await refreshMediaList(res.media.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "YouTube 拉取失败");
    } finally {
      setUploading(false);
    }
  };

  const handleWordClick = async (rawToken: string, sentence: string) => {
    const cleaned = rawToken.replace(/^[^a-zA-Z]+|[^a-zA-Z'-]+$/g, "");
    if (!cleaned) return;
    playerRef.current?.pause();
    setIsPlaying(false);
    setExplaining(true);
    setAddedToVocab(false);
    setError(null);
    try {
      const version = generation.current;
      const res = await api.explainWord(cleaned, sentence);
      if (generation.current !== version) return;
      setWordCard(res);
      setAddedToVocab(res.in_vocab);
    } catch (err) {
      setError(err instanceof Error ? err.message : "生词解释失败");
    } finally {
      setExplaining(false);
    }
  };

  const handleAddToVocab = async () => {
    if (!wordCard) return;
    try {
      await api.addVocab({
        word: wordCard.word,
        meaning: wordCard.pos ? `${wordCard.pos} ${wordCard.meaning_zh}` : wordCard.meaning_zh,
        phonetic: wordCard.phonetic,
        example_sentence: wordCard.example_sentence,
        source: "listening",
      });
      setAddedToVocab(true);
      onStatsChange();

    } catch (err) {
      setError(err instanceof Error ? err.message : "加入生词本失败");
    }
  };

  const activeBookShort =
    curriculum?.active_wordbook.name.split("（")[0].trim() || "我的课程";
  const activeCefr = curriculum?.active_wordbook.cefr_level || "A1";
  const handleEnded = () => {
    if (recordMode === "realtime") stopLiveRecording();
    if (recordMode === "waiting_cue" && pendingAutoRecordSegRef.current) {
      nativeClipEndRef.current = 0;
      handleTimeUpdate();
    }
    if (activeMedia) try { personalStorage.removeItem("englishhub.play." + activeMedia.id); } catch {}
  };

  return (
    <div className="mx-auto min-w-0 max-w-7xl space-y-3" data-recording={recordMode==="single" || recordMode==="realtime"}>
      {error && (
        <div className="flex items-center justify-between rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-xs text-rose-700">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)}>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Top 4-Track Mastery + Stage Filter Bar */}
      <div className="rounded-2xl border border-slate-200 bg-white px-3.5 py-2.5 shadow-sm space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Primary 4 Training Tracks */}
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "all", label: `全部课程 (${trackCounts.all})` },
                { id: "context", label: `自行导入 (${trackCounts.context})` },
                { id: "textbook", label: `教材原声 (${trackCounts.textbook})` },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => applyTrackOrLevelSwitch(t.id, levelFilter)}
                className={`rounded-xl px-2.5 py-1 text-xs font-semibold transition-colors ${
                  trackFilter === t.id
                    ? "bg-slate-900 text-white shadow-sm"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* Textbook anchor + local unit lesson generator */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="hidden xl:inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-700">
              <BookOpenCheck className="h-3.5 w-3.5" />
              <span>
                {activeBookShort} · U{activeUnitInfo.unitIndex} · {activeCefr}
              </span>
            </span>
            <select
              value={lessonStyle}
              onChange={(e) => setLessonStyle(e.target.value as LessonStyle)}
              className="rounded-xl border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 focus:outline-none"
            >
              <option value="dialogue">情景对话</option>
              <option value="podcast">主播播客</option>
              <option value="story">连贯短文</option>
            </select>
            <button
              type="button"
              disabled={generatingLesson}
              onClick={handleGenerateUnitLesson}
              className="inline-flex items-center gap-1 rounded-xl bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-60"
            >
              {generatingLesson ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Sparkles className="h-3 w-3" />
              )}
              <span>{generatingLesson ? "合成中..." : "联网合成单元课"}</span>
            </button>
          </div>
        </div>

        {/* Secondary Level / Source Pills */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-medium text-slate-400">难度与来源：</span>
          {(
            [
              { id: "all", label: "全部难度" },
              { id: "A1", label: "A1 入门" },
              { id: "A2", label: "A2 初阶" },
              { id: "B1", label: "B1 中阶" },
              { id: "B2+", label: "B2-C1 进阶" },
            ] as const
          ).map((lv) => (
            <button
              key={lv.id}
              type="button"
              onClick={() => applyTrackOrLevelSwitch(trackFilter, lv.id)}
              className={`rounded-lg px-2 py-0.5 text-[11px] font-medium transition-colors ${
                levelFilter === lv.id
                  ? "bg-indigo-600 text-white"
                  : "bg-slate-50 text-slate-600 ring-1 ring-slate-200/80 hover:bg-slate-100"
              }`}
            >
              {lv.label}
            </button>
          ))}
        </div>
      </div>

      <div
        className={`grid gap-4 ${
          compactMobile ? "grid-cols-1" : "grid-cols-1 lg:grid-cols-12"
        }`}
      >
        {/* Left Column: Course Player + Live Shadowing & Pronunciation Studio */}
        <div className={`min-w-0 space-y-3 ${compactMobile ? "" : "lg:col-span-5"}`}>
          {/* Lesson Selector & Audio Player */}
          <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <select
                value={activeMedia?.id ?? ""}
                onChange={(e) => {
                  const id = Number(e.target.value);
                  if (id) selectMedia(id);
                }}
                className="min-w-0 flex-1 truncate rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 focus:outline-none"
              >
                {filteredMedia.length === 0 ? (
                  <option value="">当前筛选暂无素材，请切换轨道或难度</option>
                ) : (
                  filteredMedia.map((m) => (
                    <option key={m.id} value={m.id}>
                      [{m.cefr_level || "A2"}] {m.title} ({m.subtitle_count} 句)
                    </option>
                  ))
                )}
              </select>

              {activeMedia && activeMedia.source_tag!=="教材原声" && (
                <button
                  type="button"
                  disabled={evaluating || pendingMic || recordMode !== "idle"}
                  onClick={async () => {
                    try {
                      await api.deleteMedia(activeMedia.id);
                      await selectMedia(0);
                      await refreshMediaList(0);
                    } catch (err) {setError(err instanceof Error ? err.message : "归档失败");}
                  }}
                  title="归档当前素材，可在已归档课程中恢复"
                  className="rounded-lg p-1.5 text-indigo-800 hover:bg-indigo-50 disabled:opacity-50"
                >
                  <Archive className="h-4 w-4" />
                </button>
              )}
            </div>

            {archive.length > 0 && <details className="text-xs text-slate-700">
              <summary className="cursor-pointer py-2">已归档课程（{archive.length}）</summary>
              {archive.map(row=><button key={row.id} className="block w-full break-words py-2 text-left text-indigo-700"
                onClick={async()=>{try {
                  await api.restoreMedia(row.id);
                  await refreshMediaList(row.id);
                } catch(err){setError(err instanceof Error ? err.message : "恢复失败");}}}>
                恢复 · {row.title}
              </button>)}
            </details>}
            {activeMedia && (
              <div className="space-y-1.5 rounded-xl border border-slate-100 bg-slate-50/80 px-3 py-2">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {activeMedia.cefr_level && (
                      <span className="rounded-md bg-slate-900 px-1.5 py-0.5 text-[10px] font-bold text-white">
                        {activeMedia.cefr_level}
                      </span>
                    )}
                    {activeMedia.source_tag && (
                      <span
                        className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${sourceBadgeClass(
                          activeMedia.source_tag
                        )}`}
                      >
                        {activeMedia.source_tag}
                      </span>
                    )}
                    {activeMedia.wpm ? (
                      <span className="text-[10px] text-slate-500">
                        约 {activeMedia.wpm} 词/分
                      </span>
                    ) : null}
                  </div>
                  {activeMedia.source_url && (
                    <a
                      href={activeMedia.source_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-700 hover:underline"
                    >
                      <span>{activeMedia.source_tag?.includes("VOA") ? "VOA 原文" : "查看来源"}</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
                {activeMedia.description && (
                  <p className="text-[11px] leading-relaxed text-slate-600">
                    {activeMedia.description}
                  </p>
                )}
              </div>
            )}

            {activeMedia ? (
              <>
                {activeMedia.media_type === "video" ? (
                  <video
                    ref={(el) => {
                      playerRef.current = el;
                    }}
                    src={activeMedia.playback_url}
                    controls
                    onTimeUpdate={handleTimeUpdate}
                    onEnded={handleEnded}
                    onPlay={() => setIsPlaying(true)}
                    onPause={() => setIsPlaying(false)}
                    className="aspect-video w-full rounded-xl bg-slate-900"
                  />
                ) : (
                  <div className="rounded-xl bg-slate-900 p-3 text-white">
                    <div className="mb-1.5 flex items-center justify-between text-xs text-slate-300">
                      <span className="truncate font-medium">{activeMedia.title}</span>
                      <span className="ml-2 shrink-0 tabular-nums">
                        {formatSec(currentTime)} / {formatSec(activeMedia.duration_sec)}
                      </span>
                    </div>
                    <audio
                      ref={(el) => {
                        playerRef.current = el;
                      }}
                      src={lessonAudio}
                      controls
                      onTimeUpdate={handleTimeUpdate}
                      onEnded={handleEnded}
                      onPlay={() => setIsPlaying(true)}
                      onPause={() => setIsPlaying(false)}
                      className="w-full h-9"
                    />
                  </div>
                )}

                {resumeAt>0 && <button type="button" className="text-sm text-emerald-800 underline"
                  onClick={()=>{
                    const el=playerRef.current;
                    if (!el) return;
                    el.currentTime=resumeAt;
                    el.playbackRate=playbackRate;
                    el.play().catch(()=>setError("无法继续播放，请手动点播放。"));
                    setResumeAt(0);
                  }}>从 {formatSec(resumeAt)} 继续学习</button>}
                {/* Playback Shortcuts */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const el = playerRef.current;
                      if (!el) return;
                      if (el.paused) {
                        el.play().catch(() => {});
                        setIsPlaying(true);
                      } else {
                        el.pause();
                        setIsPlaying(false);
                      }
                    }}
                    className="flex items-center gap-1 rounded-xl bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                  >
                    {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                    <span>Space</span>
                  </button>

                  <button
                    type="button"
                    onClick={replayCurrentSentence}
                    className="flex items-center gap-1 rounded-xl border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>重播句 (R)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setLoopSentence((v) => !v)}
                    className={`flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium ${
                      loopSentence
                        ? "border-emerald-300 bg-emerald-50 text-emerald-700"
                        : "border-slate-200 text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <Repeat className="h-3.5 w-3.5" />
                    <span>单句循环</span>
                  </button>

                  <select
                    value={playbackRate}
                    onChange={(e) => {
                      const rate = Number(e.target.value);
                      setPlaybackRate(rate);
                      if (playerRef.current) playerRef.current.playbackRate = rate;
                    }}
                    className="rounded-xl border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-700"
                  >
                    <option value={0.75}>0.75x</option>
                    <option value={0.9}>0.9x</option>
                    <option value={1}>1.0x</option>
                    <option value={1.15}>1.15x</option>
                    <option value={1.25}>1.25x</option>
                  </select>

                  {onPracticeInSpeaking && (
                    <button
                      type="button"
                      onClick={() => onPracticeInSpeaking(activeMedia.id)}
                      className="ml-auto inline-flex items-center gap-1 rounded-xl bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-300/70 hover:bg-amber-500/20"
                    >
                      <span>AI外教复述</span>
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  )}
                </div>

                {/* Live Shadowing & Pronunciation Comparison Studio */}
                <div className="rounded-2xl border border-indigo-200/80 bg-indigo-50/40 p-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                      <Activity className="h-4 w-4 text-indigo-600" />
                      <span>AI 发音评测与实时跟录台</span>
                    </div>
                    <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-600">
                      <input
                        type="checkbox"
                        checked={autoRecordAfterNative}
                        onChange={(e) => setAutoRecordAfterNative(e.target.checked)}
                        className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      />
                      <span>听完本句自动开录</span>
                    </label>
                  </div>

                  {pendingMic && <button type="button" className="text-sm text-rose-700" onClick={stopLiveRecording}>正在等待麦克风授权，点击取消</button>}
                  <p className="text-xs text-slate-600">评分参考识别结果与节奏，不能替代音素诊断。单句最长 90 秒，连续跟录最长 15 分钟。</p>
                  {/* Two Primary Recording Controls */}
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <button
                      type="button"
                      disabled={pendingMic || evaluating || subtitles.length === 0 || recordMode === "realtime"}
                      onClick={handleSingleSentenceShadowClick}
                      className={`flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold text-white transition-all disabled:opacity-50 ${
                        recordMode === "single" || recordMode === "waiting_cue"
                          ? "animate-pulse bg-rose-600 hover:bg-rose-700"
                          : "bg-slate-900 hover:bg-slate-800"
                      }`}
                    >
                      {recordMode === "waiting_cue" ? (
                        <>
                          <Square className="h-3.5 w-3.5" />
                          <span>原声播放中 · 点击取消</span>
                        </>
                      ) : recordMode === "single" ? (
                        <>
                          <Square className="h-3.5 w-3.5" />
                          <span>停止并评分 (S)</span>
                        </>
                      ) : (
                        <>
                          <Mic className="h-3.5 w-3.5" />
                          <span>跟读当前句评测 (S)</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={pendingMic || evaluating || subtitles.length === 0 || (recordMode !== "idle" && recordMode !== "realtime")}
                      onClick={() => {
                        if (recordMode === "realtime") {
                          stopLiveRecording();
                        } else {
                          startLiveRecording("realtime");
                        }
                      }}
                      className={`flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold text-white transition-all disabled:opacity-50 ${
                        recordMode === "realtime"
                          ? "animate-pulse bg-rose-600 hover:bg-rose-700"
                          : "bg-indigo-600 hover:bg-indigo-700"
                      }`}
                    >
                      {recordMode === "realtime" ? (
                        <>
                          <Square className="h-3.5 w-3.5" />
                          <span>结束实时跟录并逐句评分</span>
                        </>
                      ) : (
                        <>
                          <Radio className="h-3.5 w-3.5" />
                          <span>开启实时同步跟录</span>
                        </>
                      )}
                    </button>
                  </div>

                  {/* Live Mic Waveform + Live Transcript */}
                  {(recordMode === "single" || recordMode === "realtime") && (
                    <div className="space-y-1.5 rounded-xl bg-slate-900 p-2.5">
                      <div className="flex items-center justify-between text-[11px] text-emerald-300">
                        <span className="flex items-center gap-1.5 font-medium">
                          <span className="h-2 w-2 rounded-full bg-rose-500 animate-ping" />
                          {recordMode === "realtime"
                            ? "实时同步跟录中（戴耳机效果更佳）..."
                            : "正在录制当前句跟读..."}
                        </span>
                        <span className="text-slate-400">#{activeIdx + 1}</span>
                      </div>
                      <canvas
                        ref={waveCanvasRef}
                        width={360}
                        height={40}
                        className="h-10 w-full rounded-lg"
                      />
                      {liveTranscript && (
                        <p className="rounded bg-slate-800/80 px-2 py-1 font-mono text-[11px] text-slate-200">
                          实时识别：{liveTranscript}
                        </p>
                      )}
                    </div>
                  )}

                  {evaluating && (
                    <div className="flex items-center justify-center gap-2 rounded-xl bg-white py-3 text-xs font-medium text-indigo-700 ring-1 ring-indigo-200">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>正在比对逐词音准、置信度与语速节奏...</span>
                    </div>
                  )}

                  {/* Multi-Sentence Real-Time Shadowing Summary Banner */}
                  {sessionSummary && !evaluating && (
                    <div className="rounded-xl border border-indigo-200 bg-white p-2.5 text-xs space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900">
                          实时跟录总评（已评测 {sessionSummary.evaluated_count} 句）
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-xs font-bold ${scoreToneClass(
                            sessionSummary.overall_score
                          )}`}
                        >
                          均分 {sessionSummary.overall_score} 分
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {sessionSummary.sentences.map((s) => (
                          <button
                            key={s.seq_index}
                            type="button"
                            onClick={() => {
                              setActiveEval(s);
                              const subIdx = subtitles.findIndex(
                                (sub) => sub.seq_index === s.seq_index
                              );
                              if (subIdx !== -1) setActiveIdx(subIdx);
                            }}
                            className={`rounded-lg px-2 py-0.5 text-[11px] font-semibold transition-all ${scoreToneClass(
                              s.overall_score
                            )} ${
                              activeEval?.seq_index === s.seq_index
                                ? "ring-2 ring-slate-900"
                                : ""
                            }`}
                          >
                            第 {s.seq_index + 1} 句 · {s.overall_score}分
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Detailed Word-by-Word Pronunciation Comparison Card */}
                  {activeEval && !evaluating && (
                    <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2.5 shadow-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span
                            className={`rounded-xl px-2.5 py-1 text-sm font-bold ${scoreToneClass(
                              activeEval.overall_score
                            )}`}
                          >
                            {activeEval.overall_score} 分
                          </span>
                          <div className="text-[11px] text-slate-500">
                            <span className="font-medium text-slate-700">
                              第 {activeEval.seq_index + 1} 句发音对比
                            </span>
                            <div className="tabular-nums">
                              准确 {activeEval.accuracy_score}% · 清晰{" "}
                              {activeEval.clarity_score}% · 流畅 {activeEval.fluency_score}%
                            </div>
                          </div>
                        </div>

                        {activeEval.user_wpm > 0 && (
                          <span className="rounded-lg bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600 tabular-nums">
                            语速 {activeEval.user_wpm} vs 原声 {activeEval.ref_wpm} 词/分
                          </span>
                        )}
                      </div>

                      {/* Word-by-Word Standardness Diff */}
                      <div className="flex flex-wrap gap-1.5 rounded-xl bg-slate-50 p-2.5">
                        {activeEval.words.map((w, wIdx) => {
                          const cls =
                            w.status === "good"
                              ? "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200"
                              : w.status === "weak"
                                ? "bg-amber-50 text-amber-800 ring-1 ring-amber-300"
                                : w.status === "wrong"
                                  ? "bg-rose-50 text-rose-800 ring-1 ring-rose-300"
                                  : "border border-dashed border-slate-300 bg-white text-slate-400";
                          return (
                            <button
                              key={`${w.target}-${wIdx}`}
                              type="button"
                              title={`${w.ipa ? w.ipa + " · " : ""}${w.tip_zh || "发音标准，点击听原音"}`}
                              onClick={() =>
                                new Audio(api.getTtsUrl(w.target)).play().catch(() => {})
                              }
                              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium hover:brightness-95 ${cls}`}
                            >
                              <span
                                className={
                                  w.status === "wrong" ? "line-through decoration-rose-400" : ""
                                }
                              >
                                {w.target}
                              </span>
                              {w.status === "wrong" && w.spoken && (
                                <span className="text-[10px] font-semibold text-rose-600">
                                  →{w.spoken}
                                </span>
                              )}
                              {w.status === "weak" &&
                                w.spoken &&
                                w.spoken.toLowerCase() !== w.target.toLowerCase() && (
                                  <span className="text-[10px] text-amber-700">
                                    ≈{w.spoken}
                                  </span>
                                )}
                              {w.status === "weak" &&
                                (!w.spoken ||
                                  w.spoken.toLowerCase() === w.target.toLowerCase()) && (
                                  <span className="text-[10px] opacity-75">
                                    {Math.round(w.confidence * 100)}%
                                  </span>
                                )}
                              {w.status === "missed" && (
                                <span className="text-[10px] text-slate-400">漏</span>
                              )}
                            </button>
                          );
                        })}
                      </div>

                      {activeEval.spoken_text && (
                        <p className="text-[11px] text-slate-500">
                          <span className="font-medium text-slate-700">识别为你读作：</span>
                          “{activeEval.spoken_text}”
                        </p>
                      )}

                      {/* Native vs User Playback Comparison Buttons */}
                      <div className="flex flex-wrap items-center gap-1.5">
                        {evalSeg && (
                          <button
                            type="button"
                            onClick={() => playNativeSegment(evalSeg)}
                            className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-200"
                          >
                            <Volume2 className="h-3 w-3 text-indigo-600" />
                            <span>听原声本句</span>
                          </button>
                        )}
                        {shadowAudioUrl && (
                          <button
                            type="button"
                            onClick={playMine}
                            className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-200"
                          >
                            <Play className="h-3 w-3 text-emerald-600" />
                            <span>听我的跟读</span>
                          </button>
                        )}
                        {evalSeg && shadowAudioUrl && (
                          <button
                            type="button"
                            onClick={() => compareNativeThenUser(evalSeg)}
                            className="inline-flex items-center gap-1 rounded-lg bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100"
                          >
                            <Repeat className="h-3 w-3" />
                            <span>原声→我 连续对比</span>
                          </button>
                        )}
                      </div>

                      {activeEval.tips_zh.length > 0 && (
                        <ul className="space-y-1 rounded-lg bg-amber-50/70 px-2.5 py-2 text-[11px] text-amber-900">
                          {activeEval.tips_zh.map((tip, tIdx) => (
                            <li key={tIdx}>• {tip}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="flex h-40 items-center justify-center rounded-xl bg-slate-50 text-xs text-slate-400">
                选择教材课程或导入音视频后即可开始精听与发音跟读评测
              </div>
            )}
          </div>

          {/* Collapsible Local Upload / YouTube Box */}
          <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
            <button
              type="button"
              onClick={() => setShowImportDrawer((v) => !v)}
              className="flex w-full items-center justify-between rounded-2xl px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <span className="flex items-center gap-1.5">
                <Upload className="h-3.5 w-3.5 text-emerald-600" />
                <span>导入自定义本地音视频 / YouTube（Whisper 出字幕）</span>
              </span>
              {showImportDrawer ? (
                <ChevronUp className="h-4 w-4 text-slate-400" />
              ) : (
                <ChevronDown className="h-4 w-4 text-slate-400" />
              )}
            </button>

            {showImportDrawer && (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragActive(false);
                  const f = e.dataTransfer.files?.[0];
                  if (f) handleFileUpload(f);
                }}
                className={`border-t border-slate-100 p-3.5 transition-colors ${
                  dragActive ? "bg-emerald-50" : ""
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] text-slate-500">
                    支持拖入 .mp4 / .mp3 / .wav / .m4a，自动绑定当前 {activeCefr} 阶段
                  </p>
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                    className="flex shrink-0 items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    {uploading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Upload className="h-3.5 w-3.5" />
                    )}
                    <span>{uploading ? "识别中..." : "选择文件"}</span>
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".mp4,.mp3,.wav,.m4a,.webm,.ogg"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleFileUpload(f);
                      e.target.value = "";
                    }}
                    className="hidden"
                  />
                </div>

                <form onSubmit={handleYouTubeSubmit} className="mt-2.5 flex gap-2">
                  <div className="relative flex-1">
                    <Link2 className="absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                    <input
                      type="url"
                      placeholder="https://www.youtube.com/watch?v=..."
                      value={ytUrl}
                      onChange={(e) => setYtUrl(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs focus:border-emerald-500 focus:bg-white focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={uploading || !ytUrl.trim()}
                    className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    拉取
                  </button>
                </form>
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Synced Bilingual Subtitles + Score Badges + Grammar/Phonetics Notes */}
        <div
          className={`relative flex flex-col rounded-2xl border border-slate-200 bg-white shadow-sm ${
            compactMobile
              ? "h-[480px]"
              : "h-[480px] lg:col-span-7 lg:h-[640px]"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                同步字幕 · 发音达标徽章
              </h3>
              <p className="text-[11px] text-slate-400">
                点击句子跳转；虚线下划线为核心词（点词查音标词根）；按 S 跟读当前句
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <div className="inline-flex rounded-xl bg-slate-100 p-0.5 text-[11px] font-medium">
                {(
                  [
                    { id: "bilingual", label: "双语" },
                    { id: "english", label: "纯英" },
                    { id: "blind", label: "盲听" },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setSubtitleMode(m.id)}
                    className={`rounded-lg px-2.5 py-1 transition-colors ${
                      subtitleMode === m.id
                        ? "bg-white text-slate-900 shadow-sm"
                        : "text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {activeMedia &&
                activeMedia.grammar_notes &&
                activeMedia.grammar_notes.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowGrammarNotes((v) => !v)}
                    className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1 text-[11px] font-medium ${
                      showGrammarNotes
                        ? "border-indigo-300 bg-indigo-50 text-indigo-700"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <span>发音/语法精讲 ({activeMedia.grammar_notes.length})</span>
                    {showGrammarNotes ? (
                      <ChevronUp className="h-3 w-3" />
                    ) : (
                      <ChevronDown className="h-3 w-3" />
                    )}
                  </button>
                )}

              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600">
                {subtitles.length} 句
              </span>
            </div>
          </div>

          {showGrammarNotes &&
            activeMedia?.grammar_notes &&
            activeMedia.grammar_notes.length > 0 && (
              <div className="max-h-52 overflow-y-auto border-b border-amber-200/80 bg-amber-50/60 px-4 py-3 space-y-2">
                {activeMedia.grammar_notes.map((note, nIdx) => (
                  <div
                    key={nIdx}
                    className="rounded-xl border border-amber-200/70 bg-white px-3 py-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-amber-900">{note.title}</span>
                      {note.pattern && (
                        <span className="rounded bg-amber-100/70 px-1.5 py-0.5 font-mono text-[11px] text-amber-800">
                          {note.pattern}
                        </span>
                      )}
                    </div>
                    {note.explanation_zh && (
                      <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                        {note.explanation_zh}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}

          {(explaining || wordCard) && (
            <div className="border-b border-indigo-100 bg-indigo-50/70 px-4 py-3">
              {explaining ? (
                <div className="flex items-center gap-2 text-xs text-indigo-700">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>正在结合当前句语境解析生词...</span>
                </div>
              ) : (
                wordCard && (
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-base font-bold text-slate-900">
                          {wordCard.word}
                        </span>
                        {wordCard.phonetic && (
                          <span className="font-mono text-xs text-slate-500">
                            {wordCard.phonetic}
                          </span>
                        )}
                        {wordCard.pos && (
                          <span className="rounded bg-indigo-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-indigo-700">
                            {wordCard.pos}
                          </span>
                        )}
                        <span className="rounded-md bg-white px-2 py-0.5 text-xs font-semibold text-indigo-700">
                          {wordCard.meaning_zh}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            new Audio(api.getTtsUrl(wordCard.word)).play().catch(() => {})
                          }
                          className="rounded-full p-1 text-indigo-600 hover:bg-white"
                          title="朗读单词"
                        >
                          <Volume2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      {wordCard.root_hint && (
                        <p className="inline-block rounded-lg bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 ring-1 ring-amber-200/70">
                          词根助记：{wordCard.root_hint}
                        </p>
                      )}
                      {wordCard.context_explanation && (
                        <p className="text-xs text-slate-700">
                          {wordCard.context_explanation}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={addedToVocab}
                        onClick={handleAddToVocab}
                        className={`flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-medium transition-colors ${
                          addedToVocab
                            ? "bg-emerald-100 text-emerald-700"
                            : "bg-indigo-600 text-white hover:bg-indigo-700"
                        }`}
                      >
                        {addedToVocab ? (
                          <>
                            <Check className="h-3.5 w-3.5" />
                            <span>已在生词本</span>
                          </>
                        ) : (
                          <>
                            <BookmarkPlus className="h-3.5 w-3.5" />
                            <span>加入生词本</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => setWordCard(null)}
                        className="rounded-lg p-1 text-slate-400 hover:bg-white hover:text-slate-600"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                )
              )}
            </div>
          )}

          {/* Subtitle List */}
          <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
            {subtitles.length === 0 ? (
              <div className="flex h-full items-center justify-center text-xs text-slate-400">
                暂无字幕内容
              </div>
            ) : (
              subtitles.map((seg, idx) => {
                const isActive = idx === activeIdx;
                const tokens = seg.text.split(/(\s+)/);
                const isBlind = subtitleMode === "blind";
                const showZh = subtitleMode === "bilingual" && Boolean(seg.zh_text);
                const liveEval = sentenceEvals[seg.seq_index];
                const hist = historyScores[seg.seq_index];
                const displayScore =
                  liveEval?.overall_score ?? hist?.best_score ?? null;

                return (
                  <div
                    key={`${seg.seq_index}-${seg.start_time}`}
                    ref={(el) => {
                      subtitleRefs.current[idx] = el;
                    }}
                    onClick={() => jumpToSegment(idx)}
                    className={`group cursor-pointer rounded-xl border px-3.5 py-2 transition-all ${
                      isActive
                        ? "border-emerald-300 bg-emerald-50/70 shadow-sm"
                        : "border-transparent hover:border-slate-200 hover:bg-slate-50"
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      <span className="mt-0.5 shrink-0 font-mono text-[11px] tabular-nums text-slate-400">
                        {formatSec(seg.start_time)}
                      </span>
                      <div className="flex-1 space-y-0.5">
                        <p
                          className={`text-sm leading-relaxed text-slate-800 transition-all ${
                            isBlind
                              ? "select-none blur-sm group-hover:blur-none"
                              : ""
                          }`}
                        >
                          {tokens.map((tok, tIdx) => {
                            if (/^\s+$/.test(tok)) return tok;
                            const cleanTok = tok
                              .replace(/^[^a-zA-Z]+|[^a-zA-Z'-]+$/g, "")
                              .toLowerCase();
                            const isTargetWord =
                              Boolean(cleanTok) && highlightedWordsSet.has(cleanTok);
                            return (
                              <span
                                key={tIdx}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleWordClick(tok, seg.text);
                                }}
                                className={`rounded px-0.5 hover:bg-indigo-100 hover:text-indigo-800 ${
                                  isTargetWord
                                    ? "font-medium text-indigo-800 underline decoration-indigo-400 decoration-dotted underline-offset-4"
                                    : ""
                                }`}
                              >
                                {tok}
                              </span>
                            );
                          })}
                        </p>
                        {showZh && (
                          <p className="text-xs leading-relaxed text-slate-500">
                            {seg.zh_text}
                          </p>
                        )}
                      </div>

                      {displayScore !== null && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setActiveIdx(idx);
                            if (liveEval) setActiveEval(liveEval);
                            else if (activeMedia) {
                              const version = generation.current;
                              api.bestAttempt(activeMedia.id, seg.seq_index).then(score=>{
                                if (version === generation.current) setActiveEval(score);
                              }).catch(()=>setError("无法读取历史评分，请重试。"));
                            }
                          }}
                          title="查看发音评测"
                          className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${scoreToneClass(
                            displayScore
                          )}`}
                        >
                          {displayScore}分
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
