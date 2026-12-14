"use client";
import React,{useEffect,useState} from "react";
import {HardDrive,RefreshCw} from "lucide-react";
import {clearMaterial,materialStats,setCaching} from "@/lib/material";

type Shell={build:string;count:number;bytes:number};
let shell:Shell|undefined;
function startWorker(){
 if(!("serviceWorker" in navigator)||!window.isSecureContext)return;
 const warm=async()=>{
   const reg=await navigator.serviceWorker.ready;
   if(!reg.active)return;
   const channel=new MessageChannel();
   channel.port1.onmessage=e=>{
     channel.port1.close();
     if(!e.data?.error){
       shell=e.data;
       window.dispatchEvent(new Event("sain:cache"));
     }
   };
   reg.active.postMessage({type:"warm"},[channel.port2]);
 };
 const refresh=()=>{void warm().catch(()=>{})};
 navigator.serviceWorker.addEventListener("controllerchange",refresh);
 void navigator.serviceWorker.register("/study-worker.js",{scope:"/",updateViaCache:"none"})
   .then(refresh).catch(()=>{});
 return ()=>navigator.serviceWorker.removeEventListener("controllerchange",refresh);
}
export function useClientCache(){
 useEffect(()=>{
   if(location.protocol==="https:"||["127.0.0.1","localhost"].includes(location.hostname))return startWorker()
 },[]);
}
const mb=(bytes:number)=>(bytes/1048576).toFixed(1)+" MB";
export function DeviceCache(){
 const [ui,setUI]=useState(shell);
 const [summary,setSummary]=useState<Awaited<ReturnType<typeof materialStats>>>();
 const [problem,setProblem]=useState(false);
 const [pending,ask]=useState(false);
 const [busy,setBusy]=useState(false);
 const [notice,notify]=useState("");
 async function refresh(){
   if(busy)return;
   setBusy(true);setProblem(false);
   try{setSummary(await materialStats());setUI(shell)}
   catch{setProblem(true)}
   finally{setBusy(false)}
 }
 useEffect(()=>{
   let active=true;
   const sync=()=>{if(active)setUI(shell)};
   window.addEventListener("sain:cache",sync);
   void refresh();
   return()=>{active=false;window.removeEventListener("sain:cache",sync)};
 },[]);
 async function clear(){
   setBusy(true);
   try{await clearMaterial();setSummary(await materialStats());notify("已清除本机教材缓存，重新打开课程时按需加载。")}
   catch{setProblem(true)}
   finally{setBusy(false);ask(false)}
 }
 return <section className="device-cache">
  <div><strong><HardDrive size={16}/>本机缓存</strong><button aria-label="刷新缓存统计" disabled={busy} onClick={refresh}><RefreshCw size={14}/></button></div>
  <p>界面资源　{ui?ui.count+" 项 · "+mb(ui.bytes):"由系统管理"}</p>
  {problem?<p>本机暂时无法使用教材缓存，仍可联网学习。</p>:summary&&<>
   <p>已保存 {summary.count} 课 · {summary.audio} 段录音 · {mb(summary.bytes)}</p>
   <div><label><input type="checkbox" checked={summary.enabled} onChange={e=>{
     try{setCaching(e.target.checked);setSummary({...summary,enabled:e.target.checked});notify("下次打开课程时按新设置加载。")}
     catch{setProblem(true)}
   }}/> 自动缓存教材</label>
   {pending?<span><button onClick={clear} disabled={busy}>确认清除</button><button onClick={()=>ask(false)}>取消</button></span>:
    <button disabled={busy||!summary.bytes} onClick={()=>ask(true)}>清除缓存</button>}</div>
   <small>{pending?"仅清除当前账号的教材缓存，学习记录和草稿保留。":"本机教材最多 100 MB。登录和进度同步需要联网。"}</small>
   {notice&&<small role="status">{notice}</small>}
  </>}
 </section>;
}
