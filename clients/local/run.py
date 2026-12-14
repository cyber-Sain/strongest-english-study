"""Local study runtime. Reads the same catalogue, never loads the server .env."""
import os,sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
APP=ROOT/'backend'
sys.path.insert(1,str(APP))
os.environ.update(HF_HUB_OFFLINE='1',HF_HUB_DISABLE_TELEMETRY='1',
    TOKENIZERS_PARALLELISM='false',STUDY_ROOT=str(ROOT),OMP_NUM_THREADS='3')
import asyncio, json, re, time, secrets, sqlite3, shutil, tempfile, webbrowser
from urllib.parse import parse_qs
from html import escape
from contextlib import asynccontextmanager
from hashlib import sha256
from threading import Timer
from urllib.request import urlopen

DATA=Path(os.getenv("STUDY_LOCAL_DIR",ROOT/"data/local-client")).resolve()
DATA.mkdir(exist_ok=True,parents=True)
os.environ["STUDY_DEVICE_DATA"]=str(DATA)
os.environ.setdefault("HF_HOME",str(DATA/"cache/hf"))
import httpx
from fastapi import Request
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles
import uvicorn
import config
import learner_scope
import database
import main
from services import llm_service
from routers import chat,media
from sync_client import Account,active,Offline,SERVER
from account_pages import CSS

ORIGIN='http://127.0.0.1:18135'
PORT=18135
cookie='sain_local_device'
web=ROOT/'frontend/.next'
static=StaticFiles(directory=web/'static', check_dir=False)
logged={}
tasks={}
guard=asyncio.Lock()

def render(body,code=200):
    return HTMLResponse('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>最强英语自习室</title><style>'+CSS+'</style><body><main><header><img width="38" src="/sain-study.svg">最强英语自习室</header><section>'+body+'</section></main></body></html>',
      status_code=code,headers={'Cache-Control':'no-store','X-Frame-Options':'DENY',
      'Content-Security-Policy':"default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"})

def login_page(msg=''):
    return render('<h1>本地运行版</h1><p>用自习室账号登录，下载学习进度。教材和语音引擎已在电脑上。</p>'+
      ('<div role="alert">'+escape(msg)+'</div>' if msg else '')+
      '<form method="post" action="/_local/login"><label>账号<input name="username" required autocomplete="username" maxlength="64"></label>'
      '<label>密码<input name="password" type="password" required autocomplete="current-password" maxlength="256"></label>'
      '<button>登录并同步学习进度</button></form><nav><a target="_blank" rel="noreferrer" href="'+SERVER+'/_eg/register">注册账号</a>'
      '<a target="_blank" rel="noreferrer" href="'+SERVER+'/_eg/forgot">忘记密码</a></nav>'
      '<small>首次登录需要联网。登录后可以离线练习，外教与同步需要网络。</small>')

def local_init(folder):
    folder.mkdir(exist_ok=True,parents=True)
    with learner_scope.use_folder(folder):
        database.init_db()

async def stop_account(sid,remote):
    pair=logged.pop(sid,None)
    if not pair:return
    user=pair[0]
    async with user.lock:
        if remote:
            try:await user.call('logout',{})
            except Offline:pass
        user.closed=True
        user.token=''
    worker=tasks.pop(sid,None)
    if worker:worker.cancel()

async def authenticate(req):
    try:
        fields=parse_qs((await req.body()).decode('utf8'),max_num_fields=5)
        user=fields['username'][0];password=fields['password'][0]
        if len(user)>64 or len(password)>256:raise ValueError()
    except (KeyError,IndexError,ValueError):return login_page("请填写账号和密码。")
    try:
        async with httpx.AsyncClient(timeout=25,follow_redirects=False) as api:
            r=await api.post(SERVER+'/_eg/device',headers={'Origin':SERVER},
                            data={'username':user,'password':password})
        if r.status_code==401:return login_page("账号或密码不正确。")
        if r.status_code==429:return login_page("尝试频繁，请稍后再试。")
        r.raise_for_status()
        info=r.json()
        if not re.fullmatch('[a-f0-9]{32}',info['id']):raise ValueError()
        folder=DATA/'learners'/info['id']
        async with guard:
            for old,(previous,_) in list(logged.items()):
                if previous.folder==folder:await stop_account(old,True)
            await asyncio.to_thread(local_init,folder)
            account=Account(info,folder)
            await account.sync()
            k=secrets.token_urlsafe(32)
            sid=sha256(k.encode()).hexdigest()
            logged[sid]=(account,time.time()+info['expiresIn'])
            tasks[sid]=asyncio.create_task(account.loop())
        res=RedirectResponse('/course',303)
        res.set_cookie(cookie,k,httponly=True,samesite="strict",max_age=info['expiresIn'])
        res.set_cookie("sain_profile",info['profile'],samesite="strict",max_age=info['expiresIn'])
        return res
    except (httpx.HTTPError,ValueError,KeyError):
        return login_page("暂时无法连接账号服务。请检查网络后再试。")
    except (OSError,sqlite3.Error):
        return login_page("本机学习库没有准备好。请检查磁盘空间和解压路径。")

async def teach(on_reply=None, **data):
    data['history']=data['history'][-14:]
    try:return await active.get().call('tutor',data)
    except Offline:raise llm_service.LLMUnavailableError('AI 外教需要联网，请稍后再试。') from None

async def explain(word,sentence):
    try:return await active.get().call('explain',{'word':word,'sentence':sentence})
    except Offline:raise llm_service.LLMUnavailableError('请联网使用语境解析。') from None

chat.generate_speaking_reply=teach
media.explain_word_in_context=explain

def error(code,msg):
    return JSONResponse({'detail':msg},status_code=code)

