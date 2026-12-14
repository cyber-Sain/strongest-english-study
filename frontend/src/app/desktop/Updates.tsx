"use client";
import {studyFetch} from "@/lib/account";
import React,{useCallback,useEffect,useRef,useState} from "react";
import {ArrowDownToLine, CheckCircle2, Laptop, RefreshCw, X} from "lucide-react";

type Platform="macos-arm64"|"windows-x64";
type Asset={url:string;filename:string;bytes:number;sha256:string;notes:string[]};
type Release={schema:number;version:string;date:string;webBuild:string|null;files:Record<Platform,Asset>};
const names:Record<Platform,string>={"macos-arm64":"Mac · Apple 芯片","windows-x64":"Windows · x64"};
const channels=Object.keys(names) as Platform[];
const pattern=/^\d+\.\d+\.\d+$/;
const versionOf=(ua:string)=>{
  const raw=ua.match(/SainStudyDesktop\/(\d+\.\d+(?:\.\d+)?)/)?.[1]||"";
  return raw&&raw.split(".").length===2?raw+".0":raw;
};
export function newer(latest:string,current:string){
  if(!pattern.test(latest)||!pattern.test(current))return false;
  const a=latest.split(".").map(Number),b=current.split(".").map(Number);
  for(let i=0;i<3;i++)if(a[i]!==b[i])return a[i]>b[i];
  return false;
}
function valid(info:Release){
  return info?.schema===1&&pattern.test(info.version)&&channels.every(key=>{
    const f=info.files?.[key];
    return f&&Number.isSafeInteger(f.bytes)&&f.bytes>0&&/^[0-9a-f]{64}$/.test(f.sha256)
      &&f.url==="/api/desktop/download/"+key+"/"+f.sha256&&Array.isArray(f.notes);
  });
}
export function useUpdates(){
  const ua=typeof navigator==="undefined"?"":navigator.userAgent;
  const current=versionOf(ua);
  const [standalone,installed]=useState(false);
  const platform:Platform=ua.includes("Macintosh")?"macos-arm64":"windows-x64";
  const [release,setRelease]=useState<Release>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [open,setOpen]=useState(false);
  const last=useRef(0), running=useRef<AbortController|null>(null);
  const check=useCallback(async()=>{
    if(running.current)return;
    const ctrl=new AbortController();
    running.current=ctrl;
    const timer=window.setTimeout(()=>ctrl.abort(),12000);
    setBusy(true);setError("");
    try{
      const res=await studyFetch("/api/desktop/updates",{cache:"no-store",signal:ctrl.signal});
      if(res.status===401){setError("登录已过期，请重新登录自习室。");return}
      if(!res.ok)throw Error();
      const info=await res.json() as Release;
      if("sourceOnly" in info && info.sourceOnly){
        setError("当前为开源自建版，请从项目仓库获取更新。");
        last.current=Date.now();
        return;
      }
      if(!valid(info))throw Error();
      if(running.current===ctrl){setRelease(info);last.current=Date.now()}
    }catch{
      if(running.current===ctrl)setError("暂时无法检查更新，请检查网络后重试。");
    }finally{
      window.clearTimeout(timer);
      if(running.current===ctrl){running.current=null;setBusy(false)}
    }
  },[]);
  const show=useCallback(()=>{setOpen(true);void check()},[check]);
  const close=useCallback(()=>{
    setOpen(false);
    if(location.hash==="#updates")history.replaceState(history.state,"",location.pathname+location.search);
  },[]);
  useEffect(()=>{
    if(location.origin==="http://127.0.0.1:18135")return;
    const app=window.matchMedia("(display-mode: standalone)").matches ||
      (navigator as Navigator & {standalone?:boolean}).standalone===true;
    installed(app);
    const link=()=>{if(location.hash==="#updates")show()};
    const poll=()=>{if((app||current)&&!document.hidden&&Date.now()-last.current>=600000)void check()};
    link();poll();
    const timer=app||current?window.setInterval(poll,600000):undefined;
    window.addEventListener("hashchange",link);window.addEventListener("focus",poll);
    return ()=>{
      window.removeEventListener("hashchange",link);window.removeEventListener("focus",poll);
      window.clearInterval(timer);running.current?.abort();running.current=null;
    };
  },[show,current,check]);
  const native=!!release&&newer(release.version,current);
  const web=(standalone||!!current)&&!!release?.webBuild&&!!process.env.NEXT_PUBLIC_SAIN_BUILD&&release.webBuild!==process.env.NEXT_PUBLIC_SAIN_BUILD;
  return {release,busy,error,open,show,close,check,platform,current,native,web,available:native||web};
}
export function UpdateCenter({updates:u}:{updates:ReturnType<typeof useUpdates>}){
  const dialog=useRef<HTMLDialogElement>(null);
  const [selected,setSelected]=useState<Platform>(u.platform);
  useEffect(()=>{
    const el=dialog.current!;
    el.showModal();return ()=>el.close();
  },[]);
  const file=u.release?.files[selected];
  const mac=selected==="macos-arm64";
  return <dialog ref={dialog} className="sain-update" aria-labelledby="sain-update-title"
    onCancel={e=>{e.preventDefault();u.close()}} onClick={e=>{if(e.target===e.currentTarget)u.close()}}>
    <div>
     <header><h2 id="sain-update-title"><Laptop size={20}/>客户端更新</h2>
       <button aria-label="关闭更新窗口" onClick={u.close}><X size={18}/></button></header>
     <div className="su-line">
       <div>{u.current?"本机版本 "+u.current:"最强英语自习室"}{u.release&&<strong>桌面版 {u.release.version}</strong>}</div>
       <button disabled={u.busy} onClick={()=>void u.check()}><RefreshCw size={15}/>{u.busy?"检查中…":"检查更新"}</button>
     </div>
     {u.error&&<p role="alert">{u.error} {u.error.includes("登录")&&<a href="/">重新登录</a>}</p>}
     {u.web&&<section><b>学习界面有更新</b><p>请先完成当前听写、录音或测试，再重新载入。此项更新无需安装。</p>
       <button onClick={()=>{u.close();window.location.reload()}}>重新载入学习界面</button></section>}
     {file&&u.release&&<>
       {u.current&&<p className="su-state"><CheckCircle2 size={16}/>{u.native?"有新的客户端版本可用":"客户端已是最新版本"}</p>}
       <nav>{channels.map(key=><button key={key} aria-pressed={key===selected} onClick={()=>setSelected(key)}>{names[key]}</button>)}</nav>
       <h3>{names[selected]}　{u.release.version}<small>{u.release.date}</small></h3>
       <ul>{file.notes.map(note=><li key={note}>{note}</li>)}</ul>
       {!u.error&&<a className="su-download" href={file.url} download={file.filename}><ArrowDownToLine size={17}/>下载 {mac?"Mac":"Windows"} 版　{Math.ceil(file.bytes/1024)} KB</a>}
       <p>{mac?"下载后按 ⌘Q 退出旧版。解压 ZIP，将新应用拖到“应用程序”并替换旧版。":"下载后关闭旧客户端，保留原文件名并替换原目录下的 EXE。请保持服务器窗口运行。"}</p>
       <details><summary>文件校验与签名</summary><code>SHA-256　{file.sha256}</code><p>{mac?"使用本地签名，尚未经过 Apple 公证。":"此版本未使用商业发行者签名。"}</p></details>
     </>}
    </div>
  </dialog>
}
