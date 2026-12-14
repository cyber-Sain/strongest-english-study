"""Progress-only protocol for the local runtime. No media files or database copies."""
from datetime import date
import json
import re
import hashlib

from database import db_session
from services.nce import catalog

VERSION=1
SETTINGS={'nce_current','nce_weekly','nce_last_batch','active_wordbook_id','active_unit_index','daily_new_limit','daily_review_limit'}
COUNTS={'vocab_seconds','listening_seconds','speaking_seconds','words_reviewed','new_words_learned','speaking_turns','bonus_new'}
# Names and columns are fixed here, never supplied by a remote client.
MAPS={
 'nce_progress':('lesson','status phase completed due repeats flags batch'),
 'learning_settings':('key','value'),
 'daily_logs':('date_str','vocab_seconds listening_seconds speaking_seconds words_reviewed checked_in checked_in_at note new_words_learned speaking_turns bonus_new'),
 'lesson_practice':('date_str lesson_id word','rating typed'),
 'words':('word','fsrs_card_json due_date last_reviewed_at')
}
LOGS={
 'nce_activity':'day lesson action detail created_at',
 'nce_dictation':'day lesson item score submitted answer created_at',
 'nce_tests':'day stage score passed detail',
 'review_events':'word rating is_new date_str reviewed_at',
 'shadow_attempts':'lesson seq_index target_text spoken_text overall_score accuracy_score clarity_score completeness_score fluency_score detail_json created_at'
}

def encoded(data):
    return json.dumps(data,ensure_ascii=False,sort_keys=True,separators=(',',':'))

def key_for(row,fields):
    return encoded([row[k] for k in fields.split()])

def rows(c,table):
    if table=='lesson_practice':
        return c.execute("SELECT p.date_str,p.lesson_id,w.word,p.rating,p.typed FROM lesson_practice p JOIN words w ON p.word_id=w.id")
    if table=='shadow_attempts':
        return c.execute("SELECT s.*,m.lesson FROM shadow_attempts s JOIN nce_media m ON m.media_id=s.media_id ORDER BY s.id")
    if table=='words':
        return c.execute("""SELECT word,fsrs_card_json,due_date,last_reviewed_at FROM words
           WHERE last_reviewed_at IS NOT NULL AND id IN (SELECT word_id FROM lesson_words)""")
    if table=='review_events':
        return c.execute("SELECT * FROM review_events WHERE word_id IN (SELECT word_id FROM lesson_words) ORDER BY id")
    return c.execute("SELECT * FROM "+table+(" ORDER BY id" if table in LOGS else ""))

def state(c):
    output={}
    for table,(pk,fields) in MAPS.items():
        data={}
        for r in rows(c,table):
            if table=='learning_settings' and r['key'] not in SETTINGS:continue
            if table=='learning_settings' and r['key']=='active_wordbook_id' and r['value'] not in ('ncebook_1','ncebook_2','ncebook_3','ncebook_4'):continue
            data[key_for(r,pk)]={k:r[k] for k in (pk+" "+fields).split()}
        output[table]=data
    for table,fields in LOGS.items():
        output[table]=[{k:r[k] for k in ('id '+fields).split()} for r in rows(c,table)]
    return output

def revision(st):
    return hashlib.sha256(encoded(st).encode()).hexdigest()

def delta(before,after):
    changes={}
    for t in MAPS:
        diff=[[before[t].get(k),r] for k,r in after[t].items() if before[t].get(k)!=r]
        if diff:changes[t]=diff
    for t in LOGS:
        last=max((r['id'] for r in before[t]),default=0)
        new=[{k:v for k,v in row.items() if k!='id'} for row in after[t] if row['id']>last]
        if new:changes[t]=new
    return changes

def validate(table,row):
    if not isinstance(row,dict):raise ValueError()
    columns=(' '.join(MAPS[table]) if table in MAPS else LOGS[table]).split()
    if set(row)!=set(columns):raise ValueError("fields")
    for k,v in row.items():
        if v is not None and not isinstance(v,(str,int,float)):raise ValueError()
        if isinstance(v,str) and len(v)>(200000 if k=='detail' or k=='detail_json' else 12000):raise ValueError()
        if k in COUNTS|{'repeats','phase','seq_index','rating','typed','checked_in','is_new','passed'} and (
            type(v)!=int or not 0<=v<=10000000):raise ValueError("range")
        if k in ('date_str','day') or k in ('due','completed') and v:date.fromisoformat(v)
        if k in ('lesson','lesson_id') and v not in catalog()['items']:raise ValueError('lesson')
        if k=='stage' and v not in catalog()['stages']:raise ValueError("stage")
        if k=='rating' and v not in range(1,5):raise ValueError()
        if k in ('fsrs_card_json','detail_json') and v and not isinstance(json.loads(v),dict):raise ValueError()
    if table=='nce_progress':
        if row['status'] not in ('new','learning','skipped','completed') or row['phase']>2:raise ValueError()
        flags=json.loads(row['flags'])
        if not isinstance(flags,dict) or any(type(x)!=bool for x in flags.values()):raise ValueError()
    if table=='nce_tests':
        report=json.loads(row['detail'])
        if not isinstance(report,dict) or 'attempt' not in report:raise ValueError()
    if table=='learning_settings':
        k,v=row['key'],row['value']
        if k not in SETTINGS or not isinstance(v,str):raise ValueError()
        if k=='nce_current' and v not in catalog()['items']:raise ValueError()
        if k=='active_wordbook_id' and not re.fullmatch(r'ncebook_[1-4]',v):raise ValueError()
        if k=='nce_weekly' and v not in ('4','5','6'):raise ValueError()
        if k in ('active_unit_index','daily_new_limit','daily_review_limit') and not re.fullmatch(r'[0-9]{1,5}',v):raise ValueError()

