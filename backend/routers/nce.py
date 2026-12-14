"""New Concept routes. The client passes catalogue IDs, never filesystem paths."""
from datetime import date,timedelta
import json
from typing import Literal
from uuid import uuid4
from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import FileResponse
from pydantic import BaseModel,Field
from database import db_session,get_learning_settings,set_learning_setting,today_date_str
from services.nce import ROOT,catalog,get_lesson,main_audio,mark,target,exam
from services.tts_service import synthesize_speech

router=APIRouter(prefix="/api/nce",tags=["教材"])

def summary(conn):
    today=today_date_str()
    progress={r["lesson"]:dict(r) for r in conn.execute("SELECT * FROM nce_progress")}
    for p in progress.values():p["flags"]=json.loads(p["flags"])
    settings=get_learning_settings(conn)
    current=settings.get("nce_current","1-001")
    tests=[dict(r) for r in conn.execute("""SELECT id,day,stage,score,passed FROM nce_tests ORDER BY id DESC""")]
    wrong=[dict(r) for r in conn.execute("""SELECT d.lesson,d.item,d.answer,d.score,d.day
        FROM nce_dictation d JOIN (SELECT max(id) id FROM nce_dictation GROUP BY lesson,item) t ON t.id=d.id
        WHERE d.score<100 ORDER BY d.id DESC""")]
    days=[dict(r) for r in conn.execute("""SELECT day,lesson,action FROM nce_activity
        WHERE action IN ('phase','complete','review','test','dictation','skip','start') ORDER BY id""")]
    typed={r[0]:r[1] for r in conn.execute("""SELECT p.lesson_id,COUNT(*) FROM lesson_practice p
        JOIN lesson_words l ON p.word_id=l.word_id AND l.lesson_id=p.lesson_id
        WHERE p.typed=1 AND l.is_core=1 AND p.date_str=? GROUP BY p.lesson_id""",(today,))}
    return dict(today=today,current=current,progress=progress,tests=tests,wrong=wrong,days=days,
                typed=typed,weekly=int(settings.get("nce_weekly","5")),lastBatch=settings.get("nce_last_batch",""))


@router.get("/home")
def home():
    data=catalog()
    books=[]
    for b in data["books"]:
        books.append(dict(id=b["id"],name=b["name"],level=b["level"],size=b["size"],wordCount=b["wordCount"],
           phases=b["phases"],lessons=[{k:l[k] for k in ("id","title","zh","number","stage","core","drill","focus","book")} for l in b["lessons"]]))
    with db_session() as conn:
        return dict(books=books,stages=list(data["stages"].values()),state=summary(conn))


@router.get("/state")
def state():
    with db_session() as conn:return summary(conn)


@router.get("/lesson/{key}")
def detail(key:str):
    l=get_lesson(key)
    b=catalog()["books"][l["book"]-1]
    with db_session() as conn:
        media=conn.execute("SELECT media_id FROM nce_media WHERE lesson=?",(key,)).fetchone()
        if not media:raise HTTPException(409,"教材尚未完成索引")
    glossary=catalog()["lexicon"][str(l["book"])]
    return dict(**l,media=media[0],docs=b['docs'],words=[dict(word=w,meaning=glossary[w],
        ipa=catalog()['cards'][w]['uk_phonetic'] or catalog()['cards'][w]['us_phonetic']) for w in l['terms']])


@router.get("/file/{token}")
def file(token:str):
    rel=catalog()["files"].get(token)
    if not rel:raise HTTPException(404,"资料不在本套教材目录")
    p=(ROOT/rel).resolve()
    if not p.is_relative_to(ROOT.resolve()) or p.suffix.lower() not in {".mp3",".pdf"} or not p.is_file():
        raise HTTPException(404,"请检查教材目录是否仍在原位置")
    return FileResponse(p, media_type="audio/mpeg" if p.suffix.lower()==".mp3" else "application/pdf",
                        headers={"Cache-Control":"private, max-age=86400"})


def set_current(conn,l):
    set_learning_setting(conn,"nce_current",l['id'])
    set_learning_setting(conn,"active_wordbook_id",f"ncebook_{l['book']}")
    set_learning_setting(conn,"active_unit_index",str(l['number']))


