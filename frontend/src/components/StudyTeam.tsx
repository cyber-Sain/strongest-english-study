"use client";

import React, {useEffect, useRef, useState} from "react";
import {CalendarCheck2, Check, Copy, Gift, ListChecks, Mail, Plus, RefreshCw, UserPlus, Users} from "lucide-react";
import {checkAccount, studyFetch} from "@/lib/account";
import "./studyTeam.css";

type RuleKind = "checkin"|"minutes"|"lesson";
type Rule = {id:number;starts:string;title:string;kind:RuleKind;minutes:number;weekdays:number[]};
type Penalty = {rule:number;date:string;member:number;title:string;kind:RuleKind;minutes:number;state:"due"|"submitted"|"confirmed"|"waived"};
type Invite = {rule?:Rule;id:number;team:number;title:string;captain:string;size:number;expires:number};
type Progress = {checked:boolean;done:boolean;tasks:string[];seconds:number;totalSeconds:number;days:number;streak:number};
type Member = {id:number;name:string;me:boolean;leader:boolean;status:Progress|null};
type Reward = {id:number;title:string;days:number;mode:"total"|"streak";start:string;redeemed:string|null;recipients:number|null;values?:number[];unlocked?:boolean};
type Squad = {number:string;numberOpen:boolean;rule?:Rule;nextRule?:Rule;penalties:Penalty[];id:number;title:string;leader:boolean;members:Member[];rewards:Reward[]};
type Board = {today:string;team:Squad|null;invitations:Invite[];sent:{id:number;name:string|null;expires:number}[]};
type Command = {action:string;member?:number;missed?:string;condition?:RuleKind;minutes?:number;weekdays?:number[];team?:number;item?:number;text?:string;days?:number;mode?:string};
type Result = {preview?:Invite;code?:string};
const taskNames = ["背词打字","原声听读","英语听写","跟读与外教","输出练习","核对复盘"];
const keys = ["words","listen","dictation","speak","write","quiz"];
const privacy = "加入后，队员可互相查看账号名、任务进度、学习时长和打卡天数。补做记录仅队长和本人可见。笔记、录音和对话仅自己可见。";
const timeText = (s:number)=>s<60?s+" 秒":s<3600?Math.floor(s/60)+" 分":Math.floor(s/3600)+" 小时 "+Math.floor(s%3600/60)+" 分";
const expires = (n:number)=>new Date(n*1000).toLocaleString("zh-CN",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"});

async function service<T>(payload?:Command,notice=false):Promise<T>{
  const r=await studyFetch("/api/team"+(notice?"?notices=true":""),{
    cache:"no-store",method:payload?"POST":"GET",
    headers:payload?{"Content-Type":"application/json"}:undefined,
    body:payload?JSON.stringify(payload):undefined
  });
  if(!checkAccount())throw Error("账号已切换，请刷新。");
  const data=await r.json().catch(()=>null);
  if(!r.ok||!data)throw Error(typeof data?.detail==="string"?data.detail:r.status===401?"请重新登录自习室。":"暂时无法连接小队，请稍后刷新。");
  return data;
}

export function useTeamNotices(){
  const [count,setCount]=useState(0);
  useEffect(()=>{
    let live=true,seq=0;
    const update=()=>{
      if(document.hidden||location.port==="18135")return;
      const stamp=++seq;
      void service<{pending:number}>(undefined,true).then(x=>{if(live&&stamp===seq)setCount(x.pending||0)}).catch(()=>{});
    };
    update();
    const timer=window.setInterval(update,60000);
    window.addEventListener("team-notices",update);
    document.addEventListener("visibilitychange",update);
    return ()=>{live=false;clearInterval(timer);window.removeEventListener("team-notices",update);document.removeEventListener("visibilitychange",update)};
  },[]);
  return count;
}

export function CheckinWorkspace({children}:{children:React.ReactNode}){
  const [open,setOpen]=useState(false);
  const [count,setCount]=useState(0);
  useEffect(()=>{
    let live=true;
    if(location.hash==="#team"){setOpen(true);history.replaceState(history.state,"",location.pathname+location.search)}
    const refresh=()=>{if(!document.hidden&&!open)void service<{pending?:number;invitations?:Invite[]}>(undefined,true)
      .then(x=>{if(live)setCount(x.pending??x.invitations?.length??0)}).catch(()=>{})};
    refresh();
    const id=window.setInterval(refresh,30000);
    return ()=>{live=false;clearInterval(id)};
  },[open]);
  return <div className="st-wrap mx-auto max-w-6xl">
    <nav className="st-tabs" aria-label="打卡与组队">
      <button aria-pressed={!open} onClick={()=>setOpen(false)}><CalendarCheck2 size={17}/>个人打卡</button>
      <button aria-pressed={open} onClick={()=>setOpen(true)}><Users size={17}/>组队学习{!open&&count>0&&<b>{count} 个邀请</b>}</button>
    </nav>
    <div hidden={open}>{children}</div>
    {open&&<TeamPanel/>}
  </div>;
}

function MemberRow({member:m,remove}:{member:Member;remove?:()=>void}){
  const s=m.status;
  return <li className="st-person">
    <div className="st-identity">
      <span aria-hidden className={"st-avatar"+(m.me?" self":"")}>{Array.from(m.name)[0]?.toUpperCase()}</span>
      <div><strong>{m.name}</strong>{m.me&&<em>我</em>}{m.leader&&<em>队长</em>}
        <p>{!s?"状态待更新":s.checked?<span className="st-ok"><Check size={14}/>今日已打卡</span>:"今日未打卡"}</p></div>
    </div>
    {s?<><div className="st-tasks">
      <div><strong>{s.done?"今日任务已完成":s.tasks.length===6?"六项已勾选，待完成本课":"本课任务 "+s.tasks.length+" / 6"}</strong></div>
      <div className="st-task-list">{keys.map((key,i)=><span key={key} className={s.tasks.includes(key)?"is-done":""} title={taskNames[i]}>
        {s.tasks.includes(key)&&<Check size={11}/>}{["背词","听读","听写","口语","输出","复盘"][i]}</span>)}</div>
    </div>
    <div className="st-metrics">
      <div><small>今天学习</small><strong>{timeText(s.seconds)}</strong></div>
      <div><small>入队以来</small><strong>{timeText(s.totalSeconds)}</strong></div>
      <div><small>累计打卡</small><strong>{s.days} 天</strong></div>
      <div><small>连续打卡</small><strong>{s.streak} 天</strong></div>
    </div></>:<p className="st-sub">暂时未能读取进度，请稍后刷新。</p>}
    {remove&&<button className="st-link st-remove" onClick={remove} aria-label={"移出队员 "+m.name}>移出</button>}
  </li>;
}

const weekdays=["一","二","三","四","五","六","日"];
function conditionText(x:Rule|Penalty){
  return x.kind==="checkin"?"未打卡":x.kind==="lesson"?"未完成六项任务":"学习不足 "+x.minutes+" 分钟";
}
function describeRule(r:Rule){
  const days=r.weekdays.length===7?"每天":"每周"+r.weekdays.map(k=>weekdays[k-1]).join("、");
  return days+"，"+conditionText(r)+"时需补做「"+r.title+"」。";
}
type Confirm = (description:string,label:string,command:Command)=>void;
function RuleEditor({rule,confirm}:{rule?:Rule;confirm:Confirm}){
  const [choice,setChoice]=useState<RuleKind>(rule?.kind||"checkin");
  const [minutes,setMinutes]=useState(String(rule?.minutes||35));
  const [selected,select]=useState(rule?.weekdays||[1,2,3,4,5]);
  const [title,setTitle]=useState(rule?.title||"");
  return <details className="st-config">
    <summary>{rule?"修改惩罚规则":"设置惩罚规则"}</summary>
    <form onSubmit={e=>{
      e.preventDefault();
      const next={kind:choice,minutes:Number(minutes),title:title.trim(),weekdays:[...selected].sort(),id:0,starts:""};
      confirm(describeRule(next)+"规则从明天开始生效，今天和过去的记录不受影响。","保存规则",
        {action:"penalty",text:next.title,condition:choice,minutes:choice==="minutes"?next.minutes:35,weekdays:next.weekdays});
    }}>
      <div className="st-row">
        <label>触发条件<select value={choice} onChange={e=>setChoice(e.target.value as RuleKind)}>
          <option value="checkin">当天未打卡</option><option value="lesson">未完成六项任务</option><option value="minutes">学习时长不足</option>
        </select></label>
        {choice==="minutes"&&<label>每日最低分钟数<input type="number" min={1} max={1440} required inputMode="numeric" value={minutes} onChange={e=>setMinutes(e.target.value)}/></label>}
      </div>
      {choice==="lesson"&&<p>勾齐后请点「确认完成本课」或「完成今天这一段」，以课时完成记录为准。</p>}
      <fieldset className="st-weekdays"><legend>执行星期</legend>
        {weekdays.map((name,i)=><button key={name} type="button" aria-pressed={selected.includes(i+1)} aria-label={"星期"+name}
          onClick={()=>select(old=>old.includes(i+1)?old.filter(v=>v!==i+1):[...old,i+1])}>{name}</button>)}
      </fieldset>
      <label>自定义惩罚内容<input maxLength={80} required placeholder="例如，补听一段课文，并跟读 3 遍" value={title} onChange={e=>setTitle(e.target.value)}/></label>
      <div className="st-row"><button className="st-primary" disabled={!title.trim()||!selected.length}>保存规则</button>
        <small>{selected.length?"从明天起执行，仅在所选日期检查。":"请至少选择一天。"}</small></div>
    </form>
  </details>;
}

function PenaltyPanel({group,confirm}:{group:Squad;confirm:Confirm}){
  const {rule,nextRule}=group;
  const scheduled=rule?.id!==nextRule?.id;
  const entries=group.penalties||[];
  const open=entries.filter(x=>x.state==="due"||x.state==="submitted");
  const closed=entries.filter(x=>x.state==="confirmed"||x.state==="waived");
  function row(x:Penalty){
    const person=group.members.find(m=>m.id===x.member);
    const command={missed:x.date,member:x.member,item:x.rule};
    const prompt=person?.name+" · "+x.date+" · "+x.title;
    return <article key={[x.rule,x.member,x.date].join("-")} className="st-debt">
      <div className="st-title"><strong>{person?.name}{person?.me?"（我）":""} · {x.title}</strong>
        <p>{x.date} · {conditionText(x)}</p></div>
      <span className={x.state==="due"||x.state==="submitted"?"st-pending":"st-ok"}>
        {{due:"待补做",submitted:"待队长确认",confirmed:"已确认",waived:"已豁免"}[x.state]}</span>
      {person?.me&&x.state==="due"&&<button onClick={()=>confirm("已完成这次补做？提交后请队长确认。"+prompt,"标记已补做",{...command,action:"submit"})}>标记已补做</button>}
      {group.leader&&x.state==="submitted"&&<button className="st-primary" onClick={()=>confirm("确认队员已完成补做？"+prompt,"确认结清",{...command,action:"confirm"})}>确认结清</button>}
      {group.leader&&(x.state==="submitted"||x.state==="due")&&<button className="st-link" onClick={()=>confirm("本次将免除补做要求。"+prompt,"豁免本次",{...command,action:"waive"})}>豁免本次</button>}
    </article>;
  }
  return <section id="team-rules" className="st-card">
    <h2><ListChecks/>惩罚与补做 {open.length>0&&<span className="st-pending">{open.length} 项待处理</span>}</h2>
    <p>{rule?describeRule(rule):"当前没有生效的惩罚规则。"}</p>
    {scheduled&&<p className="st-rule-next">{nextRule?nextRule.starts+" 起，"+describeRule(nextRule):"从明天起暂停，今天仍执行原规则。"}</p>}
    <p>按北京时间结算，入队次日开始计算。未达标的队员次日会看到补做任务，由本人提交，队长确认或豁免。</p>
    {group.leader&&<>
      <RuleEditor key={nextRule?.id||"none"} rule={nextRule} confirm={confirm}/>
      {nextRule&&<button className="st-link" onClick={()=>confirm("从明天起暂停执行，保留已产生的补做记录。","暂停规则",{action:"pause"})}>暂停规则</button>}
    </>}
    {open.map(row)}
    {closed.length>0&&<details className="st-config"><summary>已结清记录 · {closed.length}</summary>{closed.map(row)}</details>}
  </section>;
}

function TeamPanel(){
  const [data,setData]=useState<Board>();
  const [error,setError]=useState(""),[note,setNote]=useState("");
  const [busy,setBusy]=useState(false),[refreshing,setRefreshing]=useState(false);
  const [teamTitle,setTeamTitle]=useState(""),[account,setAccount]=useState("");
  const [code,setCode]=useState(""),[share,setShare]=useState("");
  const [joinNumber,setJoinNumber]=useState("");
  const [numberError,setNumberError]=useState("");
  const [preview,setPreview]=useState<Invite>();
  const [reward,setReward]=useState(""),[days,setDays]=useState("7"),[mode,setMode]=useState("total");
  const [ask,setAsk]=useState<{message:string;cmd:Command;label:string}>();
  const alive=useRef(false),lock=useRef(false),generation=useRef(0);
  const dialog=useRef<HTMLDialogElement>(null);
  const group=data?.team;
  async function refresh(){
    const seq=++generation.current;
    setRefreshing(true);
    try{
      const board=await service<Board>();
      if(alive.current&&seq===generation.current){
        setData(board);setError("");
        if(!board.team?.leader||!board.sent.some(x=>!x.name))setShare("");
      }
    }catch(e){
      if(alive.current&&seq===generation.current){setError((e as Error).message);setData(undefined)}
    }finally{if(alive.current&&seq===generation.current)setRefreshing(false)}
  }
  useEffect(()=>{
    alive.current=true;
    const update=()=>{if(!document.hidden&&!lock.current)void refresh()};
    update();
    const timer=window.setInterval(update,30000);
    document.addEventListener("visibilitychange",update);
    return ()=>{alive.current=false;generation.current++;clearInterval(timer);document.removeEventListener("visibilitychange",update)};
  },[]);
  useEffect(()=>{
    if(ask&&!dialog.current?.open)dialog.current?.showModal();
    if(!ask)dialog.current?.close();
  },[ask]);
  async function act(cmd:Command,success=""){
    if(lock.current)return;
    lock.current=true;setBusy(true);setError("");setNote("");
    try{
      const result=await service<Result>({team:group?.id,...cmd});
      if(!alive.current)return;
      if(cmd.action==="preview"){setPreview(result.preview);return}
      setPreview(undefined);setCode("");setJoinNumber("");setNumberError("");
      if(result.code)setShare(result.code);
      if(cmd.action==="invite")setAccount("");
      if(cmd.action==="reward")setReward("");
      if(cmd.action==="create")setTeamTitle("");
      if(["disband","leave","revoke"].includes(cmd.action))setShare("");
      setNote(success);
      window.dispatchEvent(new Event("team-notices"));
      await refresh();
    }catch(e){
      if(alive.current){
        setNote("");setPreview(undefined);
        const message=(e as Error).message;
        await refresh();
        if(cmd.action==="join_number")setNumberError(message);
        else setError(message);
      }
    }finally{lock.current=false;if(alive.current)setBusy(false)}
  }
  function typeNumber(value:string){
    const digits=value.normalize("NFKC").replace(/[\s-]/g,"");
    setJoinNumber(digits);
    setNumberError("");setError("");setNote("");
    if(!/^[0-9]{0,9}$/.test(digits)){
      setNumberError("小队编号为 9 位数字。如果收到的是 12 位邀请码，请使用下方入口。");
      return;
    }
    if(digits.length===9)void act({action:"join_number",text:digits},"已通过小队编号加入，欢迎新队员！");
  }
  async function copyNumber(number:string){
    try{
      await navigator.clipboard.writeText(number);
      setNote("已复制小队编号，发给要加入的伙伴即可。");
    }catch{
      setNote("请选中小队编号，手动复制。");
    }
  }
  const confirm=(message:string,label:string,cmd:Command)=>setAsk({message,label,cmd:{...cmd,team:group?.id}});
  const accept=(iv:Invite,byCode:boolean)=><article key={iv.id} className="st-invite">
    <h3>{iv.title}</h3><p>队长 {iv.captain} · 当前 {iv.size} 人 · {expires(iv.expires)} 前有效</p>
    {iv.rule&&<p className="st-rule-next">入队次日起适用小队惩罚规则。{describeRule(iv.rule)}</p>}
    <p>{privacy} 同一时间只能加入一个小队，加入后将清除其他待处理邀请。</p>
    <div className="st-row"><button className="st-primary" onClick={()=>act({action:byCode?"join":"accept",team:iv.team,item:iv.id,text:byCode?code:""},"已加入小队。")}>确认加入</button>
    <button onClick={()=>byCode?setPreview(undefined):act({action:"decline",item:iv.id},"已婉拒邀请。")}>{byCode?"取消":"婉拒"}</button></div>
  </article>;
  const total=group?.members.length??0;
  const complete=group?.members.filter(m=>m.status?.done).length??0;
  const checked=group?.members.filter(m=>m.status?.checked).length??0;
  const seconds=group?.members.reduce((sum,m)=>sum+(m.status?.seconds||0),0)??0;
  return <section className="study-team" aria-labelledby="team-heading">
    <header className="st-header">
      <div><h1 id="team-heading">{group?.title||"我的学习小队"}</h1>
        <p>{group?data?.today+" · "+total+" 位队员 · 每 30 秒更新":"邀请熟悉的学习伙伴，约定一份一起完成的奖励。"}</p></div>
      <button onClick={()=>void refresh()} disabled={busy||refreshing}><RefreshCw size={15} className={refreshing?"animate-spin":""}/>刷新</button>
    </header>
    {error?<p role="alert" className="st-alert">{error}</p>:note&&<p role="status" className="st-success">{note}</p>}
    {!data&&!error&&<p role="status" className="st-sub">正在读取小队信息…</p>}
    <fieldset disabled={busy} className="st-body">
    {data&&!group&&<>
      {data.invitations.length>0&&<section className="st-card"><h2><Mail/>收到的邀请</h2>{data.invitations.map(iv=>accept(iv,false))}</section>}
      <div className="st-grid">
        <form className="st-card" onSubmit={e=>{e.preventDefault();void act({action:"create",text:teamTitle},"小队已创建，现在可以邀请队友了。")}}>
          <h2><Users/>创建小队</h2>
          <p>你将成为队长，可以邀请队员、设置共同奖励和惩罚。创建后其他待处理邀请会失效。</p>
          <label>小队名称<input required maxLength={30} placeholder="例如，早起英语小队" value={teamTitle} onChange={e=>setTeamTitle(e.target.value)}/></label>
          <button className="st-primary" disabled={!teamTitle.trim()}><Plus size={16}/>创建小队</button>
        </form>
        <section className="st-card st-join">
          <h2><UserPlus/>用小队编号加入</h2>
          <p id="st-auto-join">输入或粘贴完整的 9 位编号，将自动加入并与队友共享学习进度，其他待处理邀请随即失效。</p>
          <label>小队编号
            <input type="text" inputMode="numeric" autoComplete="off" autoCorrect="off" spellCheck={false}
              aria-describedby="st-auto-join st-number-help" aria-invalid={!!numberError} placeholder="输入 9 位数字"
              value={joinNumber} onChange={e=>typeNumber(e.target.value)}/>
          </label>
          <div id="st-number-help" aria-live="polite">
            {numberError?<p className="st-number-error">{numberError}</p>:
              <small>{busy&&joinNumber.length===9?"正在加入小队…":joinNumber?"还需输入 "+(9-joinNumber.length)+" 位数字":"填满 9 位后直接加入，无需队长审批。"}</small>}
          </div>
          <details className="st-config">
            <summary>收到 12 位一次性邀请码？</summary>
            <form onSubmit={e=>{e.preventDefault();void act({action:"preview",text:code})}}>
              <label>邀请码<input autoComplete="off" maxLength={24} placeholder="输入队长分享的 12 位邀请码" value={code} onChange={e=>{setCode(e.target.value);setPreview(undefined)}}/></label>
              <button disabled={!code.trim()}>查看邀请</button>
            </form>
            {preview&&accept(preview,true)}
          </details>
        </section>
      </div>
      <p className="st-sub">{privacy} 每人同时可加入一个小队。</p>
    </>}
    {group&&<>
      {group.number&&<div className="st-number">
        <div className="st-number-value">
          <span>小队编号</span>
          <code>{group.number.match(/.{1,3}/g)?.join(" ")}</code>
          {group.numberOpen&&<button type="button" onClick={()=>copyNumber(group.number)}><Copy size={14}/>复制编号</button>}
        </div>
        <small>{group.numberOpen?"固定编号，可重复使用。登录用户输入后会直接加入，请只分享给想邀请的人。":"编号入队已暂停，已有队员不受影响。"}</small>
        {group.leader&&<button type="button" className="st-link" onClick={()=>group.numberOpen?
          confirm("暂停后，其他人无法通过编号加入，站内邀请和一次性邀请码仍可使用。","暂停编号入队",{action:"close_number"}):
          act({action:"open_number"},"已恢复通过原编号自动加入。")}>{group.numberOpen?"暂停编号入队":"恢复编号入队"}</button>}
      </div>}
      <div className="st-summary">
        <div><small>今日任务完成</small><strong>{complete} / {total} 人</strong></div>
        <div><small>今日已打卡</small><strong>{checked} / {total} 人</strong></div>
        <div><small>全队今日学习</small><strong>{timeText(seconds)}</strong></div>
      </div>
      {group.penalties?.some(x=>x.state==="due"||x.state==="submitted")&&<p className="st-rule-next">有待处理的补做任务，<a href="#team-rules" onClick={e=>{e.preventDefault();document.getElementById("team-rules")?.scrollIntoView({block:"start"})}}>查看惩罚与补做</a></p>}
      <section className="st-card">
        <h2><Users/>队员进度</h2>
        <ul>{group.members.map(m=><MemberRow key={m.id} member={m} remove={group.leader&&!m.me?()=>confirm("移出 "+m.name+" 后，对方将停止共享进度，需重新邀请才能加入。","确认移出",{action:"remove",item:m.id}):undefined}/>)}</ul>
        <p>任务按当前课的六项勾选显示，完成当天课次或阶段才计入已完成。学习时长和打卡天数从入队当天算起。</p>
      </section>
      {group.leader&&<div className="st-grid">
        <section className="st-card">
          <h2><UserPlus/>邀请队员</h2>
          <form onSubmit={e=>{e.preventDefault();void act({action:"invite",text:account},"站内邀请已发送。对方可在「打卡组队」中确认。")}}>
            <label htmlFor="team-invite-account">对方的账号</label><div className="st-row">
              <input id="team-invite-account" placeholder="完整账号名" maxLength={64} required autoComplete="off" value={account} onChange={e=>setAccount(e.target.value)}/>
              <button className="st-primary" disabled={!account.trim()}>发站内邀请</button>
            </div>
          </form>
          <div className="st-row"><button onClick={()=>act({action:"code"})}>{data?.sent.some(x=>!x.name)?"换一个邀请码":"生成一次性邀请码"}</button>
            <small>单次使用，24 小时有效，换码后旧码失效。</small></div>
          {share&&<div className="st-row st-code"><code>{share}</code><button onClick={async()=>{
            try{await navigator.clipboard.writeText(share);setNote("邀请码已复制。")}catch{setNote("请选中邀请码手动复制。")}
          }}><Copy size={14}/>复制</button></div>}
          {data?.sent.map(inv=><div key={inv.id} className="st-sent"><span>{inv.name||"邀请码"} · {expires(inv.expires)} 到期</span>
             <button className="st-link" onClick={()=>act({action:"revoke",item:inv.id},"邀请已撤回。")}>撤回</button></div>)}
        </section>
        <form className="st-card" onSubmit={e=>{e.preventDefault();void act({action:"reward",text:reward,days:Number(days),mode},"已设定全队共同奖励。")}}>
          <h2><Gift/>设置共同奖励</h2>
          <label>奖励内容<input required maxLength={60} placeholder="例如，周六一起吃火锅" value={reward} onChange={e=>setReward(e.target.value)}/></label>
          <div className="st-row">
            <label>每个人都要<select value={mode} onChange={e=>setMode(e.target.value)}><option value="total">累计打卡</option><option value="streak">连续打卡</option></select></label>
            <label>目标天数<input type="number" required min={1} max={3650} step={1} inputMode="numeric" value={days} onChange={e=>setDays(e.target.value)}/></label>
            <button className="st-primary" disabled={!reward.trim()||!days}>添加奖励</button>
          </div>
        </form>
      </div>}
      <section className="st-card">
        <h2><Gift/>全队共同奖励</h2>
        <p>至少两人，当前队员全部达标才解锁。从奖励设置日和各自入队日中较晚的一天开始计算。连续打卡按各自最长连续天数计算。奖励由队长线下兑现，平台仅做记录。</p>
        {!group.rewards.length&&<p>{group.leader?"还没有奖励，在上方约定第一个目标吧。":"等待队长添加共同奖励。"}</p>}
        {group.rewards.map(r=><article key={r.id} className="st-reward">
          <div className="st-row"><div className="st-title"><h3>{r.title}</h3>
            <p>{r.mode==="streak"?"连续":"累计"}打卡 {r.days} 天 · {r.start} 起</p></div>
            <strong className={r.redeemed||r.unlocked?"st-ok":"st-target"}>{r.redeemed?"已兑现 · "+r.recipients+" 人":r.unlocked?"全员达标 · 已解锁":total<2?"等待队友加入":(r.values?.filter(n=>n>=r.days).length||0)+" / "+total+" 人达标"}</strong>
          </div>
          {r.redeemed?<p>兑现于 {r.redeemed}</p>:<>
            {group.members.map((m,i)=>{
              const v=r.values?.[i]||0;
              return <div key={m.id} className="st-progress"><span>{m.name}</span>
                <progress aria-label={m.name+" 的打卡进度"} value={Math.min(v,r.days)} max={r.days}/>
                <span>{m.status?(v>=r.days?"已达标":v+" / "+r.days+" 天"):"待更新"}</span>
              </div>
            })}
            {group.leader&&<div className="st-row">
              {r.unlocked&&<button className="st-primary" onClick={()=>confirm("确认已向全体队员兑现「"+r.title+"」？平台将保留这条记录。","标记已兑现",{action:"redeem",item:r.id})}>标记已兑现</button>}
              <button className="st-link" onClick={()=>confirm("停止「"+r.title+"」后，小队将不再追踪这项奖励。","停止奖励",{action:"archive",item:r.id})}>停止此奖励</button>
            </div>}
          </>}
        </article>)}
      </section>
      <PenaltyPanel group={group} confirm={confirm}/>
      <div className="st-footer"><small>{privacy}</small>
        <button className="st-link" onClick={()=>group.leader?confirm("解散后所有队员将停止共享，小队奖励和邀请不再显示。个人学习记录保留。","解散小队",{action:"disband"}):confirm("退出后将停止共享，重新加入会重新计算组队天数。个人学习记录保留。","退出小队",{action:"leave"})}>{group.leader?"解散小队":"退出小队"}</button>
      </div>
    </>}
    </fieldset>
    <dialog ref={dialog} onCancel={()=>setAsk(undefined)} aria-label={ask?.label}>
      <h2>{ask?.label}</h2><p>{ask?.message}</p>
      <div className="st-row"><button autoFocus onClick={()=>setAsk(undefined)}>取消</button>
      <button className="st-primary" disabled={busy} onClick={()=>{if(ask)void act(ask.cmd,"已更新小队记录。");setAsk(undefined)}}>{ask?.label}</button></div>
    </dialog>
  </section>;
}
