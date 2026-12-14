import {courseRead} from "@/lib/material";
import {studyFetch} from "@/lib/account";
export type Row={id:string;title:string;zh:string;number:number;stage:number;core:string[];drill:boolean;focus:string;book:number};
export type Book={id:number;name:string;size:number;level:string;wordCount:number;phases:string[];lessons:Row[]};
export type Stage={id:string;title:string;number:number;book:number;lessons:string[]};
export type Progress={status:string;completed?:string;phase:number;due?:string;repeats:number;flags:Record<string,boolean>};
export type Wrong={lesson:string;item:string;answer:string;score:number;day:string};
export type Result={score:number;answer:string;diff?:[string,string,string][];count?:number};
export type TestLog={id:number;day:string;stage:string;score:number;passed:number};
export type State={current:string;today:string;progress:Record<string,Progress>;tests:TestLog[];wrong:Wrong[];weekly:number;lastBatch:string;
 days:{lesson:string;action:string;day:string}[];typed:Record<string,number>};
export type Home={books:Book[];stages:Stage[];state:State};
export type Track={file:string;duration:number;estimated:boolean;lines:[number,string][]};
export type Lesson=Row&{spokenStart:number;media:number;source:{student:number;teacher:number;notes:number;workbook:number;key:number;question:string;answer:string};
 docs:Record<string,string>;audio:{us?:Track;uk?:Track;drill?:Track;word?:string;extra?:{label:string;file:string;warning:boolean}[]};
 dictation:number[];terms:string[];words:{word:string;meaning:string;ipa:string}[];evidence:string;task:string;tip:string;origin:string};
export type Screen="今日学习"|"本月计划"|"阶段测试"|"复习"|"拓展";
export const file=(id:string)=>"/api/nce/file/"+id;
export const track=(l:Lesson)=>(l.audio.us||l.audio.drill)!;
export const getStage=(l:Row)=>l.book+"-"+l.stage;
export const isDone=(p?:Progress)=>p?.status==="completed"||p?.status==="skipped";
export const defaults:Progress={status:"new",phase:0,repeats:0,flags:{}};
export const pad=(n:number)=>String(n).padStart(2,"0");
export const stamp=(s:number)=>Math.floor(s/60)+":"+pad(Math.floor(s%60));
export const lessonName=(r:Row)=>r.book+" 册 · 第 "+r.number+" 课";
export const goals=[
 {name:"生活开口",message:"听懂慢速对话，完成问候、问路、购物和日常安排。",output:"不看提示完成 6 轮对话，能请对方重说并确认关键信息。",writing:"写 50–80 词留言，交代人物、时间、地点和请求。"},
 {name:"独立叙事",message:"听懂故事转折，按时间顺序说明原因和结果。",output:"用 1 分钟复述一则故事，换成自己的经历再讲一遍。",writing:"写 80–120 词短文，用过去时和连接词组织事件。"},
 {name:"长文与表达",message:"从长句中提取主干，跟踪人物动机和作者态度。",output:"用 2 分钟概括新文章，解释一个推断并回答两个追问。",writing:"写 120–180 词摘要，分开事实、推断和个人评价。"},
 {name:"论证与迁移",message:"识别论点、证据、限制条件，在陌生话题中清楚表达立场。",output:"针对新材料做 3 分钟陈述，回应反例并修正观点。",writing:"写 200–250 词评论，给出证据、限制与反方观点。"}
];
export async function request<T>(route:string,body?:unknown):Promise<T>{
 const reader=body===undefined?new AbortController():null;
 const timer=reader?setTimeout(()=>reader.abort(),25000):undefined;
 try{
   const r=reader?await courseRead(route,{cache:"no-store",signal:reader.signal}):await studyFetch("/api/nce/"+route,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
   if(r.status===401)throw Error("登录已过期，请刷新页面后重新登录。");
   if(!r.ok){const obj=await r.json().catch(()=>null);throw Error(typeof obj?.detail==="string"?obj.detail:"请求未完成，请刷新后重试");}
   return await r.json();
 }catch(e){
   if(reader?.signal.aborted)throw Error("教材读取超时，请检查网络后重试。");
   if(reader&&e instanceof TypeError)throw Error("教材连接中断，请检查网络后重试。");
   throw e;
 }finally{clearTimeout(timer)}
}
export type Change=(action:string,key?:string,value?:string,phase?:number)=>Promise<boolean>;
export function dateKey(d:Date){return [d.getFullYear(),pad(d.getMonth()+1),pad(d.getDate())].join("-")}
export function calendar(home:Home){
 const s=home.state, lessons=home.books.flatMap(b=>b.lessons);
 const reached=home.stages.filter(g=>g.lessons.every(id=>isDone(s.progress[id]))&&g.lessons.some(id=>s.progress[id]?.status==="completed"));
 const dueTest=reached.filter(g=>!s.tests.some(t=>t.stage===g.id&&t.passed));
 const days:{label:string;day:string;action:string;key?:string}[]=[];
 const work:{action:string;key:string}[]=dueTest.map(g=>({key:g.id,action:"阶段测试 · "+g.title}));
 const ix=lessons.findIndex(l=>l.id===s.current);
 const sorted=lessons.slice(ix).concat(lessons.slice(0,ix));
 const queued=new Set<string>();
 const covered=new Set(lessons.filter(l=>isDone(s.progress[l.id])).map(l=>l.id));
 for(const l of sorted){
   const progress=s.progress[l.id]||defaults;
   if(covered.has(l.id))continue;
   const book=home.books[l.book-1];
   for(const phase of book.phases.slice(progress.phase)){
     work.push({key:l.id,action:"第 "+l.book+" 册 · "+l.number+" 课 "+(book.phases.length>1?phase:l.title)});
   }
   covered.add(l.id);
   const g=home.stages.find(g=>g.id===getStage(l))!;
   if(g.lessons.every(id=>covered.has(id))&&!queued.has(g.id)&&!s.tests.some(t=>t.stage===g.id&&t.passed)){
      work.push({key:g.id,action:"阶段测试 · "+g.title});queued.add(g.id);
   }
 }
 const d=new Date(s.today+"T12:00:00");
 const weekday=["日","一","二","三","四","五","六"];
 const currMonth=s.today.slice(0,7);
 let idx=0,finish="",month=0;
 const did=s.days.filter(e=>e.day===s.today&&["phase","complete","test"].includes(e.action));
 for(let n=0;n<1600&&(idx<work.length||n<31);n++,d.setDate(d.getDate()+1)){
   const weekdayIndex=(d.getDay()+6)%7,day=dateKey(d);
   let item:{action:string;key?:string};
   if(n===0&&did.length)item={action:"已练习 · 复盘并打卡"};
   else if(weekdayIndex<s.weekly && idx<work.length){
     item=work[idx++];finish=day;
     if(day.startsWith(currMonth))month++;
   }else item={action:weekdayIndex===6?"弹性日 · 补缺或休息":"复习日 · 到期复测与错句重听"};
   days.push({...item,day,label:day.slice(5)+" 周"+weekday[d.getDay()]});
 }
 return {days,finish,month,dueTest};
}
