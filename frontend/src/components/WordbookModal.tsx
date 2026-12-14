"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  FileSpreadsheet,
  GraduationCap,
  Layers,
  Loader2,
  Sliders,
  Sparkles,
  Target,
  X,
} from "lucide-react";
import {
  api,
  type CurriculumOverview,
  type UnitProgress,
  type WordbookItem,
} from "@/lib/api";

interface WordbookModalProps {
  open: boolean;
  onClose: () => void;
  onChanged: () => void;
}

type ModalTab = "books" | "units" | "plan";

export default function WordbookModal({
  open,
  onClose,
  onChanged,
}: WordbookModalProps) {
  const [tab, setTab] = useState<ModalTab>("books");
  const [overview, setOverview] = useState<CurriculumOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Plan draft
  const [dailyNew, setDailyNew] = useState(15);
  const [dailyReview, setDailyReview] = useState(60);

  // Custom CSV Wordbook import
  const [customName, setCustomName] = useState("");
  const [customCefr, setCustomCefr] = useState("A2");
  const [importingBook, setImportingBook] = useState(false);
  const csvBookInputRef = useRef<HTMLInputElement | null>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.getCurriculumOverview();
      setOverview(data);
      setDailyNew(data.settings.daily_new_limit);
      setDailyReview(data.settings.daily_review_limit);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载词书与学习计划失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      setNotice(null);
      loadOverview();
    }
  }, [open, loadOverview]);

  if (!open) return null;

  const handleSelectBook = async (bookId: string) => {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await api.updateCurriculumSettings({
        active_wordbook_id: bookId,
        active_unit_index: bookId.startsWith("ncebook_")?1:0,
      });
      setOverview(updated);
      setNotice(`已切换至「${updated.active_wordbook.name}」`);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "切换词书失败");
    } finally {
      setSaving(false);
    }
  };

  const handleSelectUnit = async (unitIndex: number) => {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await api.updateCurriculumSettings({
        active_unit_index: unitIndex,
      });
      setOverview(updated);
      setNotice(
        unitIndex === 0
          ? "已恢复按单元顺序自动推进"
          : `已锁定专注学习 Unit ${unitIndex}`
      );
      onChanged();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "切换单元失败");
    } finally {
      setSaving(false);
    }
  };

  const handleSavePlan = async () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await api.updateCurriculumSettings({
        daily_new_limit: dailyNew,
        daily_review_limit: dailyReview,
      });
      setOverview(updated);
      setNotice(`学习计划已更新：每日新词 ${dailyNew} 个，复习上限 ${dailyReview} 个`);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存学习计划失败");
    } finally {
      setSaving(false);
    }
  };

  const handleImportBookCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const title = customName.trim() || file.name.replace(/\.csv$/i, "");
    setImportingBook(true);
    setError(null);
    try {
      const res = await api.importCustomWordbook(title, customCefr, file);
      setCustomName("");
      setNotice(
        `已创建并切换至自定义词书《${res.wordbook.name}》（共导入 ${res.linked} 词）`
      );
      await loadOverview();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "导入自定义词书失败");
    } finally {
      setImportingBook(false);
      e.target.value = "";
    }
  };

  const nceBooks = overview?.wordbooks.filter((w) => w.category === "nce") ?? [];
  const examBooks = overview?.wordbooks.filter((w) => w.category === "exam") ?? [];
  const otherBooks =
    overview?.wordbooks.filter((w) => w.category !== "nce" && w.category !== "exam") ?? [];

  const renderBookCard = (wb: WordbookItem) => {
    const isActive = overview?.settings.active_wordbook_id === wb.id;
    const total = Math.max(1, wb.total_words);
    const masteredPct = Math.round((wb.mastered_words / total) * 100);
    const familiarPct = Math.round((wb.familiar_words / total) * 100);
    const learningPct = Math.round((wb.learning_words / total) * 100);

    return (
      <div
        key={wb.id}
        className={`flex flex-col justify-between rounded-2xl border p-4 transition-all ${
          isActive
            ? "border-indigo-400 bg-indigo-50/40 ring-1 ring-indigo-300"
            : "border-slate-200 bg-white hover:border-slate-300"
        }`}
      >
        <div>
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded-md bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white">
                  {wb.cefr_level}
                </span>
                {wb.stage_order > 0 && (
                  <span className="rounded-md bg-indigo-100 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                    Stage {wb.stage_order}
                  </span>
                )}
                {isActive && (
                  <span className="inline-flex items-center gap-0.5 rounded-md bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                    <Check className="h-3 w-3" /> 当前在学
                  </span>
                )}
              </div>
              <h4 className="mt-1.5 text-sm font-bold text-slate-900">{wb.name}</h4>
              <p className="mt-0.5 text-[11px] text-slate-500">{wb.subtitle}</p>
            </div>
          </div>

          <p className="mt-2 text-[11px] leading-relaxed text-slate-600 line-clamp-2">
            {wb.description}
          </p>
        </div>

        <div className="mt-3 space-y-2 border-t border-slate-100 pt-3">
          <div className="flex items-center justify-between text-[11px] text-slate-600">
            <span>
              共 <strong>{wb.total_words}</strong> 词 · 已学{" "}
              <strong>{wb.total_words - wb.unseen_words}</strong>
            </span>
            <span>
              {wb.due_words > 0 ? (
                <span className="text-amber-600 font-medium">待复习 {wb.due_words}</span>
              ) : wb.estimated_days_left > 0 ? (
                <span>约 {wb.estimated_days_left} 天完成</span>
              ) : (
                <span className="text-emerald-600 font-medium">已学完</span>
              )}
            </span>
          </div>

          {/* 4-tier FSRS Mastery Bar */}
          <div className="flex h-2 w-full overflow-hidden rounded-full bg-slate-100">
            <div
              className="bg-emerald-500"
              style={{ width: `${masteredPct}%` }}
              title={`已掌握 ${wb.mastered_words}`}
            />
            <div
              className="bg-sky-400"
              style={{ width: `${familiarPct}%` }}
              title={`巩固中 ${wb.familiar_words}`}
            />
            <div
              className="bg-amber-400"
              style={{ width: `${learningPct}%` }}
              title={`初学 ${wb.learning_words}`}
            />
          </div>

          <div className="flex items-center justify-between pt-1">
            <span className="text-[10px] text-slate-400">
              掌握 {wb.mastered_words} · 巩固 {wb.familiar_words} · 初学 {wb.learning_words}
            </span>
            <button
              type="button"
              disabled={isActive || saving}
              onClick={() => handleSelectBook(wb.id)}
              className={`rounded-lg px-3 py-1 text-xs font-semibold transition-colors ${
                isActive
                  ? "bg-emerald-100 text-emerald-700"
                  : "bg-slate-900 text-white hover:bg-slate-800"
              }`}
            >
              {isActive ? "在学中" : "切换词典"}
            </button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 backdrop-blur-sm sm:items-center sm:p-4">
      <div className="flex max-h-[90dvh] w-full max-w-4xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white">
              <GraduationCap className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                词典选择与科学进阶计划
              </h3>
              <p className="text-[11px] text-slate-500">
                当前教材 · 按原课号练习，核心词和全课词分开
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Sub-tabs */}
        <div className="flex items-center gap-2 border-b border-slate-100 bg-slate-50/70 px-6 py-2.5">
          {[
            { id: "books" as const, label: "词典书架 & 阶梯路线", icon: <BookOpen className="h-3.5 w-3.5" /> },
            { id: "units" as const, label: "单元进度导航", icon: <Layers className="h-3.5 w-3.5" /> },
            { id: "plan" as const, label: "科学学习配额", icon: <Sliders className="h-3.5 w-3.5" /> },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                tab === t.id
                  ? "bg-white text-indigo-700 shadow-sm ring-1 ring-slate-200"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {notice && (
            <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs text-emerald-700">
              <span className="flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4" />
                {notice}
              </span>
              <button type="button" onClick={() => setNotice(null)}>
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700">
              {error}
            </div>
          )}

          {loading && !overview ? (
            <div className="flex h-64 items-center justify-center text-xs text-slate-500">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              正在加载词书体系与进度...
            </div>
          ) : overview ? (
            <>
              {/* Recommendation Banner */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-indigo-200 bg-indigo-50/60 px-4 py-3 text-xs text-indigo-950">
                <div className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4 shrink-0 text-indigo-600" />
                  <span>{overview.recommendation_text}</span>
                </div>
                {overview.recommended_next_stage && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleSelectBook(overview.recommended_next_stage!.id)}
                    className="inline-flex items-center gap-1 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                  >
                    <span>晋级 {overview.recommended_next_stage.cefr_level}</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {tab === "books" && (
                <div className="space-y-6">
                  {/* 4-Stage NCE Progression */}
                  <div>
                    <h4 className="mb-3 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-700">
                      <Target className="h-3.5 w-3.5 text-indigo-600" />
                      <span>课程词表</span>
                    </h4>
                    <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
                      {nceBooks.map(renderBookCard)}
                    </div>
                  </div>

                  {/* Exam Wordbooks */}
                  {examBooks.length > 0 && (
                    <div>
                      <h4 className="mb-3 text-xs font-bold uppercase tracking-wide text-slate-700">
                        权威考试词书（大学四级 / 六级 / 雅思）
                      </h4>
                      <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
                        {examBooks.map(renderBookCard)}
                      </div>
                    </div>
                  )}

                  {/* Scene / Corpus / Notebook Wordbooks */}
                  <div>
                    <h4 className="mb-3 text-xs font-bold uppercase tracking-wide text-slate-700">
                      商务场景 · 通用词频 · 我的生词本
                    </h4>
                    <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
                      {otherBooks.map(renderBookCard)}
                    </div>
                  </div>

                  {/* Create Custom CSV Wordbook */}
                  <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 p-4">
                    <div className="mb-2.5 text-xs font-bold text-slate-800">
                      导入 CSV 创建自己的专属词典
                    </div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <input
                        type="text"
                        placeholder="词典名称（如：我的课程词表 / 雅思核心）"
                        value={customName}
                        onChange={(e) => setCustomName(e.target.value)}
                        className="min-w-[220px] flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none"
                      />
                      <select
                        value={customCefr}
                        onChange={(e) => setCustomCefr(e.target.value)}
                        className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs focus:outline-none"
                      >
                        <option value="A1">A1 入门</option>
                        <option value="A2">A2 基础</option>
                        <option value="B1">B1 进阶</option>
                        <option value="B2">B2 流利</option>
                        <option value="ALL">综合</option>
                      </select>
                      <button
                        type="button"
                        disabled={importingBook}
                        onClick={() => csvBookInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                      >
                        {importingBook ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-400" />
                        )}
                        <span>选择 CSV 并设为当前词典</span>
                      </button>
                      <input
                        ref={csvBookInputRef}
                        type="file"
                        accept=".csv"
                        onChange={handleImportBookCsv}
                        className="hidden"
                      />
                    </div>
                  </div>
                </div>
              )}

              {tab === "units" && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs text-slate-600">
                      当前词书：<strong>{overview.active_wordbook.name}</strong>（共{" "}
                      {overview.active_units.length} 个单元）
                    </div>
                    {!overview.active_wordbook.id.startsWith("ncebook_") && overview.settings.active_unit_index > 0 && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => handleSelectUnit(0)}
                        className="rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                      >
                        恢复按单元顺序自动推进
                      </button>
                    )}
                  </div>

                  {overview.active_units.length === 0 ? (
                    <div className="rounded-2xl border border-slate-200 bg-slate-50 py-12 text-center text-xs text-slate-500">
                      当前词书暂无单元词条
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {overview.active_units.map((u: UnitProgress) => {
                        const isFocused = overview.settings.active_unit_index === u.unit_index;
                        return (
                          <div
                            key={u.unit_index}
                            className={`rounded-2xl border p-3.5 ${
                              isFocused
                                ? "border-indigo-400 bg-indigo-50/50"
                                : u.status === "completed"
                                  ? "border-emerald-200 bg-emerald-50/30"
                                  : u.status === "active"
                                    ? "border-amber-200 bg-amber-50/30"
                                    : "border-slate-200 bg-white"
                            }`}
                          >
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-bold text-slate-900">{u.title}</span>
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                  u.status === "completed"
                                    ? "bg-emerald-100 text-emerald-700"
                                    : u.status === "active"
                                      ? "bg-amber-100 text-amber-800"
                                      : "bg-slate-100 text-slate-500"
                                }`}
                              >
                                {u.status === "completed"
                                  ? "已完成"
                                  : u.status === "active"
                                    ? "推进中"
                                    : "待开启"}
                              </span>
                            </div>

                            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                              <div
                                className="h-full rounded-full bg-indigo-600"
                                style={{ width: `${u.progress_pct}%` }}
                              />
                            </div>

                            <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-500">
                              <span>
                                已学 {u.learned_words}/{u.total_words}
                              </span>
                              {u.due_words > 0 && (
                                <span className="text-amber-600">待复习 {u.due_words}</span>
                              )}
                            </div>

                            <div className="mt-2 truncate text-[11px] text-slate-400">
                              {u.sample_words.join(" · ")}
                            </div>

                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => handleSelectUnit(u.unit_index)}
                              className={`mt-2.5 w-full rounded-lg py-1.5 text-[11px] font-semibold transition-colors ${
                                isFocused
                                  ? "bg-indigo-600 text-white hover:bg-indigo-700"
                                  : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                              }`}
                            >
                              {isFocused ? "当前课程" : "练习本课"}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {tab === "plan" && (
                <div className="space-y-5">
                  <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-5 space-y-4">
                    <div>
                      <div className="text-sm font-bold text-slate-900">
                        每日新词定量（防止贪多嚼不烂）
                      </div>
                      <p className="mt-0.5 text-xs text-slate-500">
                        系统严格遵循「先复习到期旧词，再学今日定量新词」的科学记忆节奏。
                      </p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        {[10, 15, 20, 30, 40].map((val) => (
                          <button
                            key={val}
                            type="button"
                            onClick={() => setDailyNew(val)}
                            className={`rounded-xl border px-4 py-2 text-xs font-semibold transition-colors ${
                              dailyNew === val
                                ? "border-indigo-500 bg-indigo-600 text-white"
                                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                            }`}
                          >
                            {val} 词 / 天
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="border-t border-slate-200 pt-4">
                      <div className="text-sm font-bold text-slate-900">
                        每日复习上限
                      </div>
                      <p className="mt-0.5 text-xs text-slate-500">
                        保护每日 10 分钟背词节奏，避免积压过多复习词产生挫败感。
                      </p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        {[30, 60, 100, 150].map((val) => (
                          <button
                            key={val}
                            type="button"
                            onClick={() => setDailyReview(val)}
                            className={`rounded-xl border px-4 py-2 text-xs font-semibold transition-colors ${
                              dailyReview === val
                                ? "border-emerald-500 bg-emerald-600 text-white"
                                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                            }`}
                          >
                            {val} 词 / 天
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
                      <div className="text-xs text-slate-600">
                        按每天 <strong>{dailyNew}</strong> 个新词，学完「
                        {overview.active_wordbook.name}」剩余{" "}
                        <strong>{overview.active_wordbook.unseen_words}</strong>{" "}
                        词约需{" "}
                        <strong className="text-indigo-600">
                          {Math.ceil(
                            overview.active_wordbook.unseen_words / Math.max(1, dailyNew)
                          )}
                        </strong>{" "}
                        天。
                      </div>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={handleSavePlan}
                        className="rounded-xl bg-slate-900 px-5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                      >
                        {saving ? "保存中..." : "保存科学计划"}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