def event(conn,lesson,action,details=""):
    conn.execute("INSERT INTO nce_activity(day,lesson,action,detail) VALUES(?,?,?,?)",
                 (today_date_str(),lesson,action,details))


class Change(BaseModel):
    action:Literal["select","skip","start","restore","undo","flag","finish","review","again","pace","next"]
    key:str
    value:str=""
    phase:int=0


@router.post("/change")
def change(req:Change):
    key=req.key
    l=get_lesson(key)
    day=date.fromisoformat(today_date_str())
    def after(n):return (day+timedelta(days=n)).isoformat()
    with db_session() as c:
        c.execute("BEGIN IMMEDIATE")
        c.execute("INSERT OR IGNORE INTO nce_progress(lesson) VALUES(?)",(key,))
        row=c.execute("SELECT * FROM nce_progress WHERE lesson=?",(key,)).fetchone()
        action=req.action
        if action=="pace":
            if req.value not in {"4","5","6"}:raise HTTPException(400,"请选择每周 4 至 6 天")
            set_learning_setting(c,"nce_weekly",req.value)
        elif action=="select":
            set_current(c,l)
        elif action=="undo":
            batch=get_learning_settings(c).get("nce_last_batch","")
            if batch:
                c.execute("UPDATE nce_progress SET status=CASE WHEN flags='{}' AND phase=0 THEN 'new' ELSE 'learning' END,batch=NULL WHERE status='skipped' AND batch=?",(batch,))
                set_learning_setting(c,"nce_last_batch","")
        elif action=="restore":
            c.execute("""UPDATE nce_progress SET status=CASE WHEN flags='{}' AND phase=0 THEN 'new' ELSE 'learning' END,
                       batch=NULL WHERE lesson=? AND status='skipped'""",(key,))
            set_current(c,l)
        elif action in ("skip","start"):
            batch=uuid4().hex
            keys=list(catalog()["items"])
            items=keys[:keys.index(key)] if action=="start" else [key]
            for item in items:
                c.execute("""INSERT INTO nce_progress(lesson,status,batch) VALUES(?,'skipped',?)
                   ON CONFLICT(lesson) DO UPDATE SET status='skipped',batch=excluded.batch
                   WHERE status IN ('new','learning')""",(item,batch))
            if c.execute("SELECT 1 FROM nce_progress WHERE batch=?",(batch,)).fetchone():
                set_learning_setting(c,"nce_last_batch",batch)
            if action=="start":
                c.execute("UPDATE nce_progress SET status='new',batch=NULL WHERE lesson=? AND status='skipped'",(key,))
                set_current(c,l)
            event(c,key,action,batch)
        elif action=="flag":
            if req.value not in ("listen","speak","read","write","dictation","words","quiz"):
                raise HTTPException(400,"未知任务")
            if row["status"] not in ("completed","skipped") and row["phase"]==req.phase:
                flags=json.loads(row["flags"])
                flags[req.value]=not flags.get(req.value,False)
                c.execute("UPDATE nce_progress SET flags=?,status='learning' WHERE lesson=?",(json.dumps(flags),key))
        elif action=="finish":
            if req.phase!=row["phase"] or row["status"] in ("completed","skipped"):
                raise HTTPException(409,"进度已变更，请刷新。")
            if not all(json.loads(row["flags"]).get(k) for k in ("words","listen","dictation","speak","write","quiz")):
                raise HTTPException(400,"请先逐项确认今天的六项任务。")
            if row["phase"]+1<len(catalog()["books"][l["book"]-1]["phases"]):
                c.execute("UPDATE nce_progress SET phase=phase+1,status='learning',flags='{}' WHERE lesson=?",(key,))
                event(c,key,"phase",str(req.phase))
            else:
                c.execute("UPDATE nce_progress SET status='completed',completed=?,due=?,repeats=0 WHERE lesson=?",
                       (day.isoformat(),after(1),key))
                event(c,key,'complete')
        elif action in ("review","again"):
            due=row["due"]
            if row["status"]!="completed":raise HTTPException(409,"先完成本课。跳过的课可以恢复后再学。")
            advance=action=="review" and (not due or due<=day.isoformat())
            reps=0 if action=="again" else row["repeats"]+int(advance)
            next_due=after(1) if action=="again" else (after([1,6,14,30][min(reps,3)]) if advance else due)
            c.execute("UPDATE nce_progress SET due=?,repeats=? WHERE lesson=?",(next_due,reps,key))
            event(c,key,"review",action)
        if action in ("skip","next"):
            choices=list(catalog()['items'])
            blocked={r[0] for r in c.execute("SELECT lesson FROM nce_progress WHERE status IN ('completed','skipped')")}
            at=choices.index(key)
            next_key=next((k for k in choices[at+1:]+choices[:at] if k not in blocked),key)
            set_current(c,get_lesson(next_key))
        return summary(c)


