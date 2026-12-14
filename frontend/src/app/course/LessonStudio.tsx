import {useBookAudio} from "@/lib/material";
import {personalStorage} from "@/lib/account";
import React,{useRef,useState,useEffect} from "react";
import {BookOpen,ChevronRight,Headphones,Repeat,FileText,Volume2,Bookmark,SkipBack,SkipForward} from "lucide-react";
import {api,type ActiveModule} from "@/lib/api";
import {file,track,stamp,goals,defaults,type Lesson,type Home,type Change} from "./nce";
import {useClip} from "./Practice";
import {useDesktop,readPref,remember} from "../desktop/DesktopShell";

export function Listen({l}:{l:Lesson}){
 const desk=useDesktop();
 const [brit,setBrit]=useState(()=>!!l.audio.uk&&readPref("accent")==="uk"), [hidden,hide]=useState(false), [loop,repeat]=useState(false);
 const [active,index]=useState(0),[rate,speed]=useState(()=>Number(readPref("rate"))||1);
 const [error,setError]=useState("");
 const player=useRef<HTMLAudioElement>(null), list=useRef<HTMLDivElement>(null);
 const stopAt=useRef<number|null>(null);
 const stored=useRef("");
 const a=(brit&&l.audio.uk)||track(l);
 const source=useBookAudio(file(a.file));
 const storage="nce.position."+l.id+"."+a.file;
 function jump(i:number,bounded=true){
   const el=player.current;if(!el||!source)return;
   if(!a.lines[i])return;setError("");el.currentTime=a.lines[i][0];index(i);el.playbackRate=rate;
   stopAt.current=bounded||loop?i:null;
   el.play().catch(()=>setError("点击播放器重试"));
 }
 function tick(){
   const el=player.current;if(!el||!source)return;
   const pos=el.currentTime;
   const second=String(Math.floor(pos));
   if(!el.paused&&stored.current!==storage+":"+second)try{
     personalStorage.setItem(storage,second);
     stored.current=storage+":"+second;
   }catch{}
   if(stopAt.current!==null && pos>=(a.lines[stopAt.current+1]?.[0]??a.duration)-.04){
      if(loop)jump(stopAt.current);
      else{el.pause();stopAt.current=null}
      return
   }
   let i=0;while(i+1<a.lines.length && a.lines[i+1][0]<=pos)i++;
   if(i!==active){index(i);if(loop)stopAt.current=i;
     const child=list.current?.children[i] as HTMLElement|undefined;
     if(child&&list.current&&(!desk||desk.following))list.current.scrollTop=child.offsetTop-62;
   }
 }
 useEffect(()=>{
   if(!desk)return;
   const handle=(e:KeyboardEvent)=>{
     if(e.isComposing||e.repeat||e.ctrlKey||e.metaKey||e.altKey||document.querySelector("dialog[open]"))return;
     if((e.target as HTMLElement)?.closest("input,textarea,select,[contenteditable=true],audio"))return;
     const el=player.current;
     if(!el)return;
     if(e.code==="Space"){
       if((e.target as HTMLElement)?.closest("button:focus-visible,a:focus-visible,summary"))return;
       if(el.paused){stopAt.current=loop?active:null;el.play().catch(()=>setError("请点击播放器重试"))}else el.pause();
     }else if(e.code==="ArrowLeft")jump(Math.max(0,active-1),false);
     else if(e.code==="ArrowRight")jump(Math.min(a.lines.length-1,active+1),false);
     else if(e.code==="KeyR")jump(active);
     else if(e.code==="KeyL"){repeat(!loop);stopAt.current=loop?null:active}
     else return;
     e.preventDefault();
   };
   window.addEventListener("keydown",handle);
   return()=>window.removeEventListener("keydown",handle);
 });
 return <div className="space-y-3">
   <div className="nc-audio">
     <div className="nc-head"><span className="flex items-center gap-2 text-sm font-semibold"><Headphones size={17}/> {l.drill?"句型操练":brit?"英音原声":"美音原声"} · {stamp(a.duration)}</span>
       {l.audio.uk&&<div className="flex gap-2">{["美音","英音"].map((v,i)=><button key={v} aria-pressed={brit===!!i} onClick={()=>{remember("accent",i?"uk":"us");setBrit(!!i);index(0);stopAt.current=null;setError("")}}>{v}</button>)}</div>}
     </div>
     <p className="py-4 text-lg font-semibold leading-7" lang="en">{l.source.question}</p>
     {!source&&<p className="text-xs text-slate-200" role="status">正在准备教材音频…</p>}
     <audio key={a.file} className="w-full" controls ref={player} src={source} preload={globalThis.location?.port==="18134"?"auto":"metadata"} onTimeUpdate={tick}
       onLoadedMetadata={e=>{const el=e.currentTarget;el.playbackRate=rate;try{const t=Number(personalStorage.getItem(storage));if(t>3&&t<a.duration-2)el.currentTime=t}catch{}}}
       onError={()=>setError("当前音轨不可用，请检查原教材路径。")}
       onEnded={()=>{try{personalStorage.removeItem(storage)}catch{};if(loop)jump(active)}}/>
     <div className="mt-3 flex flex-wrap items-center gap-2">
       <button onClick={()=>jump(0,false)}>从头播放</button>
       <button title="上一句" aria-label="上一句" disabled={active===0} onClick={()=>jump(active-1,false)}><SkipBack size={15}/></button>
       <button onClick={()=>jump(active)}>重听本句</button>
       <button title="下一句" aria-label="下一句" disabled={active>=a.lines.length-1} onClick={()=>jump(active+1,false)}><SkipForward size={15}/></button>
       <button aria-pressed={loop} onClick={()=>{repeat(!loop);stopAt.current=loop?null:active}}><Repeat size={14}/>单句循环</button>
       <button aria-pressed={hidden} onClick={()=>hide(!hidden)}>{hidden?"显示字幕":"盲听"}</button>
       <select aria-label="语速" value={rate} onChange={e=>{remember("rate",e.target.value);speed(+e.target.value);if(player.current)player.current.playbackRate=+e.target.value}}>
         {[.7,.85,1,1.15,1.3].map(v=><option key={v} value={v}>{v}×</option>)}
       </select>
     </div>
   </div>
   {error&&<p role="alert">{error}</p>}
   {!hidden&&<div className="nc-lines" ref={list}>{a.lines.map(([t,s],i)=>
     <button lang="en" style={desk?{fontSize:desk.fontSize}:undefined} key={i} aria-pressed={i===active} onClick={()=>jump(i)}><small>{stamp(t)}</small><span>{s}</span></button>)}</div>}
   <p className="nc-hint">{a.estimated?"原字幕时间已按录音长度与停顿估算，个别句子可能偏移。":"可点选字幕回放对应句子。"}</p>
   <details className="nc-answer"><summary>先自己回答，再核对听力问题</summary><p lang="en">{l.source.answer}</p></details>
 </div>
}