async def serve(scope,receive,send):
    req=Request(scope,receive)
    path=req.url.path
    method=req.method
    read=method in ('GET','HEAD')
    async def reply(response):await response(scope,receive,send)
    if req.headers.get('host')!='127.0.0.1:18135' or req.client.host!='127.0.0.1':
        return await reply(error(403,'仅允许本机访问。'))
    if not read and req.headers.get('origin')!=ORIGIN:
        return await reply(error(403,'请在自习室内操作。'))
    if path=='/_local/ready':
        return await reply(JSONResponse({'service':'sain-portable-v1','ready':True}))
    if path=='/sain-study.svg':
        return await reply(FileResponse(ROOT/'frontend/public'/path[1:]))
    if path=='/_local/login' and method=='POST':
        if int(req.headers.get('content-length','0'))>8192:return await reply(error(413,'表单过长。'))
        return await reply(await authenticate(req))
    sid=sha256(req.cookies.get(cookie,'').encode()).hexdigest()
    user,expires=logged.get(sid,(None,0))
    if not user or expires<time.time() or user.status=='expired':
        if user:await stop_account(sid,False)
        if path.startswith(('/api/','/static/')):return await reply(error(401,'请重新登录。'))
        return await reply(login_page())
    tag=req.headers.get('x-study-profile')
    if (tag or not read and path.startswith('/api/')) and tag!=user.profile:
        return await reply(error(409,'请刷新后再操作。'))
    if path=='/_eg/signout' and method=='POST':
        await user.sync()
        await stop_account(sid,True)
        response=RedirectResponse('/',303)
        response.delete_cookie(cookie);response.delete_cookie('sain_profile')
        return await reply(response)
    if path=='/_local/stop' and method=='POST':
        if len(logged)>1:return await reply(render('<h1>还有其他账号正在使用自习室</h1><a href="/course">返回</a>'))
        await user.sync()
        await stop_account(sid,True)
        await reply(render('<h1>本机服务已关闭</h1><p>下次学习请重新启动程序。</p>'))
        server.should_exit=True
        return
    if path=='/_eg/account':
        return await reply(render('<h1>'+escape(user.name)+'</h1><p>本机独立学习库 · 当前进度'+
         ('已同步' if user.status=='ok' else '将在下次联网登录时同步')+'</p><a class="button" href="/course">继续学习</a>'+
         '<a href="'+SERVER+'/_eg/account" target="_blank" rel="noreferrer">管理云端账号</a><form method="post" action="/_eg/signout"><button class="light">退出本机账号</button></form>'
         '<form method="post" action="/_local/stop"><button class="light">退出并关闭本机服务</button></form>'))
    if read and path in ('/','/course','/dictation'):
        page='dictation' if path=='/dictation' else 'course'
        return await reply(FileResponse(web/'server/app'/(page+'.html'),media_type='text/html',headers={'Cache-Control':'no-store','X-Frame-Options':'DENY'}))
    if read and path.startswith('/_next/static/'):
        return await static({**scope,'path':path[len('/_next/static'):]},receive,send)
    if path=='/api/local/status':
        if method=='POST':await user.sync()
        return await reply(JSONResponse({'channel':'portable','sync':user.status,'time':user.last,'detail':user.message,
                                           'profile':user.profile},headers={'Cache-Control':'no-store'}))
    if path=='/api/team':
        if not read and method!='POST':return await reply(error(405,'请使用组队页操作。'))
        try:
            payload=None if read else await req.json()
            if not read and not isinstance(payload,dict):return await reply(error(400,'请检查组队参数。'))
            if user.dirty:await user.sync()
            data=await user.call('team',payload)
            if isinstance(data,dict) and data.get('team_error'):
                return await reply(error(409,data['team_error']))
            return await reply(JSONResponse(data,headers={'Cache-Control':'private, no-store'}))
        except (Offline,ValueError):
            return await reply(error(503,'组队需要联网，请恢复连接后再试。'))
    if path=='/api/desktop/updates' and read:
        return await reply(error(404,'本地运行版请前往自习室主页获取更新。'))
    if path=='/api/health':
        from services.nce import catalog
        return await reply(JSONResponse({'status':'ok','db':'ok','word_count':len(catalog()['cards']),
            'asr':main.asr_service.get_status(),
            'tts':main.tts_service.get_status(),'llm':{'model':'Remote tutor','reachable':user.status=='ok'}}))
    if path in ('/api/media/youtube','/api/media/generate-unit-lesson') or path.startswith('/api/guided/'):
        return await reply(error(403,'本地版请用配套教材或导入本机音频。'))
    if not path.startswith(('/api/','/static/')):return await reply(error(404,'无此页面'))
    token=active.set(user)
    try:
        with learner_scope.use_folder(user.folder):
            await main.app(scope,receive,send)
        if not read:user.mark()
    finally:active.reset(token)

def start():
    global server
    if '--check' in sys.argv:
        from services.nce import catalog
        print('lessons',len(catalog()['items']),'assets',len(catalog()['files']))
        return
    if not (web/'server/app/course.html').exists():
        raise SystemExit('请先在 frontend 目录执行 npm ci 和 npm run build。')
    launch='--browser' in sys.argv
    try:
        if json.loads(urlopen(ORIGIN+'/_local/ready',timeout=1).read()).get('service')=='sain-portable-v1':
            if launch:webbrowser.open(ORIGIN+'/course')
            return
    except Exception:pass
    if launch:Timer(1.5,lambda:webbrowser.open(ORIGIN+'/course')).start()
    server=uvicorn.Server(uvicorn.Config(serve,host='127.0.0.1',port=PORT,access_log=False,lifespan='off',proxy_headers=False,log_level='warning',log_config=None))
    server.run()

if __name__=='__main__':start()
