"""Non-destructive course installation. Keep prior dictionary and FSRS rows addressable by ID."""
import hashlib
import json

from models import WordDetail
from services.fsrs_service import create_initial_card_json

SCHEMA = """
CREATE TABLE IF NOT EXISTS nce_progress(
    lesson TEXT PRIMARY KEY, status TEXT DEFAULT 'new', phase INTEGER DEFAULT 0,
    completed TEXT, due TEXT, repeats INTEGER DEFAULT 0, flags TEXT DEFAULT '{}', batch TEXT);
CREATE TABLE IF NOT EXISTS nce_activity(
    id INTEGER PRIMARY KEY, day TEXT, lesson TEXT, action TEXT, detail TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS nce_dictation(
    id INTEGER PRIMARY KEY, day TEXT, lesson TEXT, item TEXT, score INTEGER,
    submitted TEXT, answer TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS idx_nce_dictation_item ON nce_dictation(lesson,item,id);
CREATE TABLE IF NOT EXISTS nce_tests(
    id INTEGER PRIMARY KEY, day TEXT, stage TEXT, score INTEGER, passed INTEGER, detail TEXT);
CREATE TABLE IF NOT EXISTS nce_media(
    lesson TEXT PRIMARY KEY, media_id INTEGER UNIQUE REFERENCES media_items(id) ON DELETE CASCADE, asset TEXT);
CREATE TABLE IF NOT EXISTS lesson_words (
  lesson_id TEXT NOT NULL, wordbook_id TEXT NOT NULL REFERENCES wordbooks(id),
  unit_index INTEGER NOT NULL, word_id INTEGER NOT NULL REFERENCES words(id),
  order_index INTEGER NOT NULL, is_core INTEGER NOT NULL, context TEXT NOT NULL,
  PRIMARY KEY (lesson_id,word_id)
);
CREATE INDEX IF NOT EXISTS idx_lesson_unit ON lesson_words(wordbook_id,unit_index,order_index);
CREATE INDEX IF NOT EXISTS idx_lesson_word ON lesson_words(word_id);
CREATE TABLE IF NOT EXISTS lesson_practice (
  date_str TEXT NOT NULL, lesson_id TEXT NOT NULL, word_id INTEGER NOT NULL,
  rating INTEGER NOT NULL, typed INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(date_str,lesson_id,word_id)
);
CREATE TABLE IF NOT EXISTS prior_dictionary (
  word_id INTEGER PRIMARY KEY, snapshot TEXT NOT NULL
);
CREATE VIEW IF NOT EXISTS study_books AS
  SELECT * FROM wordbooks WHERE is_builtin=0 OR id='my_notebook'
  OR id IN (SELECT DISTINCT wordbook_id FROM lesson_words)
  OR NOT EXISTS (SELECT 1 FROM lesson_words);
CREATE VIEW IF NOT EXISTS study_words AS
  SELECT * FROM words WHERE NOT EXISTS (SELECT 1 FROM lesson_words) OR id IN (
     SELECT DISTINCT word_id FROM wordbook_words WHERE wordbook_id IN (SELECT id FROM study_books)
  );
CREATE VIEW IF NOT EXISTS unit_words AS
  SELECT wordbook_id,word_id,unit_index,order_index FROM lesson_words
  UNION ALL SELECT wordbook_id,word_id,unit_index,order_index FROM wordbook_words
    WHERE wordbook_id NOT IN (SELECT DISTINCT wordbook_id FROM lesson_words);
"""