function Resources({l}:{l:Lesson}){
 if(!Object.keys(l.docs).length&&!l.audio.extra?.length)return null;
 const p=l.source;
 const links:[string,string,number][]=[
   ["学生课本","student",p.student],["教师用书","teacher",p.teacher],["配套笔记","notes",p.notes],["同步练习","workbook",p.workbook],
   [l.book===1?"核对答案":"练习末页","workbook",p.key],["一课一练","exercise",1],["练习详解","answers",1]
 ];
 return <section className="nc-card space-y-3">
  <h2 className="flex items-center gap-2"><FileText size={18}/>原书与练习</h2>
  <div className="flex flex-wrap gap-2">{links.filter(([,kind,page])=>l.docs[kind]&&page>0).map(([name,kind,page])=>
    <a target="_blank" rel="noreferrer" key={name} className="nc-btn" href={file(l.docs[kind])+"#page="+page}>{name}{page>1?" · p."+page:""} ↗</a>)}
  {l.docs.color&&<a className="nc-btn" href={file(l.docs.color)} target="_blank" rel="noreferrer">彩色课本 ↗</a>}</div>
  <div className="nc-hint">页码按 PDF 文件计。若浏览器未定位，可在阅读器中输入对应页码。</div>
  {l.audio.extra?.map(v=><details key={v.file}><summary>{v.label}{v.warning?" · 原文件有解码警告":""}</summary>
    <audio controls preload="none" src={file(v.file)} className="mt-2 w-full"/></details>)}
 </section>
}

