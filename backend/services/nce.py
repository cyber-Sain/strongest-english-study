"""Local course catalogue, review calendar and server-scored listening tasks."""
import json
import re
from datetime import date,timedelta
from functools import lru_cache
from config import settings
from fastapi import HTTPException

ROOT = settings.course_dir / "assets"
CONTENT = settings.course_dir / "catalog.json"


@lru_cache(maxsize=1)
def catalog():
    if not CONTENT.is_file():
        return dict(books=[], items={}, stages={}, files={}, lexicon={}, cards={})
    data = json.loads(CONTENT.read_text("utf8"))
    data["items"] = {l["id"]:l for b in data["books"] for l in b["lessons"]}
    data["stages"] = {}
    for b in data["books"]:
        for n, name in enumerate(b["stages"], 1):
            sid = f'{b["id"]}-{n}'
            data["stages"][sid] = dict(id=sid,title=name,book=b["id"],number=n,
                lessons=[x["id"] for x in b["lessons"] if x["stage"]==n])
    return data


def get_lesson(key):
    item=catalog()["items"].get(key)
    if not item:raise HTTPException(404,"找不到这节课")
    return item


def main_audio(l):
    return l["audio"].get("us") or l["audio"]["drill"]


def add_media(conn,b,l):
    audio=main_audio(l)
    row=conn.execute("SELECT media_id FROM nce_media WHERE lesson=?",(l["id"],)).fetchone()
    if row:
        media = row[0]
        conn.execute("""UPDATE media_items SET title=?, file_path=?,duration_sec=?,cefr_level=?,
                     description=?,target_words_json=?,grammar_notes_json=? WHERE id=?""",
                     (f'{b["id"]} 册 · L{l["number"]} {l["title"]}',audio["file"]+".mp3",audio["duration"],
                      b["level"],l["task"],json.dumps(l["core"]),json.dumps([dict(title=l["focus"],
                      pattern=l["evidence"],explanation_zh=l["tip"])],ensure_ascii=False),media))
        conn.execute("UPDATE nce_media SET asset=? WHERE media_id=?",(audio["file"],media))
        conn.execute("DELETE FROM subtitles WHERE media_id=?", (media,))
    else:
        media=conn.execute("""
          INSERT INTO media_items(title,file_path,media_type,duration_sec,wordbook_id,unit_index,
                 cefr_level,category,source_tag,description,target_words_json,grammar_notes_json,training_track)
          VALUES (?,?,'audio',?,?,?,?,?,'教材原声',?,?,?,'textbook')
        """,(f'{b["id"]} 册 · L{l["number"]} {l["title"]}',audio["file"]+".mp3",audio["duration"],
             f'ncebook_{b["id"]}',l["number"],b["level"],"句型操练" if l["drill"] else "课文",
             l["task"],json.dumps(l["core"]),json.dumps([dict(title=l["focus"],pattern=l["evidence"],explanation_zh=l["tip"])],ensure_ascii=False))).lastrowid
        conn.execute("INSERT INTO nce_media VALUES(?,?,?)",(l["id"],media,audio["file"]))
    lines=audio["lines"]
    conn.executemany("INSERT INTO subtitles(media_id,seq_index,start_time,end_time,text) VALUES (?,?,?,?,?)",
      [(media,i,t,lines[i+1][0] if i+1<len(lines) else audio["duration"],text) for i,(t,text) in enumerate(lines)])


def tokens(s):
    return re.findall(r"[a-z0-9]+(?:'[a-z]+)?",s.lower().replace("’","'").replace("‘","'").replace("'", "'"))


def mark(answer,submitted):
    a,b=tokens(answer),tokens(submitted)
    # Token-level Levenshtein with a backtrace: repeated words are counted, punctuation is ignored.
    if not a or len(b)>220:raise HTTPException(400,"请按句作答")
    dp=[list(range(len(b)+1))]
    for i,t in enumerate(a,1):
        row=[i]
        for j,u in enumerate(b,1):
            row.append(min(dp[-1][j-1]+int(t!=u),row[-1]+1,dp[-1][j]+1))
        dp.append(row)
    i,j=len(a),len(b)
    diff=[]
    while i or j:
        if i and j and dp[i][j]==dp[i-1][j-1]+int(a[i-1]!=b[j-1]):
            diff.append(["ok" if a[i-1]==b[j-1] else "wrong",a[i-1],b[j-1]])
            i-=1;j-=1
        elif i and dp[i][j]==dp[i-1][j]+1:
            diff.append(["miss",a[i-1],""]);i-=1
        else:
            diff.append(["extra","",b[j-1]]);j-=1
    return dict(score=max(0,round(100*(1-dp[-1][-1]/len(a)))),diff=diff[::-1],answer=answer)


def target(l,item):
    prefix,_,raw=item.partition("-")
    if prefix not in ["w","s"] or not raw.isdigit():raise HTTPException(400,"无效题号")
    idx=int(raw)
    items=l["terms"] if prefix=="w" else main_audio(l)["lines"]
    if idx>=len(items):raise HTTPException(400,"题目超出范围")
    return items[idx] if prefix=="w" else items[idx][1]


def exam(stage,attempt):
    g=catalog()["stages"].get(stage)
    if not g:raise HTTPException(404,"无此阶段")
    import random
    rand=random.Random(stage+'-'+str(attempt))
    pool=[get_lesson(key) for key in g["lessons"]]
    rand.shuffle(pool)
    questions=[]
    for i in range(10):
        l=pool[i%len(pool)]
        audio=main_audio(l)
        if i<4:
            word=rand.choice(l["core"])
            q=dict(kind="word",text="听写单词或短语",answer=word,word=word)
        elif i<7:
            seq=rand.choice(l["dictation"])
            q=dict(kind="line",text="听写这句话，大小写和标点不计分",file=audio["file"],start=audio["lines"][seq][0],
              end=audio["lines"][seq+1][0] if seq+1<len(audio["lines"]) else audio["duration"],answer=audio["lines"][seq][1])
        else:
            gloss=catalog()["lexicon"][str(l["book"])]
            word=rand.choice(l["core"])
            others = list(dict.fromkeys(gloss[w] for x in pool for w in x["terms"] if gloss[w]!=gloss[word]))
            rand.shuffle(others)
            options = [gloss[word]] + others[:3]
            rand.shuffle(options)
            q=dict(kind="choice",text="选择本课词义 · "+word,answer=gloss[word],options=options)
        questions.append(dict(**q,lesson=l['id']))
    return questions
