import React,{useEffect,useRef,useState} from "react";
import {ArrowRight,CheckCircle2,Headphones,Play,RotateCcw} from "lucide-react";
import {api} from "@/lib/api";
import {checkAccount} from "@/lib/account";
import {file,track,request,lessonName,type Home,type Lesson,type Result,type Stage} from "./nce";
import {useBookAudio} from "@/lib/material";
import {readPref,remember} from "../desktop/DesktopShell";

type Question={kind:string;text:string;lesson:string;file?:string;start?:number;end?:number;options?:string[]};
type Paper={attempt:number;questions:Question[]};
type Report={passed:boolean;score:number;results:Result[];answers?:string[];oral?:boolean;writing?:boolean};

function releaseAudio(audio:HTMLAudioElement){
 audio.pause();
 audio.onloadedmetadata=audio.ontimeupdate=audio.onerror=null;
 audio.removeAttribute("src");
 audio.load();
}
export function useClip(current?:string,next?:string){
 const ref=useRef<HTMLAudioElement|null>(null);
 const pool=useRef(new Map<string,HTMLAudioElement>());
 const turn=useRef(0);
 const [problem,setProblem]=useState("");
 function stop(){
   turn.current++;
   const a=ref.current;
   if(a){a.pause();a.onloadedmetadata=a.ontimeupdate=a.onerror=null;ref.current=null}
 }
 function get(url:string){
   const bank=pool.current;
   let item=bank.get(url);
   if(item?.error){releaseAudio(item);item=undefined}
   if(!item){
     item=new Audio();item.preload="auto";item.src=url;
   }
   bank.delete(url);bank.set(url,item);
   // Keep only the current and upcoming audio plus the last replay.
   for(const [key,a] of bank){
     if(bank.size<=3)break;
     if(a!==ref.current){releaseAudio(a);bank.delete(key)}
   }
   return item;
 }
 useEffect(()=>{
   const bank=pool.current;
   return ()=>{stop();bank.forEach(releaseAudio);bank.clear()};
 },[]);
 useEffect(()=>{
   if(!checkAccount())return;
   if(current)get(current);
   if(next&&next!==current){
     const timer=window.setTimeout(()=>{if(checkAccount()&&!document.hidden)get(next)},350);
     return ()=>window.clearTimeout(timer);
   }
 },[current,next]);
 const play=(url:string,start=0,end?:number,speed=1)=>{
   stop();setProblem("");
   if(!checkAccount())return;
   const a=get(url),id=turn.current;
   ref.current=a;
   const seek=()=>{
     if(turn.current!==id)return;
     a.currentTime=start;
     a.playbackRate=speed;
   };
   if(a.readyState>=1)seek();else a.onloadedmetadata=seek;
   a.onerror=()=>setProblem("未能读取音频，请重试。");
   if(end!=null)a.ontimeupdate=()=>{if(!a.seeking&&a.currentTime>=end)a.pause()};
   // Call play inside the original tap, including when metadata is pending on iOS.
   a.defaultPlaybackRate=speed;
   a.playbackRate=speed;
   a.play().catch(e=>{if(turn.current===id&&e.name!=="AbortError")setProblem("播放未成功，请再点一次播放。")});
 };
 return {play,stop,problem};
}

