"use client";

import useRecorder from "@/hooks/useRecorder";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  BookOpenCheck,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Keyboard,
  Lightbulb,
  Loader2,
  Mic,
  Plus,
  Send,
  Sparkles,
  Square,
  Volume2,
} from "lucide-react";
import {
  api,
  type ChatMessage,
  type ChatSession,
  type SpeakingScenario,
  type SpeakingScenariosResponse,
} from "@/lib/api";

interface SpeakingTabProps {
  onStatsChange: () => void;
  compactMobile?: boolean;
  pendingMediaId?: number | null;
  onPendingMediaHandled?: () => void;
}

export default function SpeakingTab({
  onStatsChange,
  compactMobile = false,
  pendingMediaId = null,
  onPendingMediaHandled,
}: SpeakingTabProps) {
  const [scenariosInfo, setScenariosInfo] = useState<SpeakingScenariosResponse | null>(null);
  const [session, setSession] = useState<ChatSession | null>(null);
  const [voiceSpeed, setVoiceSpeed] = useState<number>(1.0);
  const [hintEn, setHintEn] = useState<string>("");
  const [showHint, setShowHint] = useState<boolean>(false);

  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [expandedFeedbackIds, setExpandedFeedbackIds] = useState<Record<number, boolean>>({});
  const [pending, setPending] = useState<{heard?: string; reply?: string}>({});
  const showProgress = useCallback((event: {heard?: string; reply?: string}) => {
    setPending(prev => ({...prev, ...event}));
  }, []);
  const [showTextInput, setShowTextInput] = useState(false);
  const [textDraft, setTextDraft] = useState("");
  const [error, setError] = useState<string | null>(null);

  const { begin, finish, cancel } = useRecorder();
  const mountedRef = useRef(false);
  const initMedia = useRef(pendingMediaId);
  const [requesting, setRequesting] = useState(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const playAudio = useCallback((url: string) => {
    if (!url) return;
    try {
      const last = audioRef.current;
      const reuse = last && !last.error && last.src === new URL(url, location.href).href;
      last?.pause();
      const audio = reuse ? last : new Audio(url);
      if (reuse && audio.readyState > 0) audio.currentTime = 0;
      audioRef.current = audio;
      audio.play().catch(err => {
        if (audioRef.current === audio && err.name !== "AbortError" && err.name !== "NotAllowedError")
          setError("外教语音暂时无法播放，可点重播再试。");
      });
    } catch {
      // ignore autoplay block
    }
  }, []);

  const startSessionWithOptions = useCallback(
    async (opts?: {
      scenario?: SpeakingScenario;
      sourceMediaId?: number;
      speed?: number;
    }) => {
      setLoading(true);
      setError(null);
      try {
        const chosenSpeed = opts?.speed ?? voiceSpeed;
        const s = await api.startChatSession({
          scenario_id: opts?.scenario?.id,
          topic: opts?.scenario?.title,
          scenario_title: opts?.scenario?.title,
          scenario_prompt: opts?.scenario?.scenario_prompt,
          source_media_id: opts?.sourceMediaId ?? opts?.scenario?.source_media_id ?? undefined,
          tts_speed: opts?.sourceMediaId ? undefined : chosenSpeed,
        });
        if (!mountedRef.current) return;
        setSession(s);
        setVoiceSpeed(s.recommended_tts_speed || chosenSpeed);
        setHintEn(s.hint_en || "");
        setShowHint(false);
        setExpandedFeedbackIds({});
        const firstAssistant = s.messages.find((m) => m.role === "assistant");
        if (firstAssistant?.audio_url) {
          playAudio(firstAssistant.audio_url);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "创建外教对话失败");
      } finally {
        setLoading(false);
      }
    },
    [playAudio, voiceSpeed]
  );

  useEffect(() => {
    mountedRef.current = true;
    let live = true;
    const init = async () => {
      const [sc, recent] = await Promise.all([
        api.getSpeakingScenarios().catch(() => null),
        initMedia.current ? Promise.resolve([]) : api.listChatSessions().catch(() => []),
      ]);
      if (!live) return;
      const speed = sc?.recommended_tts_speed || 0.95;
      setScenariosInfo(sc);
      setVoiceSpeed(speed);
      // The page mounts a fresh tab for every navigation. Consume the intent once.
      if (initMedia.current) {
        const id = initMedia.current;
        initMedia.current = null;
        onPendingMediaHandled?.();
        await startSessionWithOptions({sourceMediaId:id,speed});
        return;
      }
      if (!live) return;
      const last = recent.find(s => sc && s.wordbook_id === sc.wordbook_id &&
        s.unit_index === sc.current_unit_index && s.messages.length > 0 && !s.source_media_id &&
        (s.scenario_title !== sc.scenarios[0]?.title ||
          s.target_words.join("|") === sc.scenarios[0].target_words.join("|")));
      if (last) {
        setSession(last);
        setHintEn(last.hint_en || "");
        setVoiceSpeed(last.recommended_tts_speed || speed);
        setLoading(false);
      } else await startSessionWithOptions({speed});
    };
    void init();
    return () => {
      live = false;
      mountedRef.current = false;
      if (timerRef.current) clearInterval(timerRef.current);
      audioRef.current?.pause();
    };
    // Inputs are read only on navigation, not when the user changes voice speed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [session?.messages.length, pending.heard, pending.reply]);

  const appendTurnResult = useCallback(
    (
      userMsg: ChatMessage,
      assistantMsg: ChatMessage,
      usedWords: string[],
      nextHint?: string
    ) => {
      if (!mountedRef.current) return;
      setSession((prev) =>
        prev && prev.id === userMsg.session_id
          ? {
              ...prev,
              used_target_words: usedWords,
              messages: [...prev.messages, userMsg, assistantMsg],
            }
          : prev
      );
      setHintEn(nextHint || "");
      setShowHint(false);
      if (assistantMsg.audio_url) {
        playAudio(assistantMsg.audio_url);
      }
      onStatsChange();
    },
    [onStatsChange, playAudio]
  );

  const resetMic = useCallback(() => {
    setRecording(false);
    setRequesting(false);
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
  }, []);
  const discard = useCallback(() => { cancel(); resetMic(); }, [cancel, resetMic]);
  const startRecording = useCallback(() => {
    if (!session || loading || sending || recording || requesting) return;
    setRequesting(true);
    setError(null);
    audioRef.current?.pause();
    void begin({
      seconds: 120,
      ready: () => {
        setRequesting(false);
        setRecording(true);
        setRecordSeconds(0);
        timerRef.current = setInterval(() => setRecordSeconds(s=>s+1), 1000);
      },
      failed: () => { resetMic(); setError("麦克风不可用，请检查授权或改用文字输入。"); },
      done: async blob => {
        resetMic();
        if (blob.size < 500) { setError("录音时间太短，请再试一次。"); return; }
        setPending({});
        setSending(true);
        try {
          const res = await api.sendVoiceTurn(session.id, blob, voiceSpeed, showProgress);
          appendTurnResult(res.user_message, res.assistant_message, res.used_target_words, res.hint_en);
        } catch (err) {
          setError(err instanceof Error ? err.message : "语音发送失败");
        } finally { setSending(false); }
      }
    });
  }, [session, sending, loading, recording, requesting, begin, resetMic, voiceSpeed, appendTurnResult, showProgress]);

  // Spacebar shortcut to toggle voice recording
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.code === "Space" && !e.repeat && tag !== "BUTTON") {
        e.preventDefault();
        if (recording) finish();
        else startRecording();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [recording, startRecording, finish]);

  const handleSendText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session || !textDraft.trim() || sending) return;
    const msg = textDraft.trim();
    setTextDraft("");
    setPending({heard: msg});
    setSending(true);
    setError(null);
    try {
      const res = await api.sendTextTurn(session.id, msg, voiceSpeed, showProgress);
      appendTurnResult(
        res.user_message,
        res.assistant_message,
        res.used_target_words,
        res.hint_en
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "发送失败");
      setTextDraft(msg);
    } finally {
      setSending(false);
    }
  };

  const activeBookShort =
    session?.wordbook_name?.split("（")[0].trim() ||
    scenariosInfo?.wordbook_name.split("（")[0].trim() ||
    "学习教材";
  const activeCefr = session?.cefr_level || scenariosInfo?.cefr_level || "A1";
  const activeUnit = session?.unit_index || scenariosInfo?.current_unit_index || 1;

  return (
    <div
      className={`mx-auto flex max-w-5xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm ${
        compactMobile
          ? "h-[620px]"
          : "h-[calc(100dvh-13rem)] md:h-[calc(100vh-10rem)]"
      }`}
    >
      {/* Top Curriculum Context, Scenarios & Target Vocabulary Bar */}
      <div className="border-b border-slate-200 bg-slate-50/80 px-4 py-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1 rounded-lg bg-amber-50 px-2 py-0.5 font-semibold text-amber-800 ring-1 ring-amber-200/80">
              <BookOpenCheck className="h-3.5 w-3.5" />
              <span>
                {activeBookShort} · Unit {activeUnit} · {activeCefr}
              </span>
            </span>
            <span className="flex items-center gap-1 font-semibold text-slate-800">
              <Sparkles className="h-3.5 w-3.5 text-amber-500" />
              <span className="truncate max-w-[260px] sm:max-w-md">
                {session?.scenario_title || session?.topic || "Daily English Chat"}
              </span>
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <select
              value={voiceSpeed}
              onChange={(e) => setVoiceSpeed(Number(e.target.value))}
              title="外教语速"
              className="rounded-xl border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 focus:outline-none"
            >
              <option value={0.88}>语速 0.88x (A1慢速)</option>
              <option value={0.95}>语速 0.95x (A2清晰)</option>
              <option value={1.0}>语速 1.0x (标准)</option>
              <option value={1.05}>语速 1.05x (B2流利)</option>
            </select>

            <button
              type="button"
              onClick={() => startSessionWithOptions()}
              disabled={loading || sending || recording || requesting}
              className="flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>新对话</span>
            </button>
          </div>
        </div>

        {/* 4 Stage-Matched Scenario Chips */}
        {scenariosInfo && scenariosInfo.scenarios.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {scenariosInfo.scenarios.map((sc) => {
              const isCurrent = session?.scenario_title === sc.title;
              return (
                <button
                  key={sc.id}
                  type="button"
                  disabled={loading || sending || recording || requesting}
                  onClick={() => startSessionWithOptions({ scenario: sc })}
                  title={sc.subtitle}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    isCurrent
                      ? "border-amber-400 bg-amber-50 text-amber-900"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  <span className="rounded bg-slate-900/10 px-1 py-0.5 text-[10px] font-semibold">
                    {sc.badge}
                  </span>
                  <span className="max-w-[160px] truncate">{sc.title}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Today's / Unit's Target Words Pills */}
        {session && session.target_words.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-0.5 text-[11px] font-medium text-slate-500">
              本轮挑战词:
            </span>
            {session.target_words.map((w) => {
              const used = session.used_target_words.includes(w);
              return (
                <span
                  key={w}
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium transition-all ${
                    used
                      ? "bg-emerald-100 text-emerald-800 ring-1 ring-emerald-300"
                      : "bg-white text-slate-600 ring-1 ring-slate-200"
                  }`}
                >
                  {used && <CheckCircle2 className="h-3 w-3 text-emerald-600" />}
                  {w}
                </span>
              );
            })}
          </div>
        )}
      </div>

      {/* Chat Messages Area */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3.5 bg-slate-50/30">
        {loading ? (
          <div className="flex h-full items-center justify-center text-xs text-slate-400">
            正在匹配当前教材单元对话情景...
          </div>
        ) : (
          session?.messages.map((msg) => {
            const isUser = msg.role === "user";
            const expanded = Boolean(expandedFeedbackIds[msg.id]);

            return (
              <div
                key={msg.id}
                className={`flex flex-col ${
                  isUser ? "items-end" : "items-start"
                }`}
              >
                <div
                  className={`max-w-[84%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed shadow-sm ${
                    isUser
                      ? "bg-slate-900 text-white rounded-br-sm"
                      : "border border-slate-200 bg-white text-slate-800 rounded-bl-sm"
                  }`}
                >
                  <p>{msg.content}</p>
                  {!isUser && msg.audio_url && (
                    <button
                      type="button"
                      onClick={() => playAudio(msg.audio_url)}
                      className="mt-2 inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-200"
                    >
                      <Volume2 className="h-3 w-3 text-amber-600" />
                      <span>重播外教语音</span>
                    </button>
                  )}
                </div>

                {/* Silent Non-Intrusive Feedback Accordion */}
                {isUser && msg.feedback_score == null && <p className="mt-1 text-xs text-slate-500">本轮未获得有效评分</p>}
                {isUser && msg.feedback_score != null && (
                  <div className="mt-1.5 max-w-[84%]">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedFeedbackIds((prev) => ({
                          ...prev,
                          [msg.id]: !prev[msg.id],
                        }))
                      }
                      className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-800 hover:bg-amber-100"
                    >
                      <span>地道度 {msg.feedback_score} 分</span>
                      <span className="opacity-60">·</span>
                      <span>{expanded ? "收起建议" : "查看更地道表达"}</span>
                      {expanded ? (
                        <ChevronUp className="h-3 w-3" />
                      ) : (
                        <ChevronDown className="h-3 w-3" />
                      )}
                    </button>

                    {expanded && (
                      <div className="mt-1.5 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2 text-xs text-amber-950 whitespace-pre-line">
                        {msg.feedback_rewrite}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}

        {sending && (
          <div aria-live="polite" className="space-y-3">
            {pending.heard && <p className="ml-auto w-fit max-w-[84%] rounded-2xl rounded-br-sm bg-slate-900 px-4 py-2.5 text-sm leading-relaxed text-white">{pending.heard}</p>}
            {pending.reply && <p lang="en" className="w-fit max-w-[84%] rounded-2xl rounded-bl-sm border border-slate-200 bg-white px-4 py-2.5 text-sm leading-relaxed text-slate-800">{pending.reply}</p>}
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin text-amber-600" />
              <span>{pending.reply ? "正在准备语音和点评…" : pending.heard ? "外教正在回复…" : "正在识别录音…"}</span>
            </div>
          </div>
        )}
        <div ref={chatEndRef} />
      </div>

      {error && (
        <div className="border-t border-rose-100 bg-rose-50 px-4 py-2 text-xs text-rose-700">
          {error}
        </div>
      )}

      {/* Bottom Voice / Hint / Text Controls */}
      <div className="border-t border-slate-200 bg-white px-4 py-3 space-y-2">
        {(recording || requesting) && <div className="flex items-center justify-between gap-2 text-xs text-slate-700">
          <span>{requesting ? "等待麦克风授权…" : "录音满 2 分钟自动发送"}</span>
          <button type="button" onClick={discard} className="p-2 text-rose-700">取消录音</button>
        </div>}
        {hintEn && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowHint((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg bg-indigo-50 px-2.5 py-1 text-[11px] font-medium text-indigo-700 hover:bg-indigo-100"
            >
              <Lightbulb className="h-3 w-3" />
              <span>{showHint ? "隐藏参考句" : "💡 卡壳了？看一句参考开口"}</span>
            </button>
            {showHint && (
              <span
                onClick={() => {
                  setShowTextInput(true);
                  setTextDraft(hintEn);
                }}
                title="点击填入输入框"
                className="cursor-pointer rounded-lg border border-indigo-200 bg-white px-2.5 py-1 text-xs text-indigo-900 hover:bg-indigo-50"
              >
                {hintEn}
              </span>
            )}
          </div>
        )}

        {showTextInput && (
          <form onSubmit={handleSendText} className="flex gap-2">
            <input
              type="text"
              placeholder="输入英语回复练习（静音模式）..."
              value={textDraft}
              onChange={(e) => setTextDraft(e.target.value)}
              disabled={loading || sending || !session || recording || requesting}
              className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm focus:border-amber-500 focus:bg-white focus:outline-none"
            />
            <button
              type="submit"
              disabled={loading || sending || !textDraft.trim() || recording || requesting}
              className="flex items-center gap-1 rounded-xl bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              <span>发送</span>
            </button>
          </form>
        )}

        <div className="flex items-center gap-3">
          <button
            type="button"
            disabled={!session || sending || loading || requesting}
            data-recording={recording}
            onClick={() => (recording ? finish() : startRecording())}
            className={`flex flex-1 items-center justify-center gap-2 rounded-2xl py-2.5 text-sm font-semibold text-white shadow-sm transition-all disabled:opacity-50 ${
              recording
                ? "animate-pulse bg-rose-600 hover:bg-rose-700"
                : "bg-amber-700 hover:bg-amber-800"
            }`}
          >
            {recording ? (
              <>
                <Square className="h-4 w-4" />
                <span>点击结束并发送 ({recordSeconds}s · Space)</span>
              </>
            ) : (
              <>
                <Mic className="h-4 w-4" />
                <span>点击开始说话 (或按 Space)</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => setShowTextInput((v) => !v)}
            title="切换文字输入"
            className={`rounded-2xl border p-2.5 text-slate-600 hover:bg-slate-50 ${
              showTextInput
                ? "border-amber-300 bg-amber-50 text-amber-700"
                : "border-slate-200"
            }`}
          >
            <Keyboard className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
