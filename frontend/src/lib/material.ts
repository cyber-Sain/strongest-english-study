import {useEffect,useState} from "react";
import {checkAccount,studyFetch,personalStorage} from "./account";

// The only persisted payloads are a catalogue without state, textbook lesson
// text, and original course MP3s. Never cache a response with learner history.
const LIMIT=100*1024*1024, TRACK=12*1024*1024;
const utf8=new TextEncoder();
const kind="resources";
type RecordData={id:string;iv:Uint8Array;data:ArrayBuffer;size:number;used:number};
let dbPromise:Promise<IDBDatabase>|undefined;
let key:CryptoKey|undefined;
let authorized=0,epoch=0;
let writes:Promise<void>=Promise.resolve();
let sessionKey="";
const inflight=new Map<string,Promise<Blob|null>>();
function database(){
  if(!dbPromise)dbPromise=new Promise<IDBDatabase>((resolve,reject)=>{
    const req=indexedDB.open("SainStudyMaterial-v1",1);
    req.onupgradeneeded=()=>{
      req.result.createObjectStore(kind,{keyPath:"id"}).createIndex("summary",["id","used","size"]);
    };
    req.onsuccess=()=>{
      req.result.onversionchange=()=>{req.result.close();dbPromise=undefined};
      resolve(req.result)
    };
    req.onerror=req.onblocked=()=>{dbPromise=undefined;reject(Error("storage"))};
  });
  return dbPromise;
}
async function run<T>(mode:IDBTransactionMode,op:(store:IDBObjectStore)=>IDBRequest<T>):Promise<T>{
  const db=await database();
  return new Promise<T>((resolve,reject)=>{
    const transaction=db.transaction(kind,mode);
    const request=op(transaction.objectStore(kind));
    transaction.oncomplete=()=>resolve(request.result);
    transaction.onabort=transaction.onerror=()=>reject(Error("storage"));
  });
}
function enabled(){
  try{return typeof indexedDB!=="undefined"&&globalThis.location?.port!=="18135"&&!!crypto.subtle&&personalStorage.getItem("material.enabled")!=="0"}
  catch{return false}
}
async function unlock(res:Response){
  const raw=res.headers.get("x-sain-material");
  if(!res.ok||!raw||!/^[0-9a-f]{64}$/.test(raw)||!enabled()||!checkAccount()){
    key=undefined;sessionKey="";authorized=0;return;
  }
  if(sessionKey!==raw){
    const data=Uint8Array.from(raw.match(/../g)!,v=>parseInt(v,16));
    key=await crypto.subtle.importKey("raw",data,"AES-GCM",false,["encrypt","decrypt"]);
    sessionKey=raw;
    epoch++;
  }
  authorized=Date.now();
}
function available(){
  return !!key&&enabled()&&checkAccount()&&Date.now()-authorized<90000;
}
function prefix(){
  // Per-account namespace. The key is kept exclusively in page memory.
  return profileLabel()+":";
}
function profileLabel(){
  const label=document.cookie.split(";").map(s=>s.trim()).find(x=>x.startsWith("sain_profile="))?.slice(13);
  if(!label||!/^(main|[a-f0-9]{32})$/.test(label))throw Error("missing profile");
  return label;
}
async function read(name:string){
  if(!available()||!key)return;
  try{
    const id=prefix()+name;
    const row=await run<RecordData|undefined>("readonly",s=>s.get(id));
    if(!row)return;
    const data=await crypto.subtle.decrypt({name:"AES-GCM",iv:new Uint8Array(row.iv),additionalData:utf8.encode(id)},key,row.data);
    if(available())return new Uint8Array(data);
  }catch{/* Storage refusal or a changed account/catalogue falls back to the server. */}
}
async function entries(){
  const db=await database();
  return new Promise<{id:string;used:number;size:number}[]>((ok,no)=>{
    const tx=db.transaction(kind,"readonly");
    const list:{id:string;used:number;size:number}[]=[];
    const request=tx.objectStore(kind).index("summary").openKeyCursor();
    request.onsuccess=()=>{
      const c=request.result;if(!c)return;
      const [id,used,size]=c.key as [string,number,number];list.push({id,used,size});c.continue();
    };
    tx.oncomplete=()=>ok(list);tx.onabort=tx.onerror=()=>no(Error("storage"));
  });
}
function save(name:string,bytes:Uint8Array,version=epoch){
  const currentKey=key;
  if(!available()||!currentKey||bytes.byteLength>TRACK)return Promise.resolve();
  writes=writes.then(async()=>{
    if(!available()||epoch!==version)return;
    const id=prefix()+name,iv=crypto.getRandomValues(new Uint8Array(12));
    const data=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:utf8.encode(id)},currentKey,new Uint8Array(bytes));
    const rows=(await entries()).filter(v=>v.id!==id).sort((a,b)=>a.used-b.used);
    let total=rows.reduce((t,v)=>t+v.size,data.byteLength);
    for(const row of rows){
      if(total<=LIMIT)break;
      if(row.id.endsWith(":catalog"))continue;
      await run("readwrite",s=>s.delete(row.id));total-=row.size;
    }
    if(available()&&version===epoch&&total<=LIMIT){
      await run("readwrite",s=>s.put({id,iv,data,size:data.byteLength,used:Date.now()}));
    }
  }).catch(()=>{});
  return writes;
}
export async function clearMaterial(){
  epoch++;await writes;
  const scope=prefix();
  for(const row of await entries())if(row.id.startsWith(scope))await run("readwrite",s=>s.delete(row.id));
}
export async function materialStats(){
  const scope=prefix();
  const rows=(await entries()).filter(row=>row.id.startsWith(scope));
  return {count:rows.filter(r=>r.id.includes(":lesson/")).length,
    audio:rows.filter(r=>r.id.includes(":mp3/")).length,
    bytes:rows.reduce((sum,r)=>sum+r.size,0),enabled:enabled()};
}
export function setCaching(on:boolean){
  personalStorage.setItem("material.enabled",on?"1":"0");
  if(!on){key=undefined;sessionKey="";authorized=0;epoch++}
}
async function getJSON(name:string){
  const bytes=await read(name);
  if(bytes)try{return JSON.parse(new TextDecoder().decode(bytes))}catch{}
}
export async function courseRead(route:string,init:RequestInit){
  const remote=(name:string)=>studyFetch("/api/nce/"+name,init);
  const isLesson=/^lesson\/[1-4]-\d{3}$/.test(route);
  if(!enabled()||(!isLesson&&route!=="home"&&route!=="state"))return remote(route);
  if(route==="home"){
    let cached=false;
    try{cached=!!await run("readonly",s=>s.count(prefix()+"catalog"))}catch{}
    if(cached){
      const state=await remote("state");
      await unlock(state).catch(()=>{});
      if(!state.ok)return state;
      const catalog=await getJSON("catalog");
      if(catalog?.books&&catalog?.stages){
        return new Response(JSON.stringify({...catalog,state:await state.json()}),{headers:{"Content-Type":"application/json"}});
      }
    }
  }
  if(isLesson){
    const local=await getJSON(route);
    if(local?.id===route.slice(7))return new Response(JSON.stringify(local),{headers:{"Content-Type":"application/json"}});
  }
  const response=await remote(route);
  if(!isLesson)await unlock(response).catch(()=>{});
  if(response.ok&&available()&&route!=="state"){
    try{
      const data=await response.clone().json();
      if(route==="home")void save("catalog",utf8.encode(JSON.stringify({books:data.books,stages:data.stages})));
      else if(data.id===route.slice(7))void save(route,utf8.encode(JSON.stringify(data)));
    }catch{}
  }
  return response;
}
function audioBlob(url:string,token:string){
  const label="mp3/"+token;
  const job=inflight.get(label);
  if(job)return job;
  const version=epoch;
  const task=(async()=>{
    const stored=await read(label);
    if(stored)return new Blob([stored],{type:"audio/mpeg"});
    if(!available())return null;
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),18000);
    try{
      const res=await studyFetch(url,{cache:"no-store",signal:controller.signal});
      const size=Number(res.headers.get("Content-Length"));
      if(res.status!==200||!res.headers.get("Content-Type")?.startsWith("audio/mpeg")||size>TRACK){
        await res.body?.cancel();return null;
      }
      let buf:ArrayBuffer;
      if(!size&&res.body){
        const stream=res.body.getReader(),chunks:Uint8Array[]=[];
        let count=0;
        while(true){
          const {value,done}=await stream.read();
          if(done)break;
          count+=value.byteLength;
          if(count>TRACK){await stream.cancel();return null}
          chunks.push(value);
        }
        const data=new Uint8Array(count);
        let offset=0;
        for(const chunk of chunks){data.set(chunk,offset);offset+=chunk.byteLength}
        buf=data.buffer;
      }else buf=await res.arrayBuffer();
      if(!buf.byteLength||(size&&buf.byteLength!==size)||!checkAccount())return null;
      void save(label,new Uint8Array(buf),version);
      return new Blob([buf],{type:"audio/mpeg"});
    }finally{clearTimeout(timer)}
  })().catch(()=>null).finally(()=>inflight.delete(label));
  inflight.set(label,task);
  return task;
}
export function useBookAudio(url:string|undefined){
  const [loaded,set]=useState<{url:string;source:string}>();
  const token=url?.match(/^\/api\/nce\/file\/([a-z0-9]+)$/i)?.[1];
  // The loopback server already has the original MP3 on this computer.
  // Let the media element request ranges instead of waiting on a full Blob.
  const useLocal=!!url&&!!token&&enabled()&&!!key&&globalThis.location?.port!=="18134";
  useEffect(()=>{
    if(!url||!token||!useLocal)return;
    let live=true,object="";
    void audioBlob(url,token).then(blob=>{
      if(!live)return;
      if(blob)object=URL.createObjectURL(blob);
      set({url,source:object||url});
    });
    return()=>{live=false;if(object)URL.revokeObjectURL(object)};
  },[url,token,useLocal]);
  if(!useLocal)return url;
  return loaded?.url===url?loaded.source:undefined;
}
