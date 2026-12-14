"""One outbox per local account. Deliver changes exactly once, keep newer local work."""
import asyncio
import json
import sqlite3
import time
import uuid
from contextvars import ContextVar

import httpx
import learner_scope
from database import db_session
from learning_sync import state,delta,encoded,mirror

from config import SITE as SERVER

if not SERVER.startswith(("https://", "http://127.0.0.1:", "http://localhost:")):
    raise RuntimeError("Use HTTPS for remote account servers.")
active=ContextVar("portable_user",default=None)

class Offline(Exception):pass

class Account:
    def __init__(self,info,folder):
        self.folder=folder
        self.profile=info['profile']
        self.name=info['name']
        self.token=info['token']
        self.lock=asyncio.Lock()
        self.status="connecting"
        self.last=0
        self.message=''
        self.dirty=True
        self.closed=False

    async def call(self,route,payload=None):
        if self.closed:raise Offline()
        try:
            async with httpx.AsyncClient(base_url=SERVER,follow_redirects=False,timeout=65 if route in ('tutor','explain') else 14,
                  headers={'Origin':SERVER,'X-Study-Profile':self.profile,'Authorization':'Bearer '+self.token}) as client:
                path='/api/device/'+route
                r=await (client.get(path) if payload is None else client.post(path,json=payload))
            if r.status_code==401:
                self.status='expired'
                raise Offline()
            if route=="team" and 400 <= r.status_code < 500:
                detail = r.json().get("detail")
                return {"team_error":detail if isinstance(detail,str) else "请检查组队信息。"}
            if r.status_code==204:return None
            r.raise_for_status()
            return r.json()
        except (ValueError,httpx.HTTPError):
            raise Offline() from None

    def _plan(self):
        with learner_scope.use_folder(self.folder),db_session() as c:
            c.execute('BEGIN IMMEDIATE')
            c.execute("CREATE TABLE IF NOT EXISTS device_sync (id INTEGER PRIMARY KEY, base TEXT, pending TEXT, revision TEXT)")
            meta=c.execute("SELECT * FROM device_sync WHERE id=1").fetchone()
            if meta and meta['pending']:return json.loads(meta['pending']),None
            current=state(c)
            base=json.loads(meta['base']) if meta else current
            changes=delta(base,current)
            if not meta:
                c.execute('INSERT INTO device_sync VALUES(1,?,NULL,?)',(encoded(current),''))
            if not changes:return None,meta['revision'] if meta else ''
            payload={'operation':uuid.uuid4().hex,'protocol':1,'changes':changes}
            pending={'payload':payload,'at':current}
            c.execute('UPDATE device_sync SET pending=? WHERE id=1',(encoded(pending),))
            return pending,None

    def _finish(self,pending,response):
        with learner_scope.use_folder(self.folder),db_session() as c:
            c.execute('BEGIN IMMEDIATE')
            meta=c.execute('SELECT * FROM device_sync WHERE id=1').fetchone()
            if pending:
                if not meta['pending'] or json.loads(meta['pending'])['payload']['operation']!=pending['payload']['operation']:
                    return False
                baseline=pending['at']
            else:baseline=json.loads(meta['base'])
            if delta(baseline,state(c)):
                # A second local action finished while the network request was running.
                if pending:
                    c.execute("UPDATE device_sync SET base=?,pending=NULL,revision='' WHERE id=1",(encoded(baseline),))
                return False
            if response is not None:
                if response.get('protocol')!=1:raise ValueError()
                mirror(c,response['state'])
                c.execute('UPDATE device_sync SET base=?,pending=NULL,revision=? WHERE id=1',
                          (encoded(state(c)),response['revision']))
            return True

    async def sync(self):
        if self.closed or self.lock.locked() or self.status=='expired':return
        async with self.lock:
            self.status='syncing'
            try:
                pending,rev=await asyncio.to_thread(self._plan)
                reply=await (self.call('progress',pending['payload']) if pending else self.call('progress?revision='+rev))
                if self.closed:return
                if pending and reply is None:raise Offline()
                self.dirty=not await asyncio.to_thread(self._finish,pending,reply)
                self.last=int(time.time())
                self.status='pending' if self.dirty else 'ok'
                self.message=''
            except Offline:
                if self.status!='expired':self.status='offline'
                self.message='本机记录已保留，连接恢复后重试。'
            except (sqlite3.Error,ValueError,TypeError,KeyError,RuntimeError,IndexError):
                self.status='error'
                self.message='同步未完成。已保留本机记录，请在设置中重试。'

    async def loop(self):
        while not self.closed:
            await asyncio.sleep(2 if self.dirty and self.status not in ('offline','error') else 22)
            if self.closed or self.status=='expired':break
            if self.dirty or time.time()-self.last>=20:await self.sync()

    def mark(self):
        self.dirty=True
        if self.status=='ok':self.status='pending'
