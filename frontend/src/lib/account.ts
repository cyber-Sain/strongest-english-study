/** The server authorizes every request. This label only separates browser state. */
function current(){
 if(typeof document==="undefined")return "";
 const tag=document.cookie.split(";").map(t=>t.trim()).find(t=>t.startsWith("sain_profile="))?.slice(13)??"";
 return /^(main|[0-9a-f]{32})$/.test(tag)?tag:"";
}
const initial=current();
export function checkAccount(){
 if(initial!==current()){
    window.location.replace("/course");
    return false;
 }
 return true;
}
function scope(key:string){
 if(initial!==current())throw Error("账号已切换，请刷新。");
 // Existing drafts and playback positions belong to the original learner.
 return initial==="main"||!initial?key:"sain.profile."+initial+"."+key;
}
export const personalStorage={
 getItem:(key:string)=>localStorage.getItem(scope(key)),
 setItem:(key:string,value:string)=>localStorage.setItem(scope(key),value),
 removeItem:(key:string)=>localStorage.removeItem(scope(key))
};
export function studyFetch(url:string,init:RequestInit={}){
 if(!checkAccount())return Promise.reject(Error("账号已切换，请刷新。"));
 const headers=new Headers(init.headers);
 if(initial)headers.set("X-Study-Profile",initial);
 return fetch(url,{...init,headers});
}
