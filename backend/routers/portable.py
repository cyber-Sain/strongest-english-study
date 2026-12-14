"""Signed-in application API. Only learning data and AI text cross devices."""
import json
import sqlite3
from typing import Literal
from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field
from database import db_session
import learning_sync as sync
from services import llm_service

router=APIRouter(prefix='/api/device',tags=['devices'])

class Batch(BaseModel):
    protocol:Literal[1]
    operation:str=Field(pattern='^[0-9a-f]{32}$')
    changes:dict

@router.get('/progress')
def get_progress(revision:str=""):
    with db_session() as c:
        c.execute("BEGIN")
        snapshot=sync.state(c)
    tag=sync.revision(snapshot)
    if tag==revision:return Response(status_code=204)
    return {'protocol':1,'revision':tag,'state':snapshot}

@router.post('/progress')
def commit(batch:Batch):
    try:
        with db_session() as c:
            c.execute("BEGIN IMMEDIATE")
            sync.apply(c,batch.operation,batch.changes)
            snapshot=sync.state(c)
    except (ValueError,KeyError,TypeError,IndexError,OverflowError,sqlite3.IntegrityError) as e:
        raise HTTPException(422,"同步记录格式有变化，请保留本机数据并刷新客户端。") from e
    return {'protocol':1,'revision':sync.revision(snapshot),'state':snapshot}


class Tutor(BaseModel):
    history:list[dict[str,str]]=Field(max_length=16)
    user_text:str=Field(min_length=1,max_length=6000)
    target_words:list[str]=Field(max_length=160)
    listening_topics:list[str]=Field(max_length=16)
    cefr_level:str
    scenario_title:str
    scenario_prompt:str
    wordbook_name:str
    unit_index:int
    source_lesson_excerpt:str

@router.post('/tutor')
async def tutor(t:Tutor):
    if any(m.get('role') not in ('user','assistant') or 'content' not in m for m in t.history):
        raise HTTPException(400,'对话格式不正确')
    if len(t.model_dump_json())>56000:raise HTTPException(413,'对话过长，请开启新的会话。')
    try:return await llm_service.generate_speaking_reply(**t.model_dump())
    except llm_service.LLMUnavailableError as e:raise HTTPException(503,'外教服务暂时无法回复，请稍后再试。') from e

class Word(BaseModel):
    word:str=Field(max_length=100)
    sentence:str=Field(max_length=3000)

@router.post('/explain')
async def explain(data:Word):
    try:return await llm_service.explain_word_in_context(**data.model_dump())
    except llm_service.LLMUnavailableError as e:raise HTTPException(503,'单词解析暂时不可用。') from e
