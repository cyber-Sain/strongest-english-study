"""Compile a user's manifest into the private runtime catalogue. No network access."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Annotated, Literal

import av
from pydantic import BaseModel, ConfigDict, Field

from models import WordDetail, WordDefinition, RootAnalysis, WordExample
from services.nce import tokens

Text = Annotated[str, Field(min_length=1, max_length=1000)]
Resource = Literal["student", "teacher", "notes", "workbook", "exercise", "answers", "color"]


class Entry(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, allow_inf_nan=False)


class Word(Entry):
    word: Text
    meaning: Text
    pos: str = ""
    uk: str = ""
    us: str = ""
    example: str = ""
    memory_tip: str = ""
    core: bool = True


class Track(Entry):
    file: Text
    lines: list[tuple[float, Text]] = Field(min_length=1)


class Lesson(Entry):
    title: Text
    zh: str = ""
    focus: Text
    tip: Text
    task: Text
    question: Text
    answer: Text
    audio: Track
    alternate: Track | None = None
    words_audio: Text | None = None
    words: list[Word] = Field(min_length=2)
    dictation: list[int] | None = None
    pages: dict[Resource, Annotated[int, Field(ge=1)]] = {}


class Book(Entry):
    name: Text
    level: Literal["A1", "A2", "B1", "B2", "C1", "C2"]
    stage_size: int = Field(default=10, ge=1, le=999)
    stages: list[Text] = []
    phases: list[Text] = Field(default=["听读与表达"], min_length=1, max_length=3)
    docs: dict[Resource, Text] = {}
    lessons: list[Lesson] = Field(min_length=1, max_length=999)


class Manifest(Entry):
    collection: str = Field(pattern=r"^[a-z0-9][a-z0-9_-]{0,63}$")
    books: list[Book] = Field(min_length=1, max_length=4)


def compile_course(folder: Path) -> dict:
    source = Manifest.model_validate_json((folder/"manifest.json").read_text(encoding="utf-8-sig"))
    root = (folder/"assets").resolve()
    files, cards, lexicon, books = {}, {}, {}, []
    media_cache = {}

    def asset(name, suffix=".mp3"):
        if (name, suffix) in media_cache:
            return media_cache[(name, suffix)]
        rel = Path(name)
        p = (root/rel).resolve()
        if (rel.is_absolute() or not p.is_relative_to(root) or not p.is_file()
                or p.suffix.lower() != suffix):
            raise ValueError(f"找不到合法的 {suffix} 文件：{name}")
        digest = hashlib.sha256(p.relative_to(root).as_posix().encode("utf-8"))
        with p.open("rb") as fp:
            for block in iter(lambda: fp.read(1024*1024), b""):
                digest.update(block)
        token = digest.hexdigest()
        files[token] = p.relative_to(root).as_posix()
        duration = 0
        if suffix == ".mp3":
            with p.open("rb") as audio, av.open(audio, format="mp3", options={"protocol_whitelist":"pipe"}) as stream:
                duration = round(sum(f.samples / f.sample_rate for f in stream.decode(audio=0)), 3)
            if duration <= 0:
                raise ValueError(f"音频没有可播放的内容：{name}")
        elif suffix == ".pdf":
            with p.open("rb") as fp:
                if b"%PDF-" not in fp.read(1024):
                    raise ValueError(f"PDF 文件头不正确：{name}")
        media_cache[(name, suffix)] = (token, duration)
        return token, duration

    def track(data):
        token, duration = asset(data.file)
        last = -1
        for at, text in data.lines:
            if not (0 <= at < duration and at > last) or not tokens(text):
                raise ValueError(f"字幕起点须递增、在音频时长内，并包含英文或数字：{data.file}，{at} 秒")
            last = at
        return dict(file=token, duration=duration, lines=data.lines, estimated=False)

    for book_no, book in enumerate(source.books, 1):
        size = book.stage_size
        count = (len(book.lessons)+size-1)//size
        labels = book.stages or [f"阶段 {n+1}" for n in range(count)]
        if len(labels) != count:
            raise ValueError(f"第 {book_no} 册需要 {count} 个阶段名称")
        docs = {name:asset(filename, ".pdf")[0] for name, filename in book.docs.items()}
        glossary = lexicon[str(book_no)] = {}
        lessons = []
        for n, lesson in enumerate(book.lessons, 1):
            key = f"{book_no}-{n:03d}"
            audio = dict(us=track(lesson.audio))
            if lesson.alternate:
                audio["uk"] = track(lesson.alternate)
            if lesson.words_audio:
                audio["word"] = asset(lesson.words_audio)[0]
            if lesson.pages.keys() - docs.keys():
                raise ValueError(f"{key} 引用了未声明的 PDF")
            lines = lesson.audio.lines
            seq = lesson.dictation if lesson.dictation is not None else list(range(min(3,len(lines))))
            if not seq or len(set(seq)) != len(seq) or not all(0 <= i < len(lines) for i in seq):
                raise ValueError(f"{key} 的 dictation 必须是有效且不重复的字幕下标")
            terms, core = [], []
            for w in lesson.words:
                word = " ".join(w.word.split()).lower()
                if word in terms or not tokens(word):
                    raise ValueError(f"{key} 有重复或无效的词条：{word}")
                if word in glossary and glossary[word] != w.meaning:
                    raise ValueError(f"{key} 的 {word} 存在不同的同册释义，请统一或合并")
                terms.append(word)
                if w.core:
                    core.append(word)
                glossary[word] = w.meaning
                if word not in cards:
                    cards[word] = WordDetail(
                        definitions=[WordDefinition(pos=w.pos, meaning_zh=w.meaning)],
                        uk_phonetic=w.uk, us_phonetic=w.us,
                        root_analysis=RootAnalysis(memory_tip=w.memory_tip),
                        examples=[WordExample(en=w.example)] if w.example else [],
                        enriched=True,
                    ).model_dump()
            if not core or len(set(glossary[w] for w in terms)) < 2:
                raise ValueError(f"{key} 每课至少需要一个核心词和两种不同释义")
            lessons.append(dict(id=key, book=book_no, number=n, stage=1+(n-1)//size,
                title=lesson.title, zh=lesson.zh, core=core, terms=terms, focus=lesson.focus,
                audio=audio, spokenStart=0, drill=False, evidence=lines[0][1], origin=source.collection,
                task=lesson.task, tip=lesson.tip, dictation=seq,
                source=dict(question=lesson.question, answer=lesson.answer,
                            **{k:lesson.pages.get(k,1) for k in docs})))
        books.append(dict(id=book_no, name=book.name, level=book.level,
                          size=size, stages=labels, phases=book.phases, docs=docs, lessons=lessons,
                          wordCount=len(glossary)))
    return dict(collection=source.collection, books=books, cards=cards, lexicon=lexicon, files=files)


def build(folder: Path):
    bundle = compile_course(folder)
    target = folder/"catalog.json"
    if target.exists():
        current = json.loads(target.read_text("utf8"))
        if current.get("collection") != bundle["collection"]:
            raise ValueError("这不是同一套课程。请分别指定新的课程和数据目录。")
        for old, new in zip(current["books"],bundle["books"]):
            if (len(old["lessons"]) > len(new["lessons"]) or old["phases"] != new["phases"]
                    or old["size"] != new["size"]):
                raise ValueError("已有课程请保持阶段大小、学习段和旧课编号不变。")
        if len(current["books"]) > len(bundle["books"]):
            raise ValueError("请勿从已有课程移除整册。")
    tmp = target.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(bundle,ensure_ascii=False,allow_nan=False),encoding="utf8")
    tmp.replace(target)
    return bundle
