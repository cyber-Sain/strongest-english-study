"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  BookOpen,
  CalendarCheck2,
  Headphones,
  GraduationCap,
  PenLine,
  MessageCircle,
  Monitor,
  Smartphone,
} from "lucide-react";
import {checkAccount} from "@/lib/account";
import CourseWorkspace from "./course/CourseWorkspace";
import {DesktopShell} from "./desktop/DesktopShell";
import {UpdateCenter,useUpdates} from "./desktop/Updates";
import {useClientCache} from "@/components/DeviceCache";
import TopNavBar from "@/components/TopNavBar";
import VocabTab from "@/components/VocabTab";
import ListeningTab from "@/components/ListeningTab";
import SpeakingTab from "@/components/SpeakingTab";
import CheckInTab from "@/components/CheckInTab";
import {CheckinWorkspace} from "@/components/StudyTeam";
import {
  api,
  type ActiveModule,
  type HealthStatus,
  type TodayStats,
} from "@/lib/api";

const MOBILE_TABS: Array<{
  id: ActiveModule;
  label: string;
  icon: (active: boolean) => React.ReactNode;
  activeText: string;
}> = [
  {
    id: "course",
    label: "跟学",
    icon: a => <GraduationCap className={`h-5 w-5 ${a?"text-indigo-700":""}`}/>,
    activeText: "text-indigo-700",
  },
  {
    id: "vocab",
    label: "背词",
    icon: (a) => <BookOpen className={`h-5 w-5 ${a ? "text-indigo-600" : ""}`} />,
    activeText: "text-indigo-600",
  },
  {
    id: "dictation",
    label: "听写",
    icon: a=><PenLine className={a?"h-5 w-5 text-teal-700":"h-5 w-5"}/>,
    activeText:"text-teal-800"
  },
  {
    id: "listening",
    label: "精听",
    icon: (a) => <Headphones className={`h-5 w-5 ${a ? "text-emerald-600" : ""}`} />,
    activeText: "text-emerald-600",
  },
  {
    id: "speaking",
    label: "外教",
    icon: (a) => <MessageCircle className={`h-5 w-5 ${a ? "text-amber-600" : ""}`} />,
    activeText: "text-amber-600",
  },
  {
    id: "checkin",
    label: "打卡组队",
    icon: (a) => <CalendarCheck2 className={`h-5 w-5 ${a ? "text-rose-600" : ""}`} />,
    activeText: "text-rose-600",
  },
];