function Feedback({result}:{result:Result}){
 return <div className="nc-feedback" role="status">
   <div className="flex items-center justify-between gap-3"><strong>原文</strong><strong>{result.score} / 100</strong></div>
   <p lang="en" className="mt-1 text-lg font-semibold">{result.answer}</p>
   <div className="mt-2 flex flex-wrap gap-2">{result.diff?.map(([tag,a,b],i)=>
    <span className={"nc-diff "+tag} key={i}>{tag==="miss"?"漏写 "+a:tag==="extra"?"多写 "+b:tag==="wrong"?b+" → "+a:a}</span>)}</div>
 </div>
}
function Answer({submit,busy,draftId}:{submit:(s:string)=>void;busy:boolean;draftId?:string}){
 const [text,setText]=useState(()=>draftId?readPref(draftId):"");
 return <form className="space-y-3" onSubmit={e=>{e.preventDefault();if(text.trim()&&!busy)submit(text.trim())}}>
    <textarea aria-label="听写作答" className="nc-input" placeholder="听完后在这里输入英文…" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={text} maxLength={1200}
     onChange={e=>{setText(e.target.value);if(draftId)remember(draftId,e.target.value)}} onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();if(text.trim()&&!busy)submit(text.trim())}}}/>
    <button className="nc-primary" disabled={busy||!text.trim()}>核对答案 <span className="opacity-80">Enter</span></button>
 </form>
}
export function Dictation({home,l,refresh,back,choose}:{home:Home;l:Lesson;refresh:()=>void;back:()=>void;choose:(key:string)=>void}){
 type Mode="daily"|"word"|"line"|"wrong";
 type Resume={mode:Mode;idx:number;history:Result[];result:Result|null;day:string;phase:number};
 const key="dictation."+l.id;
 const day=home.state.progress[l.id]?.phase||0;
 const [last]=useState<Resume|null>(()=>{
   try{
     const v=JSON.parse(readPref(key));
     if(v.day===home.state.today&&v.phase===day&&["daily","word","line"].includes(v.mode)&&
       Number.isInteger(v.idx)&&v.idx>=0&&Array.isArray(v.history))return v;
   }catch{}
   return null
 });
 const [mode,setMode]=useState<Mode>(last?.mode||"daily");
 const [idx,setIdx]=useState(last?.idx??0),[result,setResult]=useState<Result|null>(last?.result??null);
 const [draft,setDraft]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const [history,setHistory]=useState<Result[]>(last?.history||[]);
 const [errors,setErrors]=useState(home.state.wrong.filter(w=>w.lesson===l.id).map(w=>w.item));
 const audio=track(l);
 const source=useBookAudio(file(audio.file));
 const terms=l.terms.map((_,i)=>"w-"+i);
 const lines=audio.lines.map((_,i)=>"s-"+i).slice(l.spokenStart??0);
 const daily=Array.from(new Set([terms[day%terms.length],terms[(day+1)%terms.length],...l.dictation.map(i=>"s-"+i)]));
 const items=mode==="daily"?daily:mode==="word"?terms:mode==="wrong"?errors:lines;
 const current=items[idx], isWord=current?.startsWith("w-"), n=Number(current?.slice(2));
 function itemAudio(item?:string){
   if(!item)return;
   if(!item.startsWith("w-"))return source;
   const word=l.terms[Number(item.slice(2))];
   if(word)return api.getTtsUrl(word);
 }
 const currentAudio=itemAudio(current);
 const clip=useClip(currentAudio,itemAudio(items[idx+1]));
 const draftId=current?key+"."+mode+"."+current:undefined;
 useEffect(()=>{
   if(mode!=="wrong")remember(key,JSON.stringify({mode,idx,history:history.slice(-200),result,day:home.state.today,phase:day}));
 },[key,mode,idx,history,result,home.state.today,day]);
 function reset(next:typeof mode){
   clip.stop();setIdx(0);setMode(next);setResult(null);setHistory([]);setDraft(i=>i+1);
   setErrors(home.state.wrong.filter(w=>w.lesson===l.id).map(w=>w.item));
 }
 function play(speed:number) {
   if(isWord&&currentAudio)clip.play(currentAudio,0,undefined,speed);
   else if(source)clip.play(source,audio.lines[n][0],audio.lines[n+1]?.[0]??audio.duration,speed);
 }
 async function submit(text:string){
   if(busy||!current)return;
   setBusy(true);setError("");
   try{
     const r=await request<Result>("dictation",{lesson:l.id,item:current,text});
     if(draftId)remember(draftId,"");
     setResult(r);setHistory(h=>[...h,r]);refresh();
   }catch(e){setError((e as Error).message)}finally{setBusy(false)}
 }
 return <div className="nc-paper">
  <div className="nc-head"><div><h1>英语听写</h1><p>{lessonName(l)} · {l.title}</p></div><button className="nc-btn" onClick={back}>返回跟学</button></div>
  <div className="nc-tabs">{(["daily","word","line","wrong"] as const).map((m,i)=>
    <button disabled={busy} key={m} aria-pressed={mode===m} onClick={()=>{if(m!==mode||!current)reset(m)}}>{["今日练习","单词","原声句子","本课错题"][i]}</button>)}</div>
  {current?<section className="nc-card space-y-4">
    <div className="nc-head"><h2>{isWord?"单词与短语 · 合成发音":"原声句子 · 教材音轨"}</h2><span>{idx+1} / {items.length}</span></div>
    <div className="nc-playbox"><button disabled={!isWord&&!source} onClick={()=>play(1)}><Headphones size={18}/>{!isWord&&!source?"准备音频…":"播放听写"}</button><button disabled={!isWord&&!source} onClick={()=>play(.8)}>0.8× 慢听</button></div>
    {(clip.problem||error)&&<p role="alert">{clip.problem||error}</p>}
    {!result?<Answer key={draft+":"+draftId} busy={busy} submit={submit} draftId={draftId}/>:<>
       <Feedback result={result}/>
       <div className="flex flex-wrap gap-2">
         <button className="nc-btn" onClick={()=>{setDraft(i=>i+1);setResult(null);play(1)}}><RotateCcw size={16}/>重听这题</button>
         <button className="nc-primary" onClick={()=>{clip.stop();setIdx(i=>i+1);setDraft(i=>i+1);setResult(null)}}>{idx===items.length-1?"本轮小结":"下一题"} <ArrowRight size={15}/></button>
       </div></>}
    <p className="nc-hint">不计大小写和句末标点，保留缩写；数字请按原文写。每题按改动的词数计分，满分的重听题会移出错题本。</p>
    <p className="nc-hint">今天本课做对 3 道不同题目（每题至少 80 分）会自动勾选听写任务。</p>
   </section>:<section className="nc-card space-y-3">
    <h2>{history.length?"本轮平均 "+Math.round(history.reduce((s,r)=>s+r.score,0)/history.length)+" 分":"这节课暂时没有错题"}</h2>
    {history.length>0&&<button className="nc-btn" onClick={()=>reset(mode)}>再练一轮</button>}
    <button className="nc-primary" onClick={back}>回到今日学习</button>
   </section>}
   <section className="nc-card mt-4"><h2>错题本 · {home.state.wrong.length} 题</h2>
    <p className="nc-hint">保留每道题的最近一次结果。点课程进入对应的听写页，再选择「本课错题」。</p>
    <div className="mt-3 flex flex-wrap gap-2">{Array.from(new Set(home.state.wrong.map(w=>w.lesson))).map(k=><button key={k} className="nc-btn" onClick={()=>k===l.id?reset("wrong"):choose(k)}>{k} · {home.state.wrong.filter(w=>w.lesson===k).length} 题</button>)}</div>
   </section>
 </div>
}

