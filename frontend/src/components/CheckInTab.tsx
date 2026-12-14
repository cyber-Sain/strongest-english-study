"use client";

import brand from "@/lib/brand.json";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Award,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  Flame,
  GraduationCap,
  Headphones,
  MessageCircle,
  Save,
  Share2,
  Sparkles,
  Volume2,
  X,
} from "lucide-react";
import {
  api,
  type CheckInCalendar,
  type CheckInSummary,
  type CurriculumOverview,
  type DailyCheckInRecord,
  type DayDetail,
} from "@/lib/api";

interface CheckInTabProps {
  onStatsChange: () => void;
  compactMobile?: boolean;
}

function formatDuration(sec: number): string {
  if (sec <= 0) return "0 分钟";
  const mins = Math.floor(sec / 60);
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m > 0 ? `${h} 小时 ${m} 分` : `${h} 小时`;
  }
  if (mins > 0) return `${mins} 分钟`;
  return `${sec} 秒`;
}

function formatShortMinutes(sec: number): string {
  if (sec <= 0) return "0m";
  const mins = Math.round(sec / 60);
  return `${Math.max(1, mins)}m`;
}

function ratingBadge(rating: number | null): { text: string; cls: string } {
  switch (rating) {
    case 1:
      return { text: "忘记", cls: "bg-rose-50 text-rose-700 border-rose-200" };
    case 2:
      return { text: "模糊", cls: "bg-amber-50 text-amber-700 border-amber-200" };
    case 3:
      return { text: "认识", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" };
    case 4:
      return { text: "简单", cls: "bg-indigo-50 text-indigo-700 border-indigo-200" };
    default:
      return { text: "已学", cls: "bg-slate-100 text-slate-600 border-slate-200" };
  }
}

function intensityCellStyle(level: number, checkedIn: boolean, isSelected: boolean): string {
  const ring = isSelected ? "ring-2 ring-slate-900 ring-offset-1" : "";
  if (level === 0 && !checkedIn) {
    return `bg-slate-50 border-slate-200/80 text-slate-600 hover:bg-slate-100 ${ring}`;
  }
  if (level === 1) {
    return `bg-emerald-50 border-emerald-200 text-emerald-900 hover:bg-emerald-100 ${ring}`;
  }
  if (level === 2) {
    return `bg-emerald-100 border-emerald-300 text-emerald-950 hover:bg-emerald-200 ${ring}`;
  }
  if (level === 3) {
    return `bg-emerald-300/80 border-emerald-400 text-emerald-950 hover:bg-emerald-300 ${ring}`;
  }
  return `bg-emerald-500 border-emerald-600 text-white hover:bg-emerald-600 ${ring}`;
}

function heatmapDotStyle(level: number, checkedIn: boolean): string {
  if (level === 0 && !checkedIn) return "bg-slate-100 border-slate-200/70";
  if (level === 1) return "bg-emerald-100 border-emerald-200";
  if (level === 2) return "bg-emerald-300 border-emerald-400";
  if (level === 3) return "bg-emerald-500 border-emerald-600";
  return "bg-emerald-600 border-emerald-700";
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number
): number {
  const chars = text.split("");
  let line = "";
  let curY = y;
  for (let i = 0; i < chars.length; i++) {
    const testLine = line + chars[i];
    if (ctx.measureText(testLine).width > maxWidth && line.length > 0) {
      ctx.fillText(line, x, curY);
      line = chars[i];
      curY += lineHeight;
    } else {
      line = testLine;
    }
  }
  if (line) {
    ctx.fillText(line, x, curY);
    curY += lineHeight;
  }
  return curY;
}

export default function CheckInTab({ onStatsChange, compactMobile = false }: CheckInTabProps) {
  const [summary, setSummary] = useState<CheckInSummary | null>(null);
  const [calendarData, setCalendarData] = useState<CheckInCalendar | null>(null);
  const [curriculum, setCurriculum] = useState<CurriculumOverview | null>(null);
  const [selectedDate, setSelectedDate] = useState<string>("");
  const [dayDetail, setDayDetail] = useState<DayDetail | null>(null);

  const [viewYear, setViewYear] = useState<number>(() => new Date().getFullYear());
  const [viewMonth, setViewMonth] = useState<number>(() => new Date().getMonth() + 1);

  const [todayNoteDraft, setTodayNoteDraft] = useState("");
  const [dayNoteDraft, setDayNoteDraft] = useState("");
  const [signing, setSigning] = useState(false);
  const [savingNote, setSavingNote] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Poster modal
  const [showPosterModal, setShowPosterModal] = useState(false);
  const [copiedText, setCopiedText] = useState(false);

  const loadDayDetail = useCallback(async (dateStr: string) => {
    if (!dateStr) return;
    try {
      const detail = await api.getCheckInDay(dateStr);
      setDayDetail(detail);
      setDayNoteDraft(detail.record.note || "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "读取当日明细失败");
    }
  }, []);

  const loadCalendar = useCallback(async (yr: number, mo: number) => {
    try {
      const cal = await api.getCheckInCalendar(yr, mo);
      setCalendarData(cal);
    } catch (err) {
      setError(err instanceof Error ? err.message : "读取打卡日历失败");
    }
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [sum, cal, cur] = await Promise.all([
        api.getCheckInSummary(),
        api.getCheckInCalendar(viewYear, viewMonth),
        api.getCurriculumOverview().catch(() => null),
      ]);
      setSummary(sum);
      setCalendarData(cal);
      setCurriculum(cur);
      setTodayNoteDraft(sum.today.note || "");
      const target = selectedDate || sum.today.date_str;
      setSelectedDate(target);
      const detail = await api.getCheckInDay(target);
      setDayDetail(detail);
      setDayNoteDraft(detail.record.note || "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载打卡记录失败");
    } finally {
      setLoading(false);
    }
  }, [selectedDate, viewMonth, viewYear]);

  useEffect(() => {
    loadAll();
  }, []);

  const handleMonthChange = async (delta: number) => {
    let nextMonth = viewMonth + delta;
    let nextYear = viewYear;
    if (nextMonth < 1) {
      nextMonth = 12;
      nextYear -= 1;
    } else if (nextMonth > 12) {
      nextMonth = 1;
      nextYear += 1;
    }
    setViewYear(nextYear);
    setViewMonth(nextMonth);
    await loadCalendar(nextYear, nextMonth);
  };

  const handleJumpToday = async () => {
    const now = new Date();
    const yr = now.getFullYear();
    const mo = now.getMonth() + 1;
    setViewYear(yr);
    setViewMonth(mo);
    await loadCalendar(yr, mo);
    if (summary) {
      setSelectedDate(summary.today.date_str);
      await loadDayDetail(summary.today.date_str);
    }
  };

  const handleSelectDay = async (dateStr: string) => {
    setSelectedDate(dateStr);
    await loadDayDetail(dateStr);
  };

  const handleSignToday = async () => {
    if (!summary || signing) return;
    setSigning(true);
    setError(null);
    try {
      const res = await api.signCheckIn({
        date_str: summary.today.date_str,
        note: todayNoteDraft,
      });
      setSummary(res.summary);
      setToast("今日打卡成功！坚持的力量正在累积。");
      await loadCalendar(viewYear, viewMonth);
      if (selectedDate === summary.today.date_str) {
        await loadDayDetail(summary.today.date_str);
      }
      onStatsChange();
      setShowPosterModal(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "打卡失败");
    } finally {
      setSigning(false);
    }
  };

  const handleRetroSign = async (dateStr: string) => {
    if (signing) return;
    setSigning(true);
    setError(null);
    try {
      const res = await api.signCheckIn({
        date_str: dateStr,
        note: dayNoteDraft,
      });
      setSummary(res.summary);
      setToast(`已为 ${dateStr} 补打学习卡！`);
      await loadCalendar(viewYear, viewMonth);
      await loadDayDetail(dateStr);
      onStatsChange();
    } catch (err) {
      setError(err instanceof Error ? err.message : "补卡失败");
    } finally {
      setSigning(false);
    }
  };

  const handleSaveNote = async (dateStr: string, noteText: string) => {
    if (savingNote) return;
    setSavingNote(true);
    setError(null);
    try {
      const updated = await api.updateCheckInNote(dateStr, noteText);
      if (summary && dateStr === summary.today.date_str) {
        setSummary({ ...summary, today: updated });
        setTodayNoteDraft(updated.note);
      }
      if (selectedDate === dateStr && dayDetail) {
        setDayDetail({ ...dayDetail, record: updated });
        setDayNoteDraft(updated.note);
      }
      await loadCalendar(viewYear, viewMonth);
      setToast("学习笔记已保存");
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存笔记失败");
    } finally {
      setSavingNote(false);
    }
  };

  const handleCopyReport = async () => {
    if (!summary) return;
    const t = summary.today;
    const stageLine = curriculum
      ? `📚 当前阶段：${curriculum.active_wordbook.name}（已学 ${curriculum.active_wordbook.progress_pct}%）\n`
      : "";
    const text = [
      `📅 ${brand.name} 学习打卡 · ${t.date_str}`,
      `🔥 连续打卡 ${summary.current_streak} 天（累计 ${summary.total_checkin_days} 天）`,
      stageLine.trim(),
      `✅ 今日完成：练习 ${t.words_reviewed} 次 · 累计时长 ${formatDuration(t.total_seconds)}`,
      t.note ? `📝 今日心得：${t.note}` : "",
      `💬 "${summary.daily_quote.en}" — ${summary.daily_quote.zh}`,
    ]
      .filter(Boolean)
      .join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopiedText(true);
      setTimeout(() => setCopiedText(false), 2000);
    } catch {
      setToast("无法访问剪贴板，请尝试导出 PNG 图片");
    }
  };

  const handleDownloadPosterPng = () => {
    if (!summary) return;
    const canvas = document.createElement("canvas");
    canvas.width = 900;
    canvas.height = 1200;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    // Background gradient
    const grad = ctx.createLinearGradient(0, 0, 900, 1200);
    grad.addColorStop(0, "#0f172a");
    grad.addColorStop(0.55, "#1e1b4b");
    grad.addColorStop(1, "#064e3b");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 900, 1200);

    // Subtle decorative circles
    ctx.fillStyle = "rgba(99, 102, 241, 0.14)";
    ctx.beginPath();
    ctx.arc(760, 170, 210, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(16, 185, 129, 0.12)";
    ctx.beginPath();
    ctx.arc(140, 1040, 230, 0, Math.PI * 2);
    ctx.fill();

    // Brand Pill
    ctx.fillStyle = "rgba(255, 255, 255, 0.12)";
    ctx.fillRect(72, 72, 330, 44);
    ctx.fillStyle = "#e2e8f0";
    ctx.font = "bold 20px 'Segoe UI', system-ui, sans-serif";
    ctx.fillText(brand.name + " · 学习打卡", 92, 101);

    // Date & Day Number
    ctx.fillStyle = "#94a3b8";
    ctx.font = "26px 'Segoe UI', system-ui, sans-serif";
    ctx.fillText(summary.today.date_str, 72, 176);

    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 92px 'Segoe UI', system-ui, sans-serif";
    ctx.fillText(`DAY ${Math.max(1, summary.total_checkin_days)}`, 72, 275);

    ctx.fillStyle = "#34d399";
    ctx.font = "bold 32px 'Segoe UI', system-ui, sans-serif";
    ctx.fillText(
      `连续打卡 ${summary.current_streak} 天  ·  历史最长 ${summary.longest_streak} 天`,
      72,
      332
    );

    // Stats Card
    ctx.fillStyle = "rgba(255, 255, 255, 0.08)";
    ctx.fillRect(72, 385, 756, 230);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
    ctx.lineWidth = 2;
    ctx.strokeRect(72, 385, 756, 230);

    const cols = [
      { label: "今日复习词次", val: `${summary.today.words_reviewed} 次` },
      { label: "今日学习时长", val: formatDuration(summary.today.total_seconds) },
      { label: "累计掌握词汇", val: `${summary.learned_words_count} 词` },
    ];
    cols.forEach((c, idx) => {
      const cx = 112 + idx * 245;
      ctx.fillStyle = "#94a3b8";
      ctx.font = "22px 'Segoe UI', system-ui, sans-serif";
      ctx.fillText(c.label, cx, 445);
      ctx.fillStyle = "#ffffff";
      ctx.font = "bold 42px 'Segoe UI', system-ui, sans-serif";
      ctx.fillText(c.val, cx, 510);
    });

    if (curriculum) {
      ctx.fillStyle = "#cbd5e1";
      ctx.font = "22px 'Segoe UI', system-ui, sans-serif";
      ctx.fillText(
        `当前进度：${curriculum.active_wordbook.name}（${curriculum.active_wordbook.progress_pct}%）`,
        112,
        578
      );
    }

    // Daily Quote
    ctx.fillStyle = "#a5b4fc";
    ctx.font = "bold 22px 'Segoe UI', system-ui, sans-serif";
    ctx.fillText("DAILY QUOTE", 72, 690);

    ctx.fillStyle = "#ffffff";
    ctx.font = "italic 34px Georgia, serif";
    let nextY = wrapCanvasText(
      ctx,
      `"${summary.daily_quote.en}"`,
      72,
      748,
      756,
      46
    );
    ctx.fillStyle = "#cbd5e1";
    ctx.font = "24px 'Segoe UI', system-ui, sans-serif";
    nextY = wrapCanvasText(ctx, summary.daily_quote.zh, 72, nextY + 14, 756, 36);
    ctx.fillStyle = "#94a3b8";
    ctx.font = "20px 'Segoe UI', system-ui, sans-serif";
    ctx.fillText(`— ${summary.daily_quote.author}`, 72, nextY + 14);

    // Note if present
    if (summary.today.note) {
      ctx.fillStyle = "rgba(16, 185, 129, 0.14)";
      ctx.fillRect(72, 950, 756, 125);
      ctx.fillStyle = "#6ee7b7";
      ctx.font = "bold 20px 'Segoe UI', system-ui, sans-serif";
      ctx.fillText("学习笔记", 96, 990);
      ctx.fillStyle = "#f1f5f9";
      ctx.font = "22px 'Segoe UI', system-ui, sans-serif";
      wrapCanvasText(ctx, summary.today.note.slice(0, 80), 96, 1028, 708, 32);
    }

    ctx.fillStyle = "#64748b";
    ctx.font = "18px 'Segoe UI', system-ui, sans-serif";
    ctx.fillText(brand.name + " · 本机生成", 72, 1142);

    const url = canvas.toDataURL("image/png");
    const a = document.createElement("a");
    a.href = url;
    a.download = `${brand.name}-打卡-${summary.today.date_str}.png`;
    a.click();
  };

  // Build Monday-first calendar grid cells
  const calendarCells = useMemo(() => {
    if (!calendarData) return [];
    const firstDt = new Date(calendarData.year, calendarData.month - 1, 1);
    const mondayOffset = (firstDt.getDay() + 6) % 7; // Mon=0 .. Sun=6
    const blanks: Array<DailyCheckInRecord | null> = Array(mondayOffset).fill(null);
    return [...blanks, ...calendarData.month_days];
  }, [calendarData]);

  // Max minutes in 14-day trend for chart scaling
  const trendMaxSec = useMemo(() => {
    if (!calendarData) return 2100;
    const mx = Math.max(
      2100,
      ...calendarData.recent_trend.map((d) => d.total_seconds)
    );
    return mx;
  }, [calendarData]);

  // 12-week heatmap organized into columns of 7 days
  const heatmapColumns = useMemo(() => {
    if (!calendarData) return [];
    const cols: DailyCheckInRecord[][] = [];
    for (let i = 0; i < calendarData.heatmap_days.length; i += 7) {
      cols.push(calendarData.heatmap_days.slice(i, i + 7));
    }
    return cols;
  }, [calendarData]);

  if (loading && !summary) {
    return (
      <div className="mx-auto flex h-80 max-w-6xl items-center justify-center rounded-3xl border border-slate-200 bg-white text-sm text-slate-500 shadow-sm">
        正在加载打卡记录与学习日历...
      </div>
    );
  }

  const todayRec = summary?.today;
  const totalSecAll = Math.max(1, summary?.total_study_seconds ?? 0);
  const vPctAll = Math.round(((summary?.total_vocab_seconds ?? 0) / totalSecAll) * 100);
  const lPctAll = Math.round(((summary?.total_listening_seconds ?? 0) / totalSecAll) * 100);
  const sPctAll = Math.max(0, 100 - vPctAll - lPctAll);

  const selectedRec = dayDetail?.record;
  const isSelectedToday = selectedRec?.date_str === todayRec?.date_str;
  const canRetroSign =
    Boolean(selectedRec) &&
    !isSelectedToday &&
    !selectedRec!.checked_in &&
    (selectedRec!.total_seconds > 0 || selectedRec!.words_reviewed > 0);

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      {toast && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-700">
          <span className="flex items-center gap-1.5 font-medium">
            <Check className="h-4 w-4" />
            {toast}
          </span>
          <button type="button" onClick={() => setToast(null)}>
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {error && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700">
          <span>{error}</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={loadAll}
              className="rounded-lg border border-rose-300 bg-white px-2.5 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-100"
            >
              重新加载
            </button>
            <button type="button" onClick={() => setError(null)}>
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Top 4 KPI Cards */}
      {summary && (
        <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>当前连续打卡</span>
              <Flame className="h-4 w-4 text-rose-500" />
            </div>
            <div className="mt-2 flex items-baseline gap-1.5">
              <span className="text-2xl font-bold text-slate-900">
                {summary.current_streak}
              </span>
              <span className="text-xs text-slate-500">天</span>
            </div>
            <div className="mt-1 text-[11px] text-slate-400">
              历史最长 {summary.longest_streak} 天
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>累计打卡天数</span>
              <Award className="h-4 w-4 text-amber-500" />
            </div>
            <div className="mt-2 flex items-baseline gap-1.5">
              <span className="text-2xl font-bold text-slate-900">
                {summary.total_checkin_days}
              </span>
              <span className="text-xs text-slate-500">天</span>
            </div>
            <div className="mt-1 text-[11px] text-slate-400">
              已学 {summary.learned_words_count} / {summary.total_words_count} 词
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>累计学习时长</span>
              <Clock className="h-4 w-4 text-emerald-500" />
            </div>
            <div className="mt-2 text-2xl font-bold text-slate-900">
              {formatDuration(summary.total_study_seconds)}
            </div>
            <div className="mt-2 flex h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
              <div className="bg-indigo-500" style={{ width: `${vPctAll}%` }} />
              <div className="bg-emerald-500" style={{ width: `${lPctAll}%` }} />
              <div className="bg-amber-500" style={{ width: `${sPctAll}%` }} />
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>累计复习词次</span>
              <BookOpen className="h-4 w-4 text-indigo-500" />
            </div>
            <div className="mt-2 flex items-baseline gap-1.5">
              <span className="text-2xl font-bold text-slate-900">
                {summary.total_words_reviewed}
              </span>
              <span className="text-xs text-slate-500">词次</span>
            </div>
            <div className="mt-1 text-[11px] text-slate-400">
              今日 {summary.today.words_reviewed} 次 · 已解析词根 {summary.enriched_words_count} 词
            </div>
          </div>
        </div>
      )}

      {/* Scientific 4-Stage Roadmap Strip */}
      {curriculum && curriculum.stage_roadmap.length > 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
              <GraduationCap className="h-4 w-4 text-indigo-600" />
              <span>教材 · 词书覆盖进度（不等同于语言等级）</span>
            </div>
            <span className="text-[11px] text-slate-500">
              当前词书：{curriculum.active_wordbook.name}
            </span>
          </div>
          <div
            className={`grid gap-2.5 ${
              compactMobile ? "grid-cols-1" : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-4"
            }`}
          >
            {curriculum.stage_roadmap.map((st) => {
              const isActive = st.id === curriculum.active_wordbook.id;
              return (
                <div
                  key={st.id}
                  className={`rounded-xl border p-3 ${
                    isActive
                      ? "border-indigo-300 bg-indigo-50/60"
                      : "border-slate-200 bg-slate-50/60"
                  }`}
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-slate-900">
                      Stage {st.stage_order} · {st.cefr_level}
                    </span>
                    <span className="font-semibold text-indigo-600">
                      {st.progress_pct}%
                    </span>
                  </div>
                  <div className="mt-1 truncate text-[11px] text-slate-600">
                    {st.name}
                  </div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                    <div
                      className="h-full rounded-full bg-indigo-600"
                      style={{ width: `${st.progress_pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Today's Check-In Hero Card */}
      {summary && todayRec && (
        <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="text-base font-bold text-slate-900">
                  今日学习打卡 · {todayRec.date_str}
                </span>
                {todayRec.checked_in ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    已打卡{" "}
                    {todayRec.checked_in_at
                      ? todayRec.checked_in_at.slice(11, 16)
                      : ""}
                  </span>
                ) : (
                  <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800">
                    今日尚未签卡
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500">
                今日练习 {todayRec.words_reviewed} 次（已记录新学 {todayRec.new_words_learned} 词） · 口语对话 {todayRec.speaking_turns} 轮 · 累计 {formatDuration(todayRec.total_seconds)}（每日 35 分钟闭环达成 {todayRec.goal_progress_pct}%）
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {todayRec.checked_in ? (
                <button
                  type="button"
                  onClick={() => setShowPosterModal(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  <Share2 className="h-3.5 w-3.5" />
                  <span>查看 / 导出打卡纪念卡</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={signing}
                  onClick={handleSignToday}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-5 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  <span>{signing ? "打卡中..." : "完成今日打卡"}</span>
                </button>
              )}
            </div>
          </div>

          {/* 3-Module Today Progress Bars */}
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            {[
              {
                label: "背词打字",
                sec: todayRec.vocab_seconds,
                goal: 600,
                icon: <BookOpen className="h-3.5 w-3.5 text-indigo-600" />,
                bar: "bg-indigo-500",
              },
              {
                label: "语境精听",
                sec: todayRec.listening_seconds,
                goal: 900,
                icon: <Headphones className="h-3.5 w-3.5 text-emerald-600" />,
                bar: "bg-emerald-500",
              },
              {
                label: "AI 外教口语",
                sec: todayRec.speaking_seconds,
                goal: 600,
                icon: <MessageCircle className="h-3.5 w-3.5 text-amber-600" />,
                bar: "bg-amber-500",
              },
            ].map((m) => {
              const pct = Math.min(100, Math.round((m.sec / m.goal) * 100));
              return (
                <div
                  key={m.label}
                  className="rounded-xl border border-slate-100 bg-slate-50/80 px-3.5 py-2.5"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="flex items-center gap-1.5 font-medium text-slate-700">
                      {m.icon}
                      {m.label}
                    </span>
                    <span className="tabular-nums text-slate-500">
                      {formatShortMinutes(m.sec)} / {Math.round(m.goal / 60)}m
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                    <div
                      className={`h-full rounded-full transition-all ${m.bar}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {/* Today's Study Note */}
          <div className="mt-4 flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              placeholder="记录今天的学习心得（如：用词根记住了 comfortable 和 decision，精听第 2 课盲听全部听懂）..."
              value={todayNoteDraft}
              onChange={(e) => setTodayNoteDraft(e.target.value)}
              className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs focus:border-emerald-500 focus:bg-white focus:outline-none"
            />
            <button
              type="button"
              disabled={savingNote}
              onClick={() => handleSaveNote(todayRec.date_str, todayNoteDraft)}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              <span>保存今日笔记</span>
            </button>
          </div>
        </div>
      )}

      {/* Main 2-Column Section: Calendar + Charts (7 cols) & Selected Day Detail (5 cols) */}
      <div
        className={`grid gap-5 ${
          compactMobile ? "grid-cols-1" : "grid-cols-1 lg:grid-cols-12"
        }`}
      >
        {/* Left: Calendar + Trend + Heatmap */}
        <div className={`space-y-5 ${compactMobile ? "" : "lg:col-span-7"}`}>
          {/* Interactive Month Calendar */}
          <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Calendar className="h-4 w-4 text-emerald-600" />
                <h3 className="text-sm font-bold text-slate-900">
                  {viewYear} 年 {viewMonth} 月学习打卡日历
                </h3>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleMonthChange(-1)}
                  className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"
                  title="上一月"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleJumpToday}
                  className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50"
                >
                  本月
                </button>
                <button
                  type="button"
                  onClick={() => handleMonthChange(1)}
                  className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"
                  title="下一月"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] font-medium text-slate-400 mb-2">
              {["一", "二", "三", "四", "五", "六", "日"].map((d) => (
                <div key={d}>{d}</div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-1.5">
              {calendarCells.map((cell, idx) => {
                if (!cell) {
                  return <div key={`blank-${idx}`} className={compactMobile ? "h-11" : "h-11 sm:h-14"} />;
                }
                const dayNum = Number(cell.date_str.slice(-2));
                const isSelected = cell.date_str === selectedDate;
                const isToday = cell.date_str === todayRec?.date_str;
                const hasActivity = cell.total_seconds > 0 || cell.words_reviewed > 0;

                return (
                  <button
                    key={cell.date_str}
                    type="button"
                    onClick={() => handleSelectDay(cell.date_str)}
                    className={`relative flex flex-col items-center justify-center rounded-xl border text-xs transition-all ${
                      compactMobile ? "h-11" : "h-11 sm:h-14"
                    } ${intensityCellStyle(
                      cell.intensity_level,
                      cell.checked_in,
                      isSelected
                    )}`}
                  >
                    <span
                      className={`font-semibold ${
                        isToday ? "underline decoration-2 underline-offset-2" : ""
                      }`}
                    >
                      {dayNum}
                    </span>
                    <span className="text-[9px] opacity-80">
                      {cell.words_reviewed > 0
                        ? `${cell.words_reviewed}词`
                        : cell.total_seconds > 0
                          ? formatShortMinutes(cell.total_seconds)
                          : ""}
                    </span>
                    {cell.checked_in ? (
                      <span
                        className="absolute right-1 top-1 h-2 w-2 rounded-full bg-emerald-500 ring-1 ring-white"
                        title="已打卡"
                      />
                    ) : (
                      hasActivity && (
                        <span
                          className="absolute right-1 top-1 h-2 w-2 rounded-full bg-amber-400 ring-1 ring-white"
                          title="有学习记录（未签卡）"
                        />
                      )
                    )}
                  </button>
                );
              })}
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
              <div className="flex items-center gap-3">
                <span className="flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-emerald-500" />
                  已打卡
                </span>
                <span className="flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-amber-400" />
                  有学习待补卡
                </span>
              </div>
              <div className="flex items-center gap-1">
                <span>少</span>
                {[0, 1, 2, 3, 4].map((lv) => (
                  <span
                    key={lv}
                    className={`h-3 w-3 rounded border ${heatmapDotStyle(lv, lv > 0)}`}
                  />
                ))}
                <span>多</span>
              </div>
            </div>
          </div>

          {/* 14-Day Stacked Study Bar Chart */}
          {calendarData && (
            <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">
                  近 14 天学习时长趋势
                </h3>
                <div className="flex items-center gap-3 text-[11px] text-slate-500">
                  <span className="flex items-center gap-1">
                    <span className="h-2 w-2 rounded-sm bg-indigo-500" /> 背词
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="h-2 w-2 rounded-sm bg-emerald-500" /> 精听
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="h-2 w-2 rounded-sm bg-amber-500" /> 口语
                  </span>
                </div>
              </div>

              <div className="flex h-32 items-end gap-1.5 pt-2">
                {calendarData.recent_trend.map((d) => {
                  const vH = Math.round((d.vocab_seconds / trendMaxSec) * 100);
                  const lH = Math.round((d.listening_seconds / trendMaxSec) * 100);
                  const sH = Math.round((d.speaking_seconds / trendMaxSec) * 100);
                  const isSel = d.date_str === selectedDate;
                  return (
                    <button
                      key={d.date_str}
                      type="button"
                      onClick={() => handleSelectDay(d.date_str)}
                      title={`${d.date_str}：总 ${formatDuration(d.total_seconds)} · 复习 ${d.words_reviewed} 次`}
                      className="group flex flex-1 flex-col items-center gap-1"
                    >
                      <div
                        className={`flex h-24 w-full flex-col justify-end overflow-hidden rounded-md bg-slate-100 p-0.5 ${
                          isSel ? "ring-2 ring-slate-900" : ""
                        }`}
                      >
                        <div className="w-full rounded-t-sm bg-amber-500" style={{ height: `${sH}%` }} />
                        <div className="w-full bg-emerald-500" style={{ height: `${lH}%` }} />
                        <div className="w-full rounded-b-sm bg-indigo-500" style={{ height: `${vH}%` }} />
                      </div>
                      <span className="text-[10px] tabular-nums text-slate-400 group-hover:text-slate-700">
                        {d.date_str.slice(8)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* 12-Week Heatmap */}
          {heatmapColumns.length > 0 && (
            <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">
                  近 12 周坚持热力图
                </h3>
                <span className="text-[11px] text-slate-400">
                  点击任意格子查看当日学习档案
                </span>
              </div>
              <div className="flex justify-between gap-1.5 overflow-x-auto pb-1">
                {heatmapColumns.map((col, ci) => (
                  <div key={ci} className="flex flex-col gap-1.5">
                    {col.map((cell) => (
                      <button
                        key={cell.date_str}
                        type="button"
                        onClick={() => handleSelectDay(cell.date_str)}
                        title={`${cell.date_str} · ${
                          cell.checked_in ? "已打卡" : "未打卡"
                        } · ${formatDuration(cell.total_seconds)} · ${cell.words_reviewed} 次`}
                        className={`h-4 w-4 rounded border transition-transform hover:scale-110 ${heatmapDotStyle(
                          cell.intensity_level,
                          cell.checked_in
                        )} ${
                          cell.date_str === selectedDate
                            ? "ring-2 ring-slate-900"
                            : ""
                        }`}
                      />
                    ))}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Right: Selected Day Detail & Reviewed Word List */}
        <div className={compactMobile ? "" : "lg:col-span-5"}>
          <div className="sticky top-20 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
            {selectedRec ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div>
                    <div className="text-sm font-bold text-slate-900">
                      {selectedRec.date_str} 学习档案
                    </div>
                    <div className="text-[11px] text-slate-400">
                      累计 {formatDuration(selectedRec.total_seconds)} · 练习 {selectedRec.words_reviewed} 次
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {selectedRec.checked_in ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        已打卡
                      </span>
                    ) : canRetroSign ? (
                      <button
                        type="button"
                        disabled={signing}
                        onClick={() => handleRetroSign(selectedRec.date_str)}
                        className="rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-600 disabled:opacity-50"
                      >
                        补打当日卡
                      </button>
                    ) : (
                      <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] text-slate-500">
                        未打卡
                      </span>
                    )}
                  </div>
                </div>

                {/* Day Stats */}
                <div className="grid grid-cols-3 gap-2 text-center text-xs">
                  <div className="rounded-xl bg-indigo-50/70 p-2.5">
                    <div className="text-[11px] text-indigo-700">背词</div>
                    <div className="mt-0.5 font-bold text-slate-900">
                      {formatShortMinutes(selectedRec.vocab_seconds)}
                    </div>
                  </div>
                  <div className="rounded-xl bg-emerald-50/70 p-2.5">
                    <div className="text-[11px] text-emerald-700">精听</div>
                    <div className="mt-0.5 font-bold text-slate-900">
                      {formatShortMinutes(selectedRec.listening_seconds)}
                    </div>
                  </div>
                  <div className="rounded-xl bg-amber-50/70 p-2.5">
                    <div className="text-[11px] text-amber-700">口语</div>
                    <div className="mt-0.5 font-bold text-slate-900">
                      {formatShortMinutes(selectedRec.speaking_seconds)}
                    </div>
                  </div>
                </div>

                {/* Day Note */}
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-slate-700">当日学习笔记</div>
                  <textarea
                    rows={2}
                    placeholder="为这一天记录一句复盘或感受..."
                    value={dayNoteDraft}
                    onChange={(e) => setDayNoteDraft(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs focus:border-indigo-500 focus:bg-white focus:outline-none"
                  />
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={savingNote}
                      onClick={() => handleSaveNote(selectedRec.date_str, dayNoteDraft)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Save className="h-3 w-3" />
                      <span>保存笔记</span>
                    </button>
                  </div>
                </div>

                {/* Reviewed Words on That Day */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-700">
                    <span>当日背诵词汇明细</span>
                    <span className="text-[11px] font-normal text-slate-400">
                      {dayDetail?.reviewed_words.length ?? 0} 词
                    </span>
                  </div>
                  {dayDetail && dayDetail.recorded_events < selectedRec.words_reviewed && (
                    <p className="text-xs leading-5 text-amber-800">历史流水不完整，以下仅展示可确认的单词。缺失的评分与新学次数未作推算。</p>
                  )}
                  <div className="max-h-72 divide-y divide-slate-100 overflow-y-auto rounded-2xl border border-slate-200">
                    {dayDetail && dayDetail.reviewed_words.length > 0 ? (
                      dayDetail.reviewed_words.map((w) => {
                        const badge = ratingBadge(w.rating);
                        return (
                          <div
                            key={`${w.word_id}-${w.reviewed_at ?? ""}`}
                            className="flex items-center justify-between gap-2 px-3 py-2.5 text-xs"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    new Audio(api.getTtsUrl(w.word)).play().catch(() => {})
                                  }
                                  className="inline-flex items-center gap-1 font-semibold text-slate-900 hover:text-indigo-700"
                                >
                                  <span>{w.word}</span>
                                  <Volume2 className="h-3 w-3 text-slate-400" />
                                </button>
                                {w.is_new && (
                                  <span className="rounded bg-indigo-50 px-1 py-0.5 text-[10px] text-indigo-700">
                                    新词
                                  </span>
                                )}
                              </div>
                              <div className="truncate text-[11px] text-slate-500">
                                {w.meaning}
                              </div>
                            </div>
                            <span
                              className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium ${badge.cls}`}
                            >
                              {badge.text}
                            </span>
                          </div>
                        );
                      })
                    ) : (
                      <div className="py-8 text-center text-xs text-slate-400">
                        该日暂无背词记录
                      </div>
                    )}
                  </div>
                </div>
              </>
            ) : (
              <div className="py-12 text-center text-xs text-slate-400">
                在左侧日历选择日期查看当日学习记录
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Shareable Check-In Poster Modal */}
      {showPosterModal && summary && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md overflow-hidden rounded-3xl bg-white shadow-2xl">
            <div className="bg-gradient-to-br from-slate-900 via-indigo-950 to-emerald-950 p-6 text-white">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-[11px] font-semibold tracking-wide text-emerald-300">
                  <Sparkles className="h-3.5 w-3.5" />
                  {brand.name} · 打卡
                </span>
                <button
                  type="button"
                  onClick={() => setShowPosterModal(false)}
                  className="rounded-lg p-1 text-slate-300 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-5">
                <div className="text-xs text-slate-400">{summary.today.date_str}</div>
                <div className="mt-1 text-4xl font-extrabold tracking-tight">
                  DAY {Math.max(1, summary.total_checkin_days)}
                </div>
                <div className="mt-1 text-sm font-medium text-emerald-300">
                  连续打卡 {summary.current_streak} 天 · 历史最长 {summary.longest_streak} 天
                </div>
              </div>

              <div className="mt-5 grid grid-cols-3 gap-2 rounded-2xl border border-white/10 bg-white/5 p-3.5 text-center">
                <div>
                  <div className="text-[11px] text-slate-400">今日练习</div>
                  <div className="mt-0.5 text-base font-bold">
                    {summary.today.words_reviewed} 次
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">今日时长</div>
                  <div className="mt-0.5 text-base font-bold">
                    {formatDuration(summary.today.total_seconds)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">已学词汇</div>
                  <div className="mt-0.5 text-base font-bold">
                    {summary.learned_words_count}
                  </div>
                </div>
              </div>

              <div className="mt-5 space-y-1.5 border-t border-white/10 pt-4">
                <p className="font-serif text-sm italic leading-relaxed text-indigo-100">
                  &ldquo;{summary.daily_quote.en}&rdquo;
                </p>
                <p className="text-xs text-slate-300">{summary.daily_quote.zh}</p>
                <p className="text-[11px] text-slate-400">
                  — {summary.daily_quote.author}
                </p>
              </div>

              {summary.today.note && (
                <div className="mt-4 rounded-xl bg-emerald-500/15 px-3.5 py-2.5 text-xs text-emerald-100">
                  {summary.today.note}
                </div>
              )}
            </div>

            <div className="flex items-center gap-2.5 p-4">
              <button
                type="button"
                onClick={handleCopyReport}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-200 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                {copiedText ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                    <span>已复制战报</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>复制文字战报</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={handleDownloadPosterPng}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-slate-900 py-2.5 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <Download className="h-3.5 w-3.5" />
                <span>导出 PNG 图片</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
