"use client";
import React,{useCallback,useEffect,useRef,useState} from "react";
import {Check,Clock,ExternalLink,Layers3,RotateCcw,Search} from "lucide-react";
import {type ActiveModule} from "@/lib/api";
import {calendar,defaults,getStage,goals,lessonName,request,type Change,type Home,type Lesson,type Row,type Screen,type State} from "./nce";
import {LessonStudio} from "./LessonStudio";
import {CoursePicker,useDesktop} from "../desktop/DesktopShell";
import {Exam,Dictation} from "./Practice";
import "./nce.css";

type Props={compact:boolean;dictation:boolean;openTab:(t:ActiveModule)=>void;more:(id:number,speak:boolean)=>void};
const screens:Screen[]=["今日学习","本月计划","复习","阶段测试","拓展"];
function Overview({home,select,change,test,begin}:{home:Home;select:(key:string)=>void;change:Change;test:(stage:string)=>void;begin:()=>void}){
 const s=home.state;
 const plan=calendar(home);
 const [month,setMonth]=useState(s.today.slice(0,7));
 const choices=Array.from(new Set([s.today.slice(0,7),...s.days.map(d=>d.day.slice(0,7)),...plan.days.map(d=>d.day.slice(0,7))])).sort();
 const actual=choices.includes(month)?month:s.today.slice(0,7);
 const ahead=plan.days.filter(d=>d.day.startsWith(actual));
 const months=s.days.filter(d=>d.day.startsWith(actual));
 const recent=Array.from(new Set(months.map(m=>m.day))).sort();
 const sessions=new Set(months.filter(d=>["complete","phase","test","review","dictation"].includes(d.action)).map(d=>d.day));
 const completed=months.filter(d=>d.action==="complete").length;
 return <div className="space-y-4">
   <div className="nc-head"><h1>{actual.replace("-"," 年 ")} 月学习计划</h1>
     <select className="nc-select" aria-label="计划月份" value={actual} onChange={e=>setMonth(e.target.value)}>
       {choices.map(k=><option key={k}>{k}</option>)}
     </select>
     <select className="nc-select" aria-label="每周新课天数" value={s.weekly} onChange={e=>change("pace",s.current,e.target.value)}>
      {[4,5,6].map(n=><option key={n} value={n}>每周 {n} 天新课</option>)}
     </select>
   </div>
   <section className="nc-card space-y-3">
    <h2>本月已记录 {sessions.size} 天 · 完成 {completed} 课</h2>
    <p>所选月份待学 {ahead.filter(d=>d.key).length} 个新课或测验日。{plan.finish?"照目前的节奏，预计 "+plan.finish+" 学完余下任务。":"已排完课表，保留滚动复习。"}</p>
    <p className="nc-hint">每个学习段安排一天。周一开始排新课，余下时间复习，周日补缺或休息。通过或跳过后重新估算。</p>
    <button className="nc-primary" onClick={begin}>查看今天的任务</button>
    {recent.length>0&&<div className="nc-hint">实际记录　{recent.map(day=>day.slice(-2)+" 日 · "+months.filter(m=>m.day===day&&["complete","review","dictation","phase","test"].includes(m.action)).length+" 次").join("　")}</div>}
    <div className="nc-cal">{ahead.map(d=><button key={d.day} onClick={()=>d.key?(d.action.startsWith("阶段测试")?test(d.key):select(d.key)):begin()} className={d.day===s.today?"current":""}>
       <small>{d.label}</small><span>{d.action}</span></button>)}</div>
   </section>
   <section className="nc-card space-y-3"><h2>各册目标与阶段考核</h2>
    {home.books.map((b,i)=><div key={b.id} className="border-t border-slate-200 pt-3">
      <h3>{b.id} · {b.name}　{goals[i].name}</h3>
      <p>{goals[i].message} {goals[i].output} {goals[i].writing}</p>
      <div className="mt-2 flex flex-wrap gap-2">{home.stages.filter(g=>g.book===b.id).map(g=><button className="nc-btn" key={g.id} onClick={()=>test(g.id)}>{s.tests.some(t=>t.stage===g.id&&t.passed)?"✓ ":""}{g.number} · {g.title}</button>)}</div>
    </div>)}
   </section>
 </div>
}
const extras=[
 ["基础 · 先听日常寒暄","British Council · Meeting new people","https://learnenglish.britishcouncil.org/free-resources/speaking/a1/meeting-new-people","听两个人怎样介绍自己，再换名字和职业复述一遍。"],
 ["进阶 · 英剧片段","All Creatures Great and Small","https://www.pbs.org/wgbh/masterpiece/clips/all-creatures-great-and-small-official-trailer/","先盲听 30 秒，列出人物和地点，再用过去时复述。"],
 ["拓展 · 电影预告","The Devil Wears Prada 2","https://www.20thcenturystudios.com/movies/the-devil-wears-prada-2","找一句职场回应，分别改成自然的口语和礼貌的工作邮件。"],
 ["挑战 · 英剧对白","The Crown","https://www.netflix.com/title/80025678","挑一段有异议的对话。概括人物立场，再用更委婉的语气重说。"],
 ["挑战 · 观点表达","British Council · B2 speaking","https://learnenglish.britishcouncil.org/free-resources/speaking/b2","记录提出异议的句式，换成你自己的立场回答。"]
];
export default function CourseWorkspace({compact,dictation,openTab,more}:Props){
 const [home,setHome]=useState<Home|null>(null),[lesson,save]=useState<Lesson|null>(null);
 const [webTab,showWeb]=useState<Screen>("今日学习"),[testId,setTest]=useState("");
 const desk=useDesktop();
 const tab=desk?.screen??webTab,show=desk?.show??showWeb;
 const update=desk?.update;
 useEffect(()=>{if(home)update?.(home)},[home,update]);
 const [error,setError]=useState(""),[notice,notify]=useState(""),[busy,setBusy]=useState(false);
 const [book,pick]=useState(1),[search,query]=useState(""),[open,expand]=useState(false);
 const [reviewing,setReview]=useState(false);
 const seq=useRef(0),lock=useRef(false),catalogReady=useRef(false);
 const reload=useCallback(()=>{
   catalogReady.current=false;
   setError("");
   const v=++seq.current;
   request<Home>("home").then(h=>{
    if(seq.current!==v)return;
    catalogReady.current=true;
    setHome(h);pick(Number(h.state.current[0]));setError("");
   }).catch(e=>{if(seq.current===v)setError(e.message)})
 },[]);
 useEffect(()=>{reload();return ()=>{catalogReady.current=false;seq.current++}},[reload]);
 const refresh=useCallback(()=>{
   // A focus event during sign-in must not supersede the initial catalog request.
   if(!catalogReady.current||lock.current)return;
   const v=++seq.current;
   request<State>("state").then(s=>{if(seq.current===v)setHome(h=>h?{...h,state:s}:h)}).catch(e=>{if(seq.current===v)setError(e.message)})
 },[]);
 useEffect(()=>{
   const t=setInterval(()=>{if(!document.hidden)refresh()},60000);
   window.addEventListener("focus",refresh);
   return ()=>{clearInterval(t);window.removeEventListener("focus",refresh)}
 },[refresh]);
 const current=home?.state.current;
 useEffect(()=>{
    if(!current)return;
    let live=true;save(null);
    request<Lesson>("lesson/"+current).then(l=>{if(live)save(l)}).catch(e=>{if(live)setError(e.message)});
    return ()=>{live=false}
 },[current]);
 useEffect(()=>{if(!desk)showWeb("今日学习");expand(false)},[dictation]);
 const change:Change=async(action,key=current||"1-001",value="",phase=0)=>{
   if(lock.current)return false;
   lock.current=true;setBusy(true);setError("");notify("");seq.current++;
   try{
     const state=await request<State>("change",{action,key,value,phase});
     setHome(h=>h?{...h,state}:h);
     if(["select","start","skip","next","restore"].includes(action)){
       pick(Number(state.current[0]));show("今日学习");expand(false);query("");
       window.scrollTo(0,0);desk?.scroll()
     }
     if(action==="skip"||action==="start")notify(action==="skip"?"已跳过。随时可恢复，不计入完成数。":"已定位到这课。前面的未完成课程已标为跳过。")
     if(action==="again"||action==="review")notify(action==="again"?"已安排明天复习。":"复习已记录。提前练习不会推迟原定复习日。")
     if(action==="finish"){notify("本段学习已保存。请到打卡页记录今天的收获。");window.scrollTo(0,0)}
     if(action==="undo")notify("已撤回最近一次跳过。")
     return true;
   }catch(e){setError((e as Error).message);return false}
   finally{setBusy(false);lock.current=false}
 };
 function select(key:string,review=false){setReview(review);void change("select",key)}
 function test(id:string){setTest(id);show("阶段测试");expand(false);window.scrollTo(0,0)}
 if(!home)return <div className="nce nc-card">{error||"读取本机教材…"} {error&&(error.includes("登录已过期")?<a href="/">重新登录</a>:<button onClick={reload}>重试</button>)}</div>;
 const s=home.state;
 const flat=home.books.flatMap(b=>b.lessons);
 if(!flat.length)return <div className="nce nc-card space-y-4">
   <h1>接入自己的英语教材</h1>
   <p>自习室已准备好。管理员导入课文、词表和音频后，这里将显示每日学习计划。</p>
   <div className="nc-msg">在项目目录执行 <code>python tools/course.py init</code> 生成空白模板，填写后执行 <code>python tools/course.py build</code>，再重启服务。</div>
   <div className="flex flex-wrap gap-3"><a className="nc-primary" href="https://github.com/cyber-Sain/strongest-english-study/blob/main/docs/COURSE.md" target="_blank" rel="noreferrer">教材接入指南</a>
   <button className="nc-btn" onClick={reload}>重新读取教材</button>
   <button className="nc-btn" onClick={()=>openTab("checkin")}>打卡与组队</button></div></div>;
 const active=flat.find(r=>r.id===s.current) || flat[0];
 const b=home.books[book-1];
 const rows=search?flat.filter(r=>(r.title+" "+r.zh+" "+r.focus+" "+r.core.join(" ")+" "+r.id).toLowerCase().includes(search.toLowerCase())||String(r.number)===search):b.lessons;
 const p=(r:Row)=>s.progress[r.id]||defaults;
 const completed=flat.filter(r=>p(r).status==="completed"),skipped=flat.filter(r=>p(r).status==="skipped");
 const due=completed.filter(r=>(p(r).due||"")<=s.today);
 const plans=calendar(home);
 const stage=home.stages.find(g=>g.id===testId) || home.stages.find(g=>g.id===getStage(active))!;
 const compactMode=compact?" nce-compact":"";
 const mark=s.days.some(d=>d.day===s.today&&["phase","complete","test"].includes(d.action));
 return <div className={"nce"+compactMode}>
   {desk?.catalog&&<CoursePicker home={home} busy={busy} choose={key=>{
     if(key!==s.current)select(key);
     else {show("今日学习");desk.scroll()}
   }}/>}
   <div className="nc-head mb-3">
     <div className="flex flex-wrap items-center gap-3"><strong className="text-lg">我的课程</strong>
     <span className="nc-hint">已完成 {completed.length} / {flat.length} 课　跳过 {skipped.length} 课</span></div>
     <button className="nc-btn nc-picker" onClick={()=>desk?desk.setCatalog("all"):expand(!open)}>{open?"收起选课":"选课"}</button>
     {!dictation&&<div className="nc-tabs">{screens.map(v=><button key={v} aria-pressed={tab===v} onClick={()=>{show(v);expand(false);if(v==="阶段测试")setTest("")}}>{v}{v==="复习"&&due.length?" "+due.length:""}</button>)}</div>}
   </div>
   {(notice||error)&&<div role="status" className="nc-msg mb-3">{error||notice} {s.lastBatch&&<button className="underline" onClick={()=>change("undo")}>撤销上次跳过</button>} {error&&<button className="underline" onClick={()=>{save(null);setHome(null);reload()}}>重新载入</button>}</div>}
   <div className="nc-layout">
     <aside className={"nc-rail nc-card "+(open?"expanded":"")}>
        <div className="nc-head"><h2><Layers3 size={16}/>选课</h2>
        {desk&&<button className="sd-text" onClick={()=>desk.setCatalog("all")} title="全册搜索、收藏与最近学习">全部课程</button>}</div>
        <div className="nc-books">{home.books.map(v=><button key={v.id} aria-pressed={v.id===book&&!search} onClick={()=>{pick(v.id);query("")}}>第{"一二三四"[v.id-1]}册</button>)}</div>
        <div className="nc-head"><strong>{b.name}</strong><span className="nc-hint">{b.lessons.filter(r=>p(r).status==="completed").length} / {b.lessons.length} 课</span></div>
        <progress max={b.lessons.length} value={b.lessons.filter(r=>p(r).status==="completed").length}/>
        <p className="nc-hint">{goals[book-1].message}</p>
        <label className="nc-find"><Search size={16}/><input type="search" value={search} placeholder="课号、标题或重点词" onChange={e=>query(e.target.value)}/></label>
        <select disabled={busy} aria-label="快速跳到课号" className="nc-select w-full" value={active.book===book?active.id:""} onChange={e=>{if(e.target.value)select(e.target.value)}}>
          <option value="" disabled>快速跳到本册某一课</option>
          {b.lessons.map(r=><option key={r.id} value={r.id}>{r.number} · {r.title}</option>)}
        </select>
        <div className="nc-list">{rows.length===0&&<p>没有匹配，试试课号。</p>}{rows.map(r=>
         <button key={r.id} type="button" disabled={busy} title={r.zh} aria-current={active.id===r.id?"page":undefined} onClick={()=>select(r.id)}>
           <small>{search?r.book+".":""}{r.number}</small><span>{r.title}</span>
           {p(r).status==="skipped"?<small>跳过</small>:p(r).status==="completed"?<Check size={14}/>:p(r).status==="learning"?<Clock size={14}/>:null}
         </button>)}</div>
     </aside>
     <div className="min-w-0 space-y-4">
      {!dictation&&tab==="今日学习"&&<>
        {(due.length>0||plans.dueTest.length>0||mark||!plans.days[0]?.key)&&<div className="nc-head nc-msg">
          <span>{mark?"今天已有学习记录。":plans.days[0]?.key?"先巩固，再学新课。":plans.days[0]?.action} {due.length?`到期 ${due.length} 课`:""}</span>
          {due.length>0&&<button className="underline" onClick={()=>show("复习")}>先复习</button>}
          {plans.dueTest.length>0&&<button className="nc-btn" onClick={()=>test(plans.dueTest[0].id)}>阶段验收 · {plans.dueTest[0].title}</button>}
          {mark&&<button className="underline" onClick={()=>openTab("checkin")}>去打卡</button>}
        </div>}
        {lesson&&lesson.id===current?<LessonStudio key={lesson.id+"-"+(s.progress[lesson.id]?.phase||0)} l={lesson} home={home} change={change} openTab={openTab} more={more} review={reviewing} busy={busy} select={select}/>:<p>读取课文…</p>}
      </>}
      {dictation&&lesson&&lesson.id===current&&<Dictation key={lesson.id} home={home} l={lesson} refresh={refresh} choose={select} back={()=>openTab("course")}/>}
      {!dictation&&tab==="本月计划"&&<Overview home={home} select={select} test={test} change={change} begin={()=>show("今日学习")}/>}
      {!dictation&&tab==="阶段测试"&&<Exam key={stage.id} home={home} stage={stage} switchStage={test} refresh={refresh} choose={select}/>}
      {!dictation&&tab==="复习"&&<div className="space-y-4">
       <div className="nc-head"><h1>复习安排</h1><button className="nc-primary" onClick={()=>openTab("dictation")}>听写错题 · {s.wrong.length}</button></div>
       <section className="nc-card space-y-3"><h2><RotateCcw size={16}/>到期复习 · {due.length}</h2>
         <p>初次完成后第 1 天复习，后续间隔为 6、14、30 天。还不熟的课次日再练。</p>
         {!due.length&&<p className="nc-hint">今天没有到期课，可以自选任意一课重听。</p>}
         {due.map(l=><button key={l.id} className="nc-option" onClick={()=>select(l.id,true)}>{lessonName(l)} · {l.title}　{p(l).due}</button>)}
       </section>
       <section className="nc-card"><h2>提前复习 · 已完成 {completed.length}</h2>{completed.filter(l=>!due.includes(l)).map(l=><button className="nc-option mt-2" key={l.id} onClick={()=>select(l.id,true)}>{lessonName(l)} · {l.title}　下次 {p(l).due}</button>)}</section>
       <section className="nc-card space-y-3"><h2>已跳过 {skipped.length} 课</h2>
       {s.lastBatch&&<button className="nc-btn" onClick={()=>change("undo")}>撤销上次跳过</button>}
       {skipped.map(l=><button key={l.id} className="nc-option" onClick={()=>change("restore",l.id)}>恢复 · {lessonName(l)}　{l.title}</button>)}</section>
      </div>}
      {!dictation&&tab==="拓展"&&<div className="space-y-3">
       <h1>课外英语</h1><p>自选练习，不计入主线进度。只看一个片段就够了。部分平台需要订阅或有地区限制。</p>
       {extras.map(([tag,name,url,task])=><section className="nc-card space-y-2" key={url}><span className="nc-kicker">{tag}</span><h2>{name}</h2><p>{task}</p>
        <a className="nc-btn" target="_blank" rel="noreferrer" href={url}>打开官方页面 <ExternalLink size={14}/></a></section>)}
      </div>}
     </div>
   </div>
 </div>
}