export function Exam({home,stage,refresh,switchStage,choose}:{home:Home;stage:Stage;refresh:()=>void;switchStage:(id:string)=>void;choose:(key:string)=>void}){
 const [paper,setPaper]=useState<Paper|null>(null), [answers,setAnswers]=useState<string[]>(Array(10).fill(""));
 const [oral,setOral]=useState(false),[writing,setWriting]=useState(false),[report,setReport]=useState<Report|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState(""),[attempt,setAttempt]=useState(0);
 const logs=home.state.tests.filter(t=>t.stage===stage.id);
 const clip=useClip();
 useEffect(()=>{let live=true;request<Paper>("test/"+stage.id).then(d=>{if(live)setPaper(d)}).catch(e=>{if(live)setError(e.message)});return ()=>{live=false}},[stage.id,attempt])
 const answer=(i:number,s:string)=>setAnswers(prev=>prev.map((a,k)=>k===i?s:a));
 const count=answers.filter(x=>x.trim()).length;
 async function grade(){
   if(busy||!paper)return;setBusy(true);
   try{
     const r=await request<Report>("test",{stage:stage.id,attempt:paper.attempt,answers,oral,writing});
     setReport(r);refresh();window.scrollTo(0,0)
   }catch(e){setError((e as Error).message)}finally{setBusy(false)}
 }
 async function previous(id:number){
   try{const r=await request<Report&Paper>("test-history/"+id);setPaper(r);setAnswers(r.answers!);setOral(!!r.oral);setWriting(!!r.writing);setReport(r);window.scrollTo(0,0)}
   catch(e){setError((e as Error).message)}
 }
 const book=home.books[stage.book-1];
 return <div className="space-y-4">
   <div className="nc-head"><div><h1>阶段测试</h1><p>每阶段一套 · 可重测 · 共 {home.stages.length} 阶段</p></div>
    <select className="nc-select" aria-label="选择测试阶段" value={stage.id} disabled={busy} onChange={e=>switchStage(e.target.value)}>
    {home.stages.map(g=><option key={g.id} value={g.id}>{g.book} 册 {g.number} · {g.title}</option>)}</select></div>
   <section className="nc-card space-y-2"><h2>{stage.title} · 第 {book.size*(stage.number-1)+1}–{Math.min(book.lessons.length,book.size*stage.number)} 课</h2>
     <p>4 道单词听写、3 道原声听写、3 道词义判断，每题 10 分。客观题至少 80 分，且完成口语和写作自评才算通过。</p>
     {report&&<p className="nc-score">{report.score} / 100 · {report.passed?"本阶段已通过":"待补练。先看错题和自评，再重测。"}</p>}
     <div className="flex flex-wrap gap-2">{logs.slice(0,5).map(t=><button className="nc-btn" key={t.id} onClick={()=>previous(t.id)}>{t.day} · {t.score} 分{t.passed?" ✓":""}</button>)}</div>
     {report&&<button className="nc-primary" onClick={()=>{setPaper(null);setReport(null);setOral(false);setWriting(false);setAnswers(Array(10).fill(""));setAttempt(n=>n+1)}}>换题重测</button>}
   </section>
   {(error||clip.problem)&&<p role="alert">{error||clip.problem}</p>}
   {paper?.questions.map((q,i)=><section className="nc-card space-y-3" key={i}>
      <h3>{i+1}. {q.text}</h3>
      {q.kind!=="choice"?<>
       <button className="nc-btn" onClick={()=>q.kind==="word"?clip.play(`/api/nce/test/${stage.id}/sound/${i}?attempt=${paper.attempt}`):clip.play(file(q.file!),q.start,q.end)}><Play size={15}/>播放第 {i+1} 题</button>
       <input aria-label={"第 "+(i+1)+" 题答案"} className="nc-input" value={answers[i]} disabled={!!report||busy} autoComplete="off" spellCheck={false} onChange={e=>answer(i,e.target.value)}/>
      </>:<div className="grid gap-2">{q.options?.map(t=><button className="nc-option" disabled={!!report||busy} key={t} aria-pressed={answers[i]===t} onClick={()=>answer(i,t)}>{t}</button>)}</div>}
      {report&&<><Feedback result={report.results[i]}/><button className="nc-btn" onClick={()=>choose(q.lesson)}>回到 {q.lesson} 补练</button></>}
   </section>)}
   <section className="nc-card space-y-4"><h2>独立表达 · 自评</h2>
     <p>选本阶段的一篇课文，改变人物或一个条件，脱稿作答。自评不计入上面的客观分。</p>
     <label className="block"><input type="checkbox" disabled={!!report} checked={oral} onChange={e=>setOral(e.target.checked)}/> {["我能完成六轮对话，能主动要求重复。","我能独立复述一分钟并解释结局。","我能用两分钟解释线索并回答追问。","我能用三分钟陈述观点并回应反例。"][stage.book-1]}</label>
     <label className="block"><input type="checkbox" disabled={!!report} checked={writing} onChange={e=>setWriting(e.target.checked)}/> 我已完成 {["50–80","80–120","120–180","200–250"][stage.book-1]} 词的{["留言","叙事","摘要","评论"][stage.book-1]}，并独立修订。</label>
     {!report&&<button className="nc-primary" disabled={busy||count<10} onClick={grade}><CheckCircle2 size={16}/>交卷 · {count}/10</button>}
   </section>
 </div>
}