export default function HomePage() {
  useClientCache();
  const [desktop,setDesktop]=useState(false);
  useEffect(()=>{
    const timer=window.setInterval(checkAccount,4000);
    window.addEventListener("pageshow",checkAccount);
    window.addEventListener("focus",checkAccount);
    return ()=>{
      window.clearInterval(timer);
      window.removeEventListener("pageshow",checkAccount);
      window.removeEventListener("focus",checkAccount);
    };
  },[]);
  const updates=useUpdates();
  React.useLayoutEffect(()=>{setDesktop(navigator.userAgent.includes("SainStudyDesktop/")||location.origin==="http://127.0.0.1:18135")},[]);
  const [activeTab, setActiveTab] = useState<ActiveModule>("course");
  const [stats, setStats] = useState<TodayStats | null>(null);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [healthChecked, setHealthChecked] = useState(false);
  const [mobilePreview, setMobilePreview] = useState(false);
  const [view,setView]=useState<"core"|"due">("core");
  const [listeningId, setListeningId] = useState<number>();
  const [pendingSpeakingMediaId, setPendingSpeakingMediaId] = useState<number | null>(null);
  const selectTab=useCallback((tab:ActiveModule)=>{
    setView("core");
    if(tab==="listening")setListeningId(undefined);
    setActiveTab(tab);
  },[]);
  useEffect(()=>{
    if (window.location.hash==="#team")setActiveTab("checkin");
    else if (window.location.pathname==="/dictation" || window.location.hash==="#dictation") setActiveTab("dictation");
  },[]);

  const refreshStats = useCallback(async () => {
    try {
      const s = await api.getTodayStats();
      setStats(s);
    } catch {
      // backend might be unreachable
    }
  }, []);

  const refreshHealth = useCallback(async () => {
    try {
      const h = await api.getHealth();
      setHealth(h);
    } catch {
      setHealth(null);
    } finally {
      setHealthChecked(true);
    }
  }, []);

  useEffect(() => {
    refreshHealth();
    const resume=()=>{if(!document.hidden)void refreshStats()};
    window.addEventListener("focus",resume);
    document.addEventListener("visibilitychange",resume);
    return ()=>{window.removeEventListener("focus",resume);document.removeEventListener("visibilitychange",resume)};
  }, [refreshStats, refreshHealth]);

  // Health checks must not hold up study time or keep polling a hidden page.
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible" && document.hasFocus()) refreshHealth();
    }, 180000);
    return () => clearInterval(timer);
  }, [refreshHealth]);

  useEffect(() => {
    if (activeTab === "checkin") return;
    const moduleName = activeTab==="dictation" || activeTab==="course"?"listening":activeTab;
    let last = performance.now();
    let lastAction = activeTab==="course"?-100000:last;
    let elapsed = 0;
    let active = document.hasFocus() && !document.hidden;
    let live = true;
    const tick = (flush = false) => {
      const now = performance.now();
      const playing = Array.from(document.querySelectorAll("audio, video")).some(el => !(el as HTMLMediaElement).paused);
      if (active && (now - lastAction < 90000 || playing || document.querySelector("[data-recording=true]"))) {
        elapsed += Math.min(now - last, 16000);
      }
      last = now;
      const seconds = Math.floor(elapsed / 1000);
      if (seconds >= 15 || (flush && seconds > 0)) {
        elapsed -= seconds * 1000;
        api.postHeartbeat(moduleName, seconds).then(s => { if (live) setStats(s); }).catch(() => {});
      }
    };
    const interact = (e?:Event) => { if(activeTab!=="course" || (e?.target as HTMLElement|null)?.closest?.(".nc-audio,.nc-lines")) lastAction = performance.now(); };
    const toggle = () => {
      tick(true);
      active = document.hasFocus() && !document.hidden;
      if (active) interact();
    };
    const timer = setInterval(() => tick(), 5000);
    const events = ["keydown","pointerdown","wheel","touchstart"];
    events.forEach(k=>window.addEventListener(k, interact, {passive:true}));
    window.addEventListener("focus",toggle);
    window.addEventListener("blur",toggle);
    document.addEventListener("visibilitychange",toggle);
    return () => {
      live = false;
      clearInterval(timer);
      events.forEach(k=>window.removeEventListener(k,interact));
      window.removeEventListener("focus",toggle);
      window.removeEventListener("blur",toggle);
      document.removeEventListener("visibilitychange",toggle);
      tick(true);
    };
  }, [activeTab]);

  useEffect(() => {
    void refreshStats();
    window.scrollTo({ top: 0 });
    document.querySelector("main")?.scrollTo({ top: 0 });
  }, [activeTab,refreshStats]);

  const speakFromLesson = (id: number) => {
    setPendingSpeakingMediaId(id);
    setActiveTab("speaking");
  };
  const clearSpeakingRequest = useCallback(() => setPendingSpeakingMediaId(null), []);
  const offlineBanner = healthChecked && health === null && (
    <div className="border-b border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 sm:px-6">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-2">
        <span className="flex items-center gap-2 font-medium">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
          <span>后端服务未连接，请检查服务端进程是否启动。</span>
        </span>
        <button
          type="button"
          onClick={refreshHealth}
          className="shrink-0 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-medium text-amber-800 hover:bg-amber-100"
        >
          重新检测
        </button>
      </div>
    </div>
  );

  const mainContent = (
    <>
      {(activeTab==="course"||activeTab==="dictation")&&<CourseWorkspace compact={mobilePreview}
         dictation={activeTab==="dictation"} openTab={selectTab}
         more={(id,speak)=>{if(speak)speakFromLesson(id);else{setListeningId(id);setActiveTab("listening")}}} />}
      {activeTab==="vocab"&&<VocabTab onStatsChange={refreshStats} compactMobile={mobilePreview}
        initialScope={view} onBack={()=>selectTab("course")} />}
      {activeTab === "listening" && (
        <ListeningTab
          onStatsChange={refreshStats}
          initialMediaId={listeningId}
          onLessonChange={setListeningId}
          onPracticeInSpeaking={speakFromLesson}
          compactMobile={mobilePreview}
        />
      )}
      {activeTab === "speaking" && (
        <SpeakingTab
          onStatsChange={refreshStats}
          compactMobile={mobilePreview}
          pendingMediaId={pendingSpeakingMediaId}
          onPendingMediaHandled={clearSpeakingRequest}
        />
      )}
      {activeTab === "checkin" && (
        <CheckinWorkspace>
          <div className="mx-auto mb-3 flex max-w-6xl flex-wrap items-center justify-between gap-3 rounded-xl bg-indigo-50 p-4 text-sm text-indigo-950">
            <span>{stats?.checked_in ? "已打卡。回到学习计划查看下一次任务。" : "复盘 · 记录一句你能脱稿说出的英文和一处还需巩固的表达，再打卡。"}</span>
            <button onClick={()=>selectTab("course")} className="font-semibold text-indigo-700">返回英语跟学</button>
          </div>
          <CheckInTab onStatsChange={refreshStats} compactMobile={mobilePreview} />
        </CheckinWorkspace>
      )}
    </>
  );

  if(desktop) return <DesktopShell active={activeTab} select={selectTab} stats={stats} updates={updates}
    health={health} checked={healthChecked} recheck={refreshHealth}>{mainContent}</DesktopShell>;

  if (mobilePreview) {
    return (
      <div className="min-h-screen bg-slate-200/80 px-3 py-4">
        {/* Desktop Mobile-Preview Top Control Bar */}
        <div className="mx-auto mb-3 flex w-[390px] max-w-full items-center justify-between rounded-2xl border border-slate-300 bg-white px-4 py-2 text-xs shadow-sm">
          <span className="flex items-center gap-1.5 font-semibold text-slate-700">
            <Smartphone className="h-3.5 w-3.5 text-indigo-600" />
            <span>手机端浏览窗口 (390px)</span>
          </span>
          <button
            type="button"
            onClick={() => setMobilePreview(false)}
            className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-800"
          >
            <Monitor className="h-3 w-3" />
            <span>返回桌面端</span>
          </button>
        </div>

        {/* Simulated Mobile Phone Viewport Frame */}
        <div className="mx-auto flex h-[800px] w-[390px] max-w-full flex-col overflow-hidden rounded-[2.2rem] border-[6px] border-slate-900 bg-slate-50 shadow-2xl">
          <TopNavBar
            activeTab={activeTab}
            onSelectTab={selectTab}
            stats={stats}
            health={health}
            mobilePreview
            onToggleMobilePreview={() => setMobilePreview(false)}
          />
          {offlineBanner}

          <main className="flex-1 overflow-y-auto px-3 py-4">{mainContent}</main>

          {/* Bottom Mobile Tab Bar inside Preview Frame */}
          <nav className="grid grid-cols-6 border-t border-slate-200 bg-white/95 px-1 py-1.5 backdrop-blur-md">
            {MOBILE_TABS.map((t) => {
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-current={active ? "page" : undefined}
                    onClick={() => selectTab(t.id)}
                  className={`flex flex-col items-center justify-center gap-0.5 rounded-xl py-1 text-[11px] font-medium transition-colors ${
                    active ? `${t.activeText} font-semibold` : "text-slate-500"
                  }`}
                >
                  {t.icon(active)}
                  <span>{t.label}</span>
                </button>
              );
            })}
          </nav>
        </div>
      </div>
    );
  }

  return (
    <div className="study-web flex min-h-screen flex-col bg-slate-50 pb-20 lg:pb-0">
      {updates.open&&<UpdateCenter updates={updates}/>}
      <TopNavBar
        activeTab={activeTab}
        onSelectTab={selectTab}
        stats={stats}
        health={health}
        mobilePreview={false}
        onToggleMobilePreview={() => setMobilePreview(true)}
      />

      {offlineBanner}

      {updates.web&&<button onClick={updates.show} className="bg-indigo-50 text-indigo-800 px-3 py-2 text-sm">有新版学习界面，点此查看</button>}
      <main className="flex-1 px-3 py-3 sm:px-6 sm:py-3.5">{mainContent}</main>

      {/* Native-style Fixed Bottom Navigation Bar for Real Mobile Viewports (< md) */}
      <nav
        aria-label="移动端主导航"
        className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-6 border-t border-slate-200 bg-white/95 px-1 pt-1.5 pb-[max(0.45rem,env(safe-area-inset-bottom))] backdrop-blur-md lg:hidden"
      >
        {MOBILE_TABS.map((t) => {
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              aria-current={active ? "page" : undefined}
                    onClick={() => selectTab(t.id)}
              className={`flex flex-col items-center justify-center gap-0.5 rounded-xl py-1 text-[11px] font-medium transition-colors ${
                active ? `${t.activeText} font-semibold` : "text-slate-500"
              }`}
            >
              {t.icon(active)}
              <span>{t.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