class Submission(BaseModel):
    lesson:str
    item:str
    text:str=Field(min_length=1,max_length=1200)


@router.post("/dictation")
def dictate(req:Submission):
    l=get_lesson(req.lesson)
    if not req.text.strip():raise HTTPException(400,"请先写下听到的内容。")
    result=mark(target(l,req.item),req.text)
    with db_session() as c:
        c.execute("""INSERT INTO nce_dictation(day,lesson,item,score,submitted,answer)
                     VALUES(?,?,?,?,?,?)""",(today_date_str(),req.lesson,req.item,result["score"],req.text,result["answer"]))
        event(c,req.lesson,"dictation",req.item)
        count=c.execute("""SELECT COUNT(DISTINCT item) FROM nce_dictation
             WHERE lesson=? AND day=? AND score>=80""",(req.lesson,today_date_str())).fetchone()[0]
        if count>=3:
            c.execute("INSERT OR IGNORE INTO nce_progress(lesson) VALUES(?)",(req.lesson,))
            c.execute("""UPDATE nce_progress SET status='learning',flags=json_set(flags,'$.dictation',json('true'))
                WHERE lesson=? AND status IN ('learning','new')""",(req.lesson,))
    return dict(**result,count=count)


@router.get("/test/{stage}")
def get_test(stage:str):
    with db_session() as c:
        attempt=c.execute("SELECT COUNT(*) FROM nce_tests WHERE stage=?",(stage,)).fetchone()[0]
    qs=exam(stage,attempt)
    return dict(attempt=attempt,questions=[{k:v for k,v in q.items() if k not in ("word","answer")} for q in qs])


@router.get("/test/{stage}/sound/{idx}")
async def sound(stage:str,idx:int,attempt:int=Query(ge=0)):
    if not 0<=idx<4:raise HTTPException(404)
    path,kind=await synthesize_speech(exam(stage,attempt)[idx]["word"],speed=.92)
    return FileResponse(path,media_type=kind)


class Paper(BaseModel):
    stage:str
    attempt:int=Field(ge=0)
    answers:list[str]=Field(min_length=10,max_length=10)
    oral:bool
    writing:bool


@router.post("/test")
def score_test(req:Paper):
    qs=exam(req.stage,req.attempt)
    results=[]
    for q,a in zip(qs,req.answers):
        if len(a)>1200:raise HTTPException(400,"答案过长")
        if q['kind']=="choice":
            results.append(dict(answer=q['answer'],score=100 if a==q['answer'] else 0))
        else:results.append(mark(q["answer"],a))
    score=round(sum(r['score'] for r in results)/len(qs))
    passed=score>=80 and req.oral and req.writing
    with db_session() as c:
        c.execute("BEGIN IMMEDIATE")
        if c.execute("SELECT count(*) FROM nce_tests WHERE stage=?",(req.stage,)).fetchone()[0]!=req.attempt:
            raise HTTPException(409,"这份试卷已提交，请重新进入测试。")
        record=dict(results=results,**req.model_dump())
        c.execute("INSERT INTO nce_tests(day,stage,score,passed,detail) VALUES(?,?,?,?,?)",
           (today_date_str(),req.stage,score,passed,json.dumps(record,ensure_ascii=False)))
        event(c,qs[0]['lesson'],'test',req.stage)
    return dict(score=score,passed=passed,results=results)


@router.get("/test-history/{test_id}")
def history(test_id:int):
    with db_session() as c:
        row=c.execute("SELECT * FROM nce_tests WHERE id=?",(test_id,)).fetchone()
    if not row:raise HTTPException(404)
    rec=json.loads(row['detail'])
    return dict(score=row["score"],passed=bool(row["passed"]),questions=exam(row["stage"],rec["attempt"]),**rec)
