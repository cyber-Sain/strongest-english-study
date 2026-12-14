"use client";
import {personalStorage} from "@/lib/account";
import React,{createContext,useCallback,useContext,useEffect,useRef,useState} from "react";
import {AudioLines,Keyboard,Focus,Settings2,Search,X,Minus,Plus,Check,Network,ShieldCheck,LibraryBig,Bookmark,Square,Copy,Pin} from "lucide-react";
import TopNavBar from "@/components/TopNavBar";
import {DeviceCache} from "@/components/DeviceCache";
import {UpdateCenter,useUpdates,newer} from "./Updates";
import type {ActiveModule,HealthStatus,TodayStats} from "@/lib/api";
import type {Home,Screen,Row} from "../course/nce";

import "./desktop.css";

export const readPref=(key:string,fallback="")=>{
  try{return personalStorage.getItem("sain.desk."+key)??fallback}catch{return fallback}
};
export function remember(key:string,value:string) {
  try {personalStorage.setItem("sain.desk."+key,value);return true}catch{return false}
}
export const moduleOrder:ActiveModule[]=["course","vocab","dictation","listening","speaking","checkin"];
type Channel={postMessage:(message:string)=>void;addEventListener:(kind:string,cb:(e:MessageEvent)=>void)=>void;removeEventListener:(kind:string,cb:(e:MessageEvent)=>void)=>void};
function windowsChannel(){
  return (window as Window&{chrome?:{webview?:Channel}}).chrome?.webview;
}
function WindowButtons(){
  const [state,flags]=useState({max:false,pin:false,full:false});
  const send=(key:string)=>windowsChannel()?.postMessage("sain:"+key);
  useEffect(()=>{
    const bridge=windowsChannel();
    if(!bridge)return;
    const status=(e:MessageEvent)=>{if(e.data?.kind==="sain-window")flags(e.data)};
    bridge.addEventListener("message",status);
    send("ready");
    return ()=>bridge.removeEventListener("message",status);
  },[]);
  return <div className="sd-caption" role="group" aria-label="窗口控制">
    <button title={state.pin?"取消置顶 F8":"窗口置顶 F8"} aria-label="窗口置顶" aria-pressed={state.pin} onClick={()=>send("pin")}><Pin fill={state.pin?"currentColor":"none"}/></button>
    <button title="最小化" aria-label="最小化" onClick={()=>send("min")}><Minus/></button>
    <button title={state.full?"退出全屏":state.max?"还原":"最大化"} aria-label={state.max||state.full?"还原":"最大化"} onClick={()=>send("max")}>{state.max||state.full?<Copy/>:<Square/>}</button>
    <button title="关闭客户端" aria-label="关闭客户端" className="sd-close" onClick={()=>send("close")}><X/></button>
  </div>
}
type Catalog="all"|"saved"|"recent"|null;
type Studio={
  screen:Screen;show:(t:Screen)=>void;catalog:Catalog;setCatalog:(mode:Catalog)=>void;
  update:(h:Home)=>void;stars:string[];star:(id:string)=>void;recent:string[];
  following:boolean;fontSize:number;focus:boolean;scroll:()=>void;
};
export const DesktopContext=createContext<Studio|null>(null);
export function useDesktop(){return useContext(DesktopContext)}
function getIds(key:string):string[]{
  try{const data=JSON.parse(readPref(key,"[]"));return Array.isArray(data)?data.filter(x=>typeof x==="string"):[]}catch{return []}
}
export function Sheet({close,title,children}:{close:()=>void;title:string;children:React.ReactNode}){
 const ref=useRef<HTMLDialogElement>(null);
 useEffect(()=>{
  const d=ref.current!;
  d.showModal();
  return ()=>d.close();
 },[]);
 return <dialog ref={ref} aria-label={title} className="sd-dialog" onCancel={e=>{e.preventDefault();close()}}
   onClick={e=>{if(e.target===ref.current)close()}}>
   <section onKeyDown={e=>e.stopPropagation()}>
     <header><h2>{title}</h2><button className="sd-icon" aria-label="关闭" onClick={close}><X/></button></header>
     {children}
   </section>
 </dialog>
}
type ShellProps={children:React.ReactNode;active:ActiveModule;select:(a:ActiveModule)=>void;stats:TodayStats|null;health:HealthStatus|null;checked:boolean;recheck:()=>void;updates:ReturnType<typeof useUpdates>};
export function DesktopShell({children,active,select,stats,health,checked,recheck,updates}:ShellProps){
 const [screen,setScreen]=useState<Screen>("今日学习");
 const [catalog,setCatalog]=useState<Catalog>(null);
 const [stars,setStars]=useState(()=>getIds("stars"));
 const [recent,setRecent]=useState(()=>getIds("recent"));
 const [home,update]=useState<Home|null>(null);

 const [focus,setFocus]=useState(false);
 const [prefs,settings]=useState(false);
 const [fontSize,setSize]=useState(()=>Math.max(16,Math.min(28,Number(readPref("size"))||16)));
 const [following,setFollow]=useState(()=>readPref("follow")!=="no");
 const [storageError,warn]=useState(false);
 const [online,connected]=useState(navigator.onLine);
 const current=home?.state.current;
 const portable=location.origin==="http://127.0.0.1:18135";
 const direct=["127.0.0.1","localhost"].includes(location.hostname);
 const localHost=navigator.userAgent.includes("SainLocalHost/1");
 const [sync,updateSync]=useState<{sync:string;time:number;detail:string}|null>(null);
 const pollSync=useCallback(async(force=false)=>{
   try{
     const {studyFetch}=await import("@/lib/account");
     const response=await studyFetch("/api/local/status",{method:force?"POST":"GET",cache:"no-store"});
     if(response.status===401){location.replace("/");return}
     if(response.ok)updateSync(await response.json());
   }catch{updateSync({sync:"offline",time:0,detail:"等待本机服务恢复"})}
 },[]);
 useEffect(()=>{
   if(!portable)return;
   void pollSync();
   const id=window.setInterval(()=>{if(!document.hidden)void pollSync()},4000);
   return()=>window.clearInterval(id);
 },[portable,pollSync]);
 const syncMessage=sync?.sync==="ok"?"进度已同步":sync?.sync==="syncing"?"正在同步":sync?.sync==="pending"?"待同步":sync?.sync==="expired"?"请重新登录":"进度保存在本机";
 const primary=active==="course"&&screen==="今日学习";

 const apple=navigator.userAgent.includes("Macintosh");
 const nativeFrame=!apple&&!!updates.current&&!newer("2.1.0",updates.current)&&!!windowsChannel();
 const mod=apple?"⌘":"Ctrl ";
 const scroll=useCallback(()=>{window.scrollTo(0,0);document.querySelector(".sd-main")?.scrollTo(0,0)},[]);
 const show=useCallback((t:Screen)=>{setScreen(t);if(t!=="今日学习")setFocus(false);scroll()},[scroll]);
 const navigate=useCallback((a:ActiveModule,s:Screen="今日学习")=>{
   setFocus(false);setCatalog(null);show(s);select(a);
 },[select,show]);
 const picker=useCallback((which:Catalog="all")=>{
   if(!home&&active!=="course"&&active!=="dictation")navigate("course");
   setCatalog(which);
 },[active,navigate,home]);
 const save=(key:string,value:string)=>{if(!remember(key,value))warn(true)};
 function star(id:string){
   const next=stars.includes(id)?stars.filter(v=>v!==id):[id,...stars];
   setStars(next);save("stars",JSON.stringify(next));
 }
 useEffect(()=>{
   if(!current)return;
   setRecent(prev=>{
     const ids=[current,...prev.filter(v=>v!==current)].slice(0,12);
     remember("recent",JSON.stringify(ids));return ids;
   });
 },[current]);
 useEffect(()=>{
   const up=()=>{connected(true);recheck()},down=()=>connected(false);
   window.addEventListener("online",up);window.addEventListener("offline",down);
   return ()=>{window.removeEventListener("online",up);window.removeEventListener("offline",down)};
 },[recheck]);
 useEffect(()=>{scroll();setFocus(false);if(active!=="course")setScreen("今日学习")},[active,scroll]);
 useEffect(()=>{
   const fromMenu=()=>{if(!document.querySelector("dialog[open]"))picker()};
   const reading=()=>{if(primary&&!document.querySelector("dialog[open]"))setFocus(v=>!v)};
   window.addEventListener("sain:catalog",fromMenu);window.addEventListener("sain:focus",reading);
   return ()=>{window.removeEventListener("sain:catalog",fromMenu);window.removeEventListener("sain:focus",reading)};
 },[picker,primary]);
 useEffect(()=>{
   const handle=(e:KeyboardEvent)=>{
    if(e.isComposing || document.querySelector("dialog[open]"))return;
    if(e.key==="Escape"&&focus){setFocus(false);return}
    if(!(e.metaKey||e.ctrlKey)||e.altKey||e.repeat)return;
    const key=e.key.toLowerCase();
    if(key==="k")picker();
    else if(key===",")settings(true);
    else if(key==="f"&&e.shiftKey&&primary)setFocus(v=>!v);
    else if(key==="b"&&primary&&current)star(current);
    else if(/^[1-6]$/.test(key))navigate(moduleOrder[Number(key)-1]);
    else return;
    e.preventDefault();e.stopPropagation();
   };
   window.addEventListener("keydown",handle,true);
   return ()=>window.removeEventListener("keydown",handle,true);
 });
 const cells=[
   {name:"背词",sec:stats?.vocab_seconds??0,goal:stats?.vocab_goal_seconds??600},
   {name:"精听",sec:stats?.listening_seconds??0,goal:stats?.listening_goal_seconds??900},
   {name:"口语",sec:stats?.speaking_seconds??0,goal:stats?.speaking_goal_seconds??600}
 ];
 const failed=(!direct&&!portable&&!online)||(checked&&!health);
 const [picking,setPicking]=useState(false);
 const [catalogError,setCatalogError]=useState("");
 async function chooseOutside(id:string){
   setPicking(true);setCatalogError("");
   try{
     if(id!==current){
       const {request}=await import("../course/nce");
       await request("change",{action:"select",key:id,value:"",phase:0});
     }
     navigate("course");
   }catch(e){setCatalogError((e as Error).message)}
   finally{setPicking(false)}
 }
 return <DesktopContext.Provider value={{screen,show,catalog,setCatalog,update,stars,star,recent,following,fontSize,focus,scroll}}>
  <div className={"sd-app min-h-screen bg-slate-50 "+(apple?"sd-mac":"sd-win")+(focus&&primary?" is-focused":"")}>
   <TopNavBar activeTab={active} onSelectTab={navigate} stats={stats} health={health}
     desktopTools={<>
       <button className="sd-icon" onClick={()=>picker()} title={"选课、收藏与最近学习 "+mod+"K"} aria-label="搜索课程"><Search/></button>
       {primary&&<button className="sd-icon" aria-pressed={focus} aria-label={focus?"退出专注":"专注听读"} title={focus?"退出专注 Esc":"专注听读 "+mod+"Shift F"} onClick={()=>{scroll();setFocus(!focus)}}><Focus/></button>}
       {portable&&<button className="su-new" onClick={()=>settings(true)} title="查看本机同步状态">{syncMessage}</button>}
       {!portable&&updates.available&&<button className="su-new" title="打开更新中心" onClick={updates.show}>有更新</button>}
       <button className="sd-icon" title="偏好设置、更新与快捷键" aria-label="偏好设置" onClick={()=>settings(true)}><Settings2/></button>
     </>}
     windowButtons={nativeFrame?<WindowButtons/>:undefined}/>
   <main className={"sd-main px-3 py-3 sm:px-6 sm:py-3.5 sd-"+active}>
     {failed&&<div role="alert" className="sd-warning">{online?"暂时无法读取学习服务":"当前网络已断开"} <button onClick={recheck}>重新检测</button></div>}
     {storageError&&<div role="alert" className="sd-warning">本机存储不可用，本次偏好和收藏无法保留。</div>}
     {catalogError&&<div role="alert" className="sd-warning">{catalogError}</div>}
     {children}
   </main>
   {catalog&&home&&active!=="course"&&active!=="dictation"&&<CoursePicker home={home} choose={chooseOutside} busy={picking}/>}
   {updates.open&&<UpdateCenter updates={updates}/>}
   {prefs&&!updates.open&&<Sheet title="偏好设置" close={()=>settings(false)}>
    <div className="sd-prefs">
     {portable?<section>
       <div className="sd-pair"><strong>本地运行版</strong><a href="https://github.com/cyber-Sain/strongest-english-study/releases" target="_blank" rel="noreferrer">检查新版本</a></div>
       <div className="sd-pair"><span>{syncMessage}{sync?.time?" · "+new Date(sync.time*1000).toLocaleTimeString():""}</span><button onClick={()=>void pollSync(true)}>立即同步</button></div>
       <p className="text-xs text-slate-600">{sync?.detail||"课文、发音和跟读评分在本机处理，AI 外教需要联网。"}</p>
     </section>:<>
       <div className="sd-pair"><strong>桌面版 {updates.current}</strong><button onClick={()=>{settings(false);updates.show()}}>{updates.available?"查看更新":"检查更新"}</button></div>
       <div className="sd-pair"><span>{direct?"本机直连 · 进度写入同一账号":"公网连接 · 进度写入同一账号"}</span>
       {localHost&&<button onClick={()=>windowsChannel()?.postMessage("sain:reconnect")}>重新选线</button>}</div>
       <a className="sd-text" href="/local" target="_blank" rel="noreferrer">下载含教材的本地运行版</a>
       <DeviceCache/>
     </>}
     <div className="sd-pair"><strong>英文正文字号</strong><div><button className="sd-icon" aria-label="减小字号" disabled={fontSize<=16} onClick={()=>{setSize(fontSize-2);save("size",String(fontSize-2))}}><Minus/></button>{fontSize}<button className="sd-icon" aria-label="增大字号" disabled={fontSize>=28} onClick={()=>{setSize(fontSize+2);save("size",String(fontSize+2))}}><Plus/></button></div></div>
     <label className="sd-pair">播放时自动跟随字幕<input type="checkbox" checked={following} onChange={()=>{save("follow",following?"no":"yes");setFollow(!following)}}/></label>
     <section><h3><AudioLines/>今日练习</h3><div className="sd-goals">{cells.map(c=><div key={c.name}>{c.name}　{Math.floor(c.sec/60)} / {Math.floor(c.goal/60)} 分<progress max={c.goal||1} value={Math.min(c.sec,c.goal)}/></div>)}</div></section>
     <section><h3><Keyboard/>快捷键</h3>
      {[["跟学、背词、听写、精听、外教、打卡",mod+"1 – 6"],["选课 / 收藏当前课",mod+"K / "+mod+"B"],["专注模式",mod+"Shift F"],["播放或暂停课文","空格"],["上一句 / 下一句","← / →"],["重听本句 / 单句循环","R / L"],...(apple?[]:[["窗口置顶 / 全屏","F8 / F11"]])].map(([label,key])=><div key={label} className="sd-pair">{label}<kbd>{key}</kbd></div>)}
     </section>
     <section><h3><Network/>学习服务</h3>
       <div className="sd-pair">{failed?"连接异常":checked?"已连接":"检测中"} · {health?.word_count??"—"} 词 · {health?.llm?.reachable?"外教在线":"外教待连接"}<button onClick={recheck}>检测</button></div>
       <div className="sd-pair"><a href="/_eg/account"><ShieldCheck/>账号设置与退出登录</a></div>
     </section>
    </div>
   </Sheet>}
  </div>
 </DesktopContext.Provider>
}

