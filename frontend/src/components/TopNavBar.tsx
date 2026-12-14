"use client";

import Image from "next/image";
import {useTeamNotices} from "./StudyTeam";
import {DeviceCache} from "./DeviceCache";
import brand from "@/lib/brand.json";
import React, { useState } from "react";
import {
  Activity,
  CircleUserRound,
  BookOpen,
  CalendarCheck2,
  CheckCircle2,
  Flame,
  Headphones,
  GraduationCap,
  PenLine,
  MessageCircle,
  Smartphone,
} from "lucide-react";
import type { ActiveModule, HealthStatus, TodayStats } from "@/lib/api";

interface TopNavBarProps {
  activeTab: ActiveModule;
  onSelectTab: (tab: ActiveModule) => void;
  stats: TodayStats | null;
  health: HealthStatus | null;
  mobilePreview?: boolean;
  onToggleMobilePreview?: () => void;
  desktopTools?: React.ReactNode;
  windowButtons?: React.ReactNode;
}

function formatMinutes(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  return `${mins}m`;
}

export default function TopNavBar({
  activeTab,
  onSelectTab,
  stats,
  health,
  mobilePreview = false,
  onToggleMobilePreview,
  desktopTools,windowButtons,
}: TopNavBarProps) {
  const invites=useTeamNotices();
  const [showStatusPopover, setShowStatusPopover] = useState(false);
  const [route,routeLabel]=React.useState("自主学习");
  React.useEffect(()=>{
    routeLabel(location.origin==="http://127.0.0.1:18135"?"本地运行":["127.0.0.1","localhost"].includes(location.hostname)?"本机直连":desktopTools?"公网连接":"自主学习");
  },[!!desktopTools]);

  const vocabSec = stats?.vocab_seconds ?? 0;
  const listeningSec = stats?.listening_seconds ?? 0;
  const speakingSec = stats?.speaking_seconds ?? 0;
  const vocabGoal = stats?.vocab_goal_seconds ?? 600;
  const listeningGoal = stats?.listening_goal_seconds ?? 900;
  const speakingGoal = stats?.speaking_goal_seconds ?? 600;

  const totalSec = Math.min(vocabSec,vocabGoal) + Math.min(listeningSec,listeningGoal) + Math.min(speakingSec,speakingGoal);
  const totalGoal = vocabGoal + listeningGoal + speakingGoal;
  const totalPct = Math.min(100, Math.floor((totalSec / totalGoal) * 100));

  const tabs: Array<{
    id: ActiveModule;
    label: string;
    icon: React.ReactNode;
    accent: string;
  }> = [
    {
      id: "course",
      label: "英语跟学",
      icon: <GraduationCap className="h-4 w-4 shrink-0" />,
      accent: "text-indigo-700 bg-white border-indigo-200 shadow-sm",
    },
    {
      id: "vocab",
      label: "背词打字",
      icon: <BookOpen className="h-4 w-4 shrink-0" />,
      accent: "text-indigo-600 bg-white border-indigo-200 shadow-sm",
    },
    {
      id:"dictation", label:"英语听写", icon:<PenLine size={16}/>,
      accent:"text-teal-800 bg-white border-teal-300 shadow-sm"
    },
    {
      id: "listening",
      label: "语境精听",
      icon: <Headphones className="h-4 w-4 shrink-0" />,
      accent: "text-emerald-600 bg-white border-emerald-200 shadow-sm",
    },
    {
      id: "speaking",
      label: "AI 外教",
      icon: <MessageCircle className="h-4 w-4 shrink-0" />,
      accent: "text-amber-600 bg-white border-amber-200 shadow-sm",
    },
    {
      id: "checkin",
      label: "打卡组队",
      icon: <CalendarCheck2 className="h-4 w-4 shrink-0" />,
      accent: "text-rose-600 bg-white border-rose-200 shadow-sm",
    },
  ];

  const segments = [
    {
      label: "背词",
      sec: vocabSec,
      goal: vocabGoal,
      barColor: "bg-indigo-500",
      done: vocabSec >= vocabGoal,
    },
    {
      label: "精听",
      sec: listeningSec,
      goal: listeningGoal,
      barColor: "bg-emerald-500",
      done: listeningSec >= listeningGoal,
    },
    {
      label: "口语",
      sec: speakingSec,
      goal: speakingGoal,
      barColor: "bg-amber-500",
      done: speakingSec >= speakingGoal,
    },
  ];

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-md">
      {/* Row 1: Brand + Desktop Navigation Tabs + Mobile Preview + Streak Pill + Engine Status */}
      <div
        className={`web-title-row mx-auto flex max-w-7xl items-center justify-between gap-2 ${
          mobilePreview ? "px-3 py-1.5" : "px-3 py-2 sm:px-6"
        }`}
      >
        <div className="web-brand flex shrink-0 items-center gap-2">
          <Image src={brand.icon} width={32} height={32} alt="" unoptimized className="shrink-0" />
          <div className="flex items-center gap-1.5 whitespace-nowrap">
            <span className="text-sm font-bold tracking-tight text-slate-900 max-[350px]:text-xs">
              {brand.name}
            </span>
            {!mobilePreview && (
              <span className="hidden rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 xl:inline">
                {route}
              </span>
            )}
          </div>
        </div>

        {/* Desktop horizontal nav tabs (hidden on mobile & inside 390px mobile preview) */}
        {!mobilePreview && (
          <nav className="hidden items-center gap-1 rounded-xl bg-slate-100 p-1 lg:flex">
            {tabs.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  aria-current={active ? "page" : undefined}
                  type="button"
                  onClick={() => onSelectTab(tab.id)}
                  className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2 xl:px-3 py-1.5 text-xs font-medium transition-all ${
                    active
                      ? tab.accent
                      : "border-transparent text-slate-600 hover:bg-white/60 hover:text-slate-900"
                  }`}
                >
                  {tab.icon}
                  <span className="relative">{tab.label}
                    {tab.id==="checkin"&&invites>0&&<span aria-label={"收到 "+invites+" 个组队邀请"} className="absolute -right-1.5 -top-1 block h-2 w-2 rounded-full bg-rose-500"/>}
                  </span>
                </button>
              );
            })}
          </nav>
        )}

        <div className="web-tools flex shrink-0 items-center gap-1.5 sm:gap-2">
          {desktopTools}
          <a href="/_eg/account" title="账号设置、找回邮箱与退出" aria-label="账号设置" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-600 hover:bg-indigo-50 hover:text-indigo-700">
            <CircleUserRound size={18}/>
          </a>
          {onToggleMobilePreview && !mobilePreview && (
            <button
              type="button"
              onClick={onToggleMobilePreview}
              title="切换手机端浏览窗口 (390px)"
              className="hidden items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 xl:flex"
            >
              <Smartphone className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
              手机版窗口
            </button>
          )}

          <button
            type="button"
            onClick={() => onSelectTab("checkin")}
            title={invites?"有新的组队邀请":"打开打卡记录、学习日历和小队"}
            className={`flex items-center gap-1 whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
              stats?.checked_in
                ? "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                : "border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
            }`}
          >
            <Flame className="h-3.5 w-3.5 shrink-0" />
            <span>
              {stats?.checked_in ? "已打卡" : "打卡"} · {stats?.current_streak ?? 0}天
            </span>
          </button>

          <div className="relative">
            <button
              type="button"
              onClick={() => setShowStatusPopover((v) => !v)}
              title="查看本地 AI 引擎状态"
              className="flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-600 hover:bg-slate-50"
            >
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${
                  health?.db === "ok"
                    ? health.llm.reachable
                      ? "bg-emerald-500"
                      : "bg-amber-400"
                    : "bg-rose-500"
                }`}
              />
              <Activity className="h-3.5 w-3.5 shrink-0" />
            </button>

            {showStatusPopover && (
              <div className="absolute right-0 mt-2 w-72 rounded-xl border border-slate-200 bg-white p-3.5 text-xs shadow-lg">
                <div className="mb-2 flex items-center justify-between font-semibold text-slate-800">
                  <span>本地引擎状态</span>
                  <button
                    type="button"
                    onClick={() => setShowStatusPopover(false)}
                    className="text-slate-400 hover:text-slate-600"
                  >
                    关闭
                  </button>
                </div>
                {health ? (
                  <div className="space-y-1.5 text-slate-600">
                    <div className="flex justify-between">
                      <span>SQLite 词库</span>
                      <span className="font-medium text-slate-900">
                        {health.db} ({health.word_count} 词)
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span>ASR (Whisper)</span>
                      <span className="font-medium text-slate-900">
                        {health.asr.model_name} · {health.asr.active_device}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span>TTS 引擎</span>
                      <span className="font-medium text-slate-900">
                        {health.tts.active_engine}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span>LLM ({health.llm.model})</span>
                      <span
                        className={`font-medium ${
                          health.llm.reachable
                            ? "text-emerald-600"
                            : "text-amber-600"
                        }`}
                      >
                        {health.llm.reachable ? "已连接" : "暂不可用，请检查模型服务"}
                      </span>
                    </div>
                  </div>
                ) : (
                  <p className="text-slate-500">正在检测后端服务...</p>
                )}
                {!desktopTools&&!mobilePreview&&<DeviceCache/>}
                {!desktopTools&&!mobilePreview&&<a className="mt-3 block text-indigo-700" href="/ios">添加到 iPhone / iPad 主屏幕</a>}
                {!mobilePreview&&<a href="#updates" onClick={()=>setShowStatusPopover(false)}
                 className="mt-3 block border-t border-slate-100 pt-2 font-semibold text-indigo-700">客户端更新与下载</a>}
              </div>
            )}
          </div>
          {windowButtons}
        </div>
      </div>

      {/* Row 2: Daily 35m Closed-Loop Progress Strip */}
      <div className="border-t border-slate-100 bg-slate-50/80">
        <div
          className={`mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 py-1 ${
            mobilePreview ? "px-3" : "px-3 sm:gap-4 sm:px-6"
          }`}
        >
          <div className="shrink-0 whitespace-nowrap text-[10px] font-medium text-slate-600 sm:text-[11px]">
            今日练习：
            <strong className="ml-1 text-slate-900">
              {formatMinutes(totalSec)} / 35m ({totalPct}%)
            </strong>
          </div>

          <div className="flex min-w-[220px] max-w-2xl flex-1 items-center gap-2.5 sm:gap-4">
            {segments.map((seg) => {
              const pct = Math.min(100, Math.round((seg.sec / seg.goal) * 100));
              return (
                <div key={seg.label} className="flex flex-1 items-center gap-1.5 sm:gap-2">
                  <span className="flex shrink-0 items-center gap-0.5 whitespace-nowrap text-[10px] font-medium text-slate-600 sm:text-[11px]">
                    {seg.done && (
                      <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-500" />
                    )}
                    {seg.label}
                  </span>
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-200/80">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${seg.barColor}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <span className="hidden shrink-0 whitespace-nowrap text-[10px] tabular-nums text-slate-600 sm:inline sm:text-[11px]">
                    {formatMinutes(seg.sec)}/{formatMinutes(seg.goal)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </header>
  );
}