const tasks=[
 ["words","背词打字","6 分"],["listen","原声听读","8 分"],["dictation","英语听写","6 分"],
 ["speak","跟读与外教","7 分"],["write","输出练习","5 分"],["quiz","核对复盘","3 分"]
];
export function LessonStudio({home,l,change,openTab,more,review,busy}:{home:Home;l:Lesson;change:Change;
 openTab:(tab:ActiveModule)=>void;more:(id:number,speak:boolean)=>void;select:(id:string)=>void;review:boolean;busy:boolean}){
 const s=home.state,p=s.progress[l.id]||defaults,b=home.books[l.book-1],phase=p.phase;
 const [notes,setNotes]=useState(false),[saveError,setSaveError]=useState(false);
 const wordAudio=useBookAudio(l.audio.word?file(l.audio.word):undefined);
 const clip=useClip();
 const draftKey="englishhub.nce.draft."+l.id+"."+phase;
 const [draft,setDraft]=useState(()=>{try{return personalStorage.getItem(draftKey)||""}catch{return ""}});
 const block=useRef<HTMLDivElement>(null),write=useRef<HTMLTextAreaElement>(null);
 const done=p.status==="completed",skip=p.status==="skipped",all=tasks.every(([k])=>p.flags[k]);
 const today=s.days.some(x=>x.day===s.today&&x.lesson===l.id&&x.action==="phase");
 const timed=phase===0?l.task:goals[l.book-1].writing;
 const actions=[()=>openTab("vocab"),()=>block.current?.scrollIntoView({block:"start",behavior:"smooth"}),
   ()=>openTab("dictation"),()=>more(l.media,true),()=>write.current?.focus(),()=>{setNotes(true);write.current?.focus()}];
 const first=tasks.findIndex(([k])=>!p.flags[k]);
 const typed=s.typed[l.id]||0;
 const alreadyToday=s.days.some(x=>x.lesson===l.id&&x.action==="review"&&x.day===s.today);
 const desktop=useDesktop();
 return <div className="space-y-4 nc-studio">
  <section className="nc-card space-y-3">
    <div className="nc-head"><div className="nc-kicker">第 {l.book} 册　/　阶段 {l.stage}　/　第 {l.number} 课　·　{l.drill?"句型操练":b.phases[phase]}</div>
      <div className="flex flex-wrap gap-2">
        {desktop&&<button className="nc-btn sd-star" title="收藏本课" aria-pressed={desktop.stars.includes(l.id)} onClick={()=>desktop.star(l.id)}>
          <Bookmark size={15} fill={desktop.stars.includes(l.id)?"currentColor":"none"}/>{desktop.stars.includes(l.id)?"已收藏":"收藏"}</button>}
        {l.id!=="1-001"&&<button className="nc-btn" disabled={busy} onClick={()=>change("start",l.id)} title="将前面尚未完成的课标为跳过，可撤销">我已学到这课</button>}
        {!done&&<button className="nc-btn" disabled={busy} onClick={()=>change(skip?"restore":"skip",l.id)}>{skip?"恢复学习":"跳过本课"}</button>}
      </div>
    </div>
    <div className="nc-lesson-title"><h1>{l.title}{l.zh?.endsWith("？")&&!/[.?!]$/.test(l.title)?"?":""}</h1>{l.zh&&<p className="mt-1 text-sm font-medium text-slate-600">{l.zh}</p>}</div>
    <p className="text-sm leading-6 text-slate-700"><strong>{l.focus}</strong> · {timed}</p>
    <p className="nc-hint">重点词　{l.core.join("　/　")}</p>
    {skip?<p className="nc-msg">这课已跳过，未计入掌握数。可自由听读，或恢复后重学。</p>:done?
      <div className="nc-msg space-y-2">
        <strong>{review?"复测":"已完成"} · {p.repeats} 次复习 · 下次 {p.due}</strong>
        {alreadyToday&&<p>今天已复习。</p>}<p>先不看原文回答下面的问题。再换一个条件复述，核对后记录这次表现。</p>
        <div className="flex flex-wrap gap-2">
          <button className="nc-btn" disabled={busy} onClick={()=>change("again",l.id)}>还不熟，明天再练</button>
          <button className="nc-btn" disabled={busy} onClick={()=>change("review",l.id)}>独立完成复习</button>
          <button className="nc-primary" disabled={busy} onClick={()=>change("next",l.id)}>下一课<ChevronRight size={15}/></button>
          <button className="nc-btn" onClick={()=>openTab("checkin")}>复盘打卡</button>
        </div>
      </div>:
      <>
       {today&&<p className="nc-msg">今天的学习段已完成。可先<button className="underline" onClick={()=>openTab("checkin")}>复盘打卡</button>，下次从「{b.phases[phase]}」继续。</p>}
       <div className="nc-head"><strong>今日任务 · {tasks.length-(tasks.filter(([k])=>!p.flags[k])).length}/6</strong><span className="nc-hint">点击项目练习，完成后勾选</span></div>
       <div className="nc-tasks">{tasks.map(([id,title,time],i)=><div key={id} className={p.flags[id]?"is-done":i===first?"is-next":""}>
         <input type="checkbox" disabled={busy} aria-label={title+"已完成"} checked={!!p.flags[id]} onChange={()=>change("flag",l.id,id,phase)}/>
         <button onClick={actions[i]}>{title}<small>{i===0&&typed>0?typed+"/"+l.core.length:time}</small></button>
       </div>)}</div>
       <div className="nc-head">
         <p className="nc-hint">{b.phases.length>1?"第 "+(phase+1)+" / "+b.phases.length+" 天 · 每个学习段可单独完成":"建议每天 35 分钟，未完成的项目会保留。"}</p>
         <button className="nc-primary" disabled={busy} onClick={()=>all?change("finish",l.id,"",phase):actions[first]()}>{all?(phase+1===b.phases.length?"确认完成本课":"完成今天这一段"):"继续"+tasks[first][1]}<ChevronRight size={15}/></button>
       </div>
      </>}
  </section>
  <section ref={block} className="nc-card space-y-3 scroll-mt-24">
    <div className="nc-head"><h2>听课文，找证据</h2><button className="nc-btn" onClick={()=>more(l.media,false)}>精听与录音评测</button></div>
    <Listen l={l}/>
  </section>
  <section className="nc-card space-y-3">
    <div className="nc-head"><h2>本课 {l.core.length} 个重点 · {l.origin}</h2><button className="nc-btn" onClick={()=>openTab("vocab")}>去拼写</button></div>
    <div className="nc-terms">{l.words.slice(0,l.core.length).map(w=><button key={w.word} onClick={()=>clip.play(api.getTtsUrl(w.word))}>
      <strong lang="en">{w.word} <Volume2 size={13}/></strong><span>{w.ipa}</span><span>{w.meaning}</span></button>)}</div>
    {l.words.length>l.core.length&&<details><summary>其余 {l.words.length-l.core.length} 个词</summary>
      {l.words.slice(l.core.length).map(w=><button className="block py-2 text-left" key={w.word} onClick={()=>clip.play(api.getTtsUrl(w.word))}>{w.word}　{w.ipa}　{w.meaning}</button>)}</details>}
    {l.audio.word?<><p className="nc-hint">配套单词录音 · 以原录音顺序为准</p><audio className="w-full" controls preload="none" src={wordAudio}/></>:<p className="nc-hint">本课没有独立单词录音。点单词听合成读音。</p>}
    {clip.problem&&<p>{clip.problem}</p>}
  </section>
  <section className="nc-card space-y-3">
    <h2><BookOpen size={17}/> 补充解析 · {l.focus}</h2>
    {l.evidence&&<p className="text-lg font-semibold text-indigo-900" lang="en">{l.evidence}</p>}
    <p>{l.tip}</p>
    <p className="nc-hint">先独立完成练习，再核对要点。</p>
    <h2>用自己的话复述</h2>
    <p>{timed}</p>
    <textarea className="nc-input" ref={write} rows={4} aria-label="本课输出练习" value={draft} placeholder="写下你的英文回答，再标出一处需要改进的表达。"
     onChange={e=>{setDraft(e.target.value);try{personalStorage.setItem(draftKey,e.target.value)}catch{setSaveError(true)}}}/>
    <div className="nc-head"><span className="nc-hint">{draft.match(/[a-z]+(?:['-][a-z]+)*/gi)?.length||0} 词 · {saveError?"无法保存草稿":"草稿保存在此设备"}</span>
     <button className="nc-btn" onClick={()=>setNotes(!notes)}>核对要点</button></div>
    {notes&&<div className="nc-msg">能独立回答「{l.source.question}」吗？<br/>{l.source.answer}<br/>再换一个说法，检查时态和代词是否仍然一致。</div>}
  </section>
  <Resources l={l}/>
 </div>
}
