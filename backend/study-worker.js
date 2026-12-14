/* The gateway prepends the active UI revision and file hashes. */
'use strict';
const UI='sain-ui-v3-'+PACK.build;
const origin=self.location.origin;
const key=url=>new URL(url,origin).href;
async function saveUI(cache,url,bytes){
  const meta=PACK.files[url];
  if(!meta||meta.bytes!==bytes.byteLength)return false;
  const sum=await crypto.subtle.digest('SHA-256',bytes);
  const hex=Array.from(new Uint8Array(sum),x=>x.toString(16).padStart(2,'0')).join('');
  if(meta.sha!==hex)return false;
  await cache.put(key(url),new Response(bytes,{headers:{'Content-Type':meta.type,'Content-Length':String(meta.bytes),'X-Sain-Cache':'interface'}}));
  return true;
}
async function staticResource(request,url){
  let store;
  try{
    store=await caches.open(UI);
    const cached=await store.match(key(url));
    if(cached)return cached;
  }catch{}
  const r=await fetch(request);
  if(r.ok&&store&&r.status===200){
    try{await saveUI(store,url,await r.clone().arrayBuffer())}catch{}
  }
  return r;
}
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  await self.clients.claim();
  for(const name of await caches.keys()){
    if(name.startsWith('sain-ui-')&&name!==UI)await caches.delete(name);
  }
})()));
// Never put login, learner pages or data/API responses in the app shell cache.
self.addEventListener('fetch',event=>{
  const req=event.request,url=new URL(req.url);
  if(req.method!=='GET'||url.origin!==origin)return;
  if(Object.prototype.hasOwnProperty.call(PACK.files,url.pathname)){
    event.respondWith(staticResource(req,url.pathname));return;
  }
  if(req.mode==='navigate'){
    event.respondWith(fetch(req).catch(()=>new Response(OFFLINE,{headers:{
      'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'
    }})));
  }
});
let warming;
async function warm(){
  const cache=await caches.open(UI);
  const urls=Object.keys(PACK.files);
  async function next(){
    while(urls.length){
      const url=urls.shift();
      if(await cache.match(key(url)))continue;
      const r=await fetch(url,{cache:'force-cache',credentials:'same-origin'});
      if(r.status===200) await saveUI(cache,url,await r.arrayBuffer());
    }
  }
  await Promise.all([next(),next(),next()]);
}
self.addEventListener('message',event=>{
  if(event.origin&&event.origin!==origin)return;
  if(event.data?.type!=='warm'&&event.data?.type!=='status')return;
  const reply=data=>event.ports[0]?.postMessage(data);
  event.waitUntil((async()=>{
    if(event.data.type==='warm'){
      if(!warming)warming=warm().finally(()=>{warming=null});
      await warming;
    }
    const cached=await (await caches.open(UI)).keys();
    const bytes=cached.reduce((v,k)=>v+(PACK.files[new URL(k.url).pathname]?.bytes||0),0);
    reply({count:cached.length,bytes,build:PACK.build});
  })().catch(()=>reply({error:true})));
});