def install(conn, bundle):
    """Upsert only learning material. No deletes of learner-created or legacy data."""
    raw=bundle.read_bytes()
    version=hashlib.sha256(raw).hexdigest()
    saved=conn.execute("SELECT value FROM learning_settings WHERE key='nce_catalog_version'").fetchone()
    if saved and saved[0]==version:
        return
    data=json.loads(raw)
    from services.nce import add_media
    # Lesson IDs are stable progress keys. Refuse a different collection in the same learner store.
    collection = conn.execute("SELECT value FROM learning_settings WHERE key='study_collection'").fetchone()
    if collection and collection[0]!=data["collection"]:
        raise ValueError("This data directory belongs to a different course. Set STUDY_DATA_DIR to a new directory.")
    conn.execute("INSERT OR IGNORE INTO learning_settings VALUES ('study_collection',?)", (data["collection"],))
    keys={l["id"] for b in data["books"] for l in b["lessons"]}
    if any(row[0] not in keys for row in conn.execute("SELECT lesson FROM nce_media")):
        raise ValueError("The new course removes an existing lesson. Use a separate data directory.")
    books=data["books"]
    cards=data["cards"]
    by_word={r["word"]:r for r in conn.execute("SELECT * FROM words")}
    word_ids={}
    for w,detail in cards.items():
        validated=WordDetail.model_validate(detail)
        if not validated.definitions or not validated.root_analysis:
            raise ValueError(f"Incomplete course card: {w}")
        first=validated.definitions[0]
        fields=(validated.us_phonetic or validated.uk_phonetic, f"{first.pos} {first.meaning_zh}".strip(),
                validated.examples[0].en if validated.examples else "", json.dumps(detail,ensure_ascii=False))
        if w in by_word:
            r=by_word[w]
            wid=r["id"]
            if r["source"] not in ("custom","listening","word_family"):
                conn.execute("INSERT OR IGNORE INTO prior_dictionary VALUES (?,?)",
                             (wid,json.dumps(dict(r),ensure_ascii=False)))
                conn.execute("""UPDATE words SET phonetic=?,meaning=?,example_sentence=?,detail_json=?,
                             enriched_at=CURRENT_TIMESTAMP,source='nce_local' WHERE id=?""", (*fields,wid))
        else:
            card,due=create_initial_card_json()
            wid=conn.execute("""INSERT INTO words (word,phonetic,meaning,example_sentence,detail_json,
                enriched_at,source,fsrs_card_json,due_date) VALUES (?,?,?,?,?,CURRENT_TIMESTAMP,'nce_local',?,?)""",
                (w,*fields,card,due)).lastrowid
        word_ids[w]=wid
    for stage,b in enumerate(books):
        bid=f"ncebook_{b['id']}"
        conn.execute("""INSERT INTO wordbooks(id,name,subtitle,category,cefr_level,stage_order,unit_size,description)
            VALUES (?,?,?,?,?,?,1,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,subtitle=excluded.subtitle,
            category=excluded.category,cefr_level=excluded.cefr_level,stage_order=excluded.stage_order""",
            (bid,"第 "+str(b["id"])+" 册 · "+b["name"],f'{len(b["lessons"])} 课 · 与英语跟学同步',
             "nce", b["level"], stage+1 if stage<5 else 0,
             "每课先学核心词与实用语块，可切换到全课词汇。"))
        conn.execute("DELETE FROM lesson_words WHERE wordbook_id=?",(bid,))
        conn.execute("DELETE FROM wordbook_words WHERE wordbook_id=?",(bid,))
        for unit,l in enumerate(b["lessons"],1):
            glossary=data["lexicon"][str(b["id"])]
            core=set(l["core"])
            for n,w in enumerate(l["terms"]):
                wid=word_ids[w]
                ctx={"zh":glossary[w],"word":w}
                conn.execute("INSERT INTO lesson_words VALUES (?,?,?,?,?,?,?)",
                    (l["id"],bid,unit,wid,n,int(w in core),json.dumps(ctx,ensure_ascii=False)))
                conn.execute("INSERT OR IGNORE INTO wordbook_words VALUES (?,?,?,?)",(bid,wid,unit,n))
            add_media(conn,b,l)
        for n,w in enumerate(data["lexicon"][str(b["id"])]):
            conn.execute("INSERT OR IGNORE INTO wordbook_words VALUES (?,?,?,?)",(bid,word_ids[w],0,100000+n))
    if not saved:
        conn.execute("INSERT OR REPLACE INTO learning_settings VALUES ('active_wordbook_id',?)",("ncebook_1",))
        conn.execute("INSERT OR REPLACE INTO learning_settings VALUES ('active_unit_index','1')")
    conn.execute("INSERT OR REPLACE INTO learning_settings VALUES ('nce_catalog_version',?)",(version,))