export function CoursePicker({home,choose,busy}:{home:Home;choose:(id:string)=>void;busy:boolean}){
 const desk=useDesktop()!;
 const [q,query]=useState(""),[book,setBook]=useState(0),[idx,index]=useState(0);
 const [filter,filterBy]=useState<Catalog>(desk.catalog);
 const list=useRef<HTMLDivElement>(null);
 const search=useRef<HTMLInputElement>(null);
 const flat=home.books.flatMap(b=>b.lessons);
 const active=flat.find(l=>l.id===home.state.current)!;
 const order=filter==="recent"?desk.recent:filter==="saved"?desk.stars:null;
 const term=q.trim().toLowerCase();
 const pool=order?order.map(id=>flat.find(r=>r.id===id)).filter((r):r is Row=>!!r):flat;
 const rows=pool.filter(r=>(!book||r.book===book)&&(!term||String(r.number)===term||r.id===term||
   [r.title,r.zh,r.focus,...r.core].join(" ").toLowerCase().includes(term)));
 const close=()=>desk.setCatalog(null);
 function open(row:Row){if(!busy&&row){close();choose(row.id)}}
 useEffect(()=>{search.current?.focus()},[]);
 useEffect(()=>{list.current?.children[idx]?.scrollIntoView({block:"nearest"})},[idx,filter,book,term]);
 return <Sheet title="课程目录" close={close}>
    <div className="sd-pick">
      <label><Search/><input ref={search} type="search" placeholder="搜标题、中文、重点词或课号" value={q} onChange={e=>{query(e.target.value);index(0)}}
       onKeyDown={e=>{
         if(e.nativeEvent.isComposing)return;
         if(e.key==="ArrowDown"||e.key==="ArrowUp"){e.preventDefault();index(i=>Math.max(0,Math.min(rows.length-1,i+(e.key==="ArrowDown"?1:-1))))}
         if(e.key==="Enter"&&rows[idx])open(rows[idx]);
       }}/></label>
      <div className="sd-filter">{(["all","saved","recent"] as const).map((mode,i)=><button key={mode} aria-pressed={filter===mode} onClick={()=>{filterBy(mode);index(0)}}>{["全部","收藏","最近"][i]}</button>)}
      <select aria-label="教材册数" value={book} onChange={e=>{setBook(+e.target.value);index(0)}}><option value="0">全部教材</option>{home.books.map(b=><option key={b.id} value={b.id}>第 {b.id} 册 · {b.name}</option>)}</select></div>
      <div ref={list} className="sd-results">{rows.map((row,i)=>{
       const p=home.state.progress[row.id];
       return <div key={row.id} className={i===idx?"is-cursor":""}>
        <button disabled={busy} onClick={()=>open(row)} aria-current={active.id===row.id?"page":undefined}>
         <small>{row.book} 册 · {row.number} 课</small><span>{row.title}<em>{row.zh||row.focus}</em></span>
         {active.id===row.id?<small>当前</small>:p?.status==="completed"?<Check/>:p?.status==="skipped"?<small>已跳过</small>:null}
        </button>
        <button className="sd-icon" onClick={()=>{desk.star(row.id);index(0)}} title="收藏课程" aria-label={"收藏 "+row.title} aria-pressed={desk.stars.includes(row.id)}><Bookmark fill={desk.stars.includes(row.id)?"currentColor":"none"}/></button>
       </div>
      })}{!rows.length&&<p>{!q&&filter==="saved"?"还没收藏课程。点课名旁的书签即可收藏。":"没有匹配的课，请换一个关键词或册数。"}</p>}</div>
      <footer><LibraryBig/>共 {rows.length} 课 <span>方向键选择　Enter 打开　Esc 关闭</span></footer>
    </div>
 </Sheet>
}