def insert(c,table,row,*,mirror=False):
    r=dict(row)
    if table=='words':
        c.execute("""UPDATE words SET fsrs_card_json=?,due_date=?,last_reviewed_at=?
                  WHERE word=? AND id IN (SELECT word_id FROM lesson_words)""",
                  (r['fsrs_card_json'],r['due_date'],r['last_reviewed_at'],r['word']))
        return
    if table in ('lesson_practice','review_events'):
        word=c.execute("SELECT id FROM words WHERE word=? AND id IN (SELECT word_id FROM lesson_words)",(r['word'],)).fetchone()
        if not word:return
        r['word_id']=word[0]
        if table=='lesson_practice':r.pop('word')
    if table=='shadow_attempts':
        media=c.execute('SELECT media_id FROM nce_media WHERE lesson=?',(r.pop('lesson'),)).fetchone()
        if not media:return
        r['media_id']=media[0]
    keys=list(r)
    values=[r[k] for k in keys]
    sql='INSERT INTO '+table+'('+','.join(keys)+') VALUES ('+','.join('?' for _ in keys)+')'
    if table in MAPS or mirror:
        sql+=' ON CONFLICT DO UPDATE SET '+','.join(k+'=excluded.'+k for k in keys)
    c.execute(sql,values)

def combine(table,was,local,now):
    if not now or now==was:return local
    old=was or {}
    out={**now,**{k:v for k,v in local.items() if v!=old.get(k)}}
    if table=='daily_logs':
        for k in COUNTS:out[k]=int(now[k] or 0)+max(0,int(local[k] or 0)-int(old.get(k) or 0))
        if now['checked_in']:
            out['checked_in']=1;out['checked_in_at']=now['checked_in_at']
        if now['note'] and local['note'] and now['note']!=old.get('note') and local['note']!=old.get('note') and local['note']!=now['note']:
            out['note']=(now['note']+'\n'+local['note'])[:12000]
    if table=='words' and (now['last_reviewed_at'] or '')>=(local['last_reviewed_at'] or ''):return now
    if table=='lesson_practice':out['typed']=max(now['typed'],local['typed'])
    if table=='nce_progress':
        if now['status']=='completed' and local['status']!='completed':return now
        if now['phase']>local['phase']:return now
        if now['phase']==local['phase']:
            prev=json.loads(old.get('flags','{}'))
            current=json.loads(now['flags'])
            for k,v in json.loads(local['flags']).items():
                if v!=prev.get(k):current[k]=v
            out['flags']=encoded(current)
        out['repeats']=max(now['repeats'],local['repeats'])
    return out

def apply(c,operation,changes):
    if not re.fullmatch('[0-9a-f]{32}',operation) or set(changes)-MAPS.keys()-LOGS.keys():raise ValueError('operation')
    c.execute("CREATE TABLE IF NOT EXISTS device_receipts(op TEXT PRIMARY KEY,at TEXT DEFAULT CURRENT_TIMESTAMP)")
    if c.execute('SELECT 1 FROM device_receipts WHERE op=?',(operation,)).fetchone():return
    current=state(c)
    for t,changeset in changes.items():
        if not isinstance(changeset,list) or len(changeset)>10000:raise ValueError()
        if t in MAPS:
            for old,new in changeset:
                validate(t,new)
                identity=key_for(new,MAPS[t][0])
                if old is not None:
                    validate(t,old)
                    if key_for(old,MAPS[t][0])!=identity:raise ValueError()
                merged=combine(t,old,new,current[t].get(identity))
                validate(t,merged)
                insert(c,t,merged)
        else:
            for new in changeset:
                validate(t,new)
                insert(c,t,new)
    c.execute('INSERT INTO device_receipts(op) VALUES (?)',(operation,))

def mirror(c,snapshot):
    """Reconcile only synchronized rows in the portable learner DB, never the server DB."""
    if set(snapshot)!=MAPS.keys()|LOGS.keys():raise ValueError("Unknown state format")
    for t,(pk,fields) in MAPS.items():
        for row in snapshot[t].values():
            if set(row)!=set((pk+" "+fields).split()):raise ValueError()
            insert(c,t,row,mirror=True)
    for t,fields in LOGS.items():
        for row in snapshot[t]:
            if set(row)!=set(('id '+fields).split()):raise ValueError()
            insert(c,t,row,mirror=True)
