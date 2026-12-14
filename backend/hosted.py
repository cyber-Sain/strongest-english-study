"""Public deployment entry point. Only the local gateway talks to this listener."""
from contextlib import asynccontextmanager
from collections import deque
import asyncio
import os
import logging
import time
from urllib.parse import parse_qs

from fastapi import FastAPI, Request, BackgroundTasks
from fastapi.responses import JSONResponse, RedirectResponse
from starlette.concurrency import run_in_threadpool
import main
import learner_scope
from accounts import COOKIE, PROFILE, LIFETIME, Problem, store, password, normalize, digest, email_address
from account_pages import account_page
import account_mail
from config import SITE
from services.nce import CONTENT
from web_ui import mount_ui
from routers import portable, team
import hashlib
main.app.include_router(portable.router)
main.app.include_router(team.router)

EDITION=hashlib.sha256(CONTENT.read_bytes() if CONTENT.exists() else b"empty").hexdigest()
SECURE = SITE.startswith("https://")


def origin(request):
    return SITE


def login_token(request):
    if request.url.path.startswith('/api/device/'):
        header=request.headers.get('authorization','')
        if header.startswith('Bearer ') and 28<len(header)<120 and ':' not in header:
            return 'device:'+header[7:]
    token=request.cookies.get(COOKIE,"")
    if not token or ":" in token:return ""
    return token

pages={"signin","register","forgot","recover","reset-email","account","bind-code"}
actions=pages|{"send-reset","send-bind","new-key","change-password","signout","signout-all","device"}
protected={"account","bind-code","send-bind","change-password","new-key","signout-all"}
limits={}
pruned=0


def permit(key,limit,period):
    # This is called on the ASGI event loop before offloading expensive work.
    global pruned
    now=time.monotonic()
    if now-pruned>180:
        for k,(queue,age) in list(limits.items()):
            if not queue or now-queue[-1]>=age:limits.pop(k,None)
        pruned=now
    if key not in limits and len(limits)>=30000:return False
    queue,_=limits.setdefault(key,(deque(),period))
    while queue and now-queue[0]>=period:queue.popleft()
    if len(queue)>=limit:return False
    queue.append(now)
    return True


async def prepare_audio():
    log = logging.getLogger("uvicorn.error")
    for engine in (main.asr_service, main.tts_service):
        try:
            start = time.monotonic()
            await asyncio.to_thread(engine.warm_up)
            state = engine.get_status()
            log.info("Audio warmup %s %.2fs", state.get("active_device") or state.get("active_engine"), time.monotonic()-start)
        except Exception as exc:
            log.warning("Audio warmup %s skipped (%s)", engine.__name__, type(exc).__name__)


@asynccontextmanager
async def lifespan(_):
    store.setup()
    if not store.owner_exists():
        raise RuntimeError("Owner must be initialized before opening registration")
    warm = None
    if store.root == main.settings.data_dir and os.getenv("SAIN_AUDIO_WARMUP", "0") == "1":
        warm = asyncio.create_task(prepare_audio())
    try:
        yield
    finally:
        if warm is not None:
            # Cancelling to_thread would leave the native model initializing
            # while the interpreter tears down CUDA. Drain it first.
            await asyncio.gather(warm, return_exceptions=True)
            await asyncio.to_thread(main.asr_service.release_model)
        await main.llm_service.close_client()


auth=FastAPI(lifespan=lifespan,docs_url=None,redoc_url=None,openapi_url=None)


def status(message,code):
    return JSONResponse({"detail":message},status_code=code,headers={"Cache-Control":"no-store"})


def clear_session(response):
    for k in (COOKIE,PROFILE):response.delete_cookie(k,path="/",secure=SECURE,httponly=k==COOKIE,samesite="lax")
    return response


def attach(response,user,local=False):
    token=store.new_session(user,local=local)
    response.set_cookie(COOKIE,token,max_age=LIFETIME,path="/",httponly=True,secure=SECURE,samesite="lax")
    # A non-secret label for separating local drafts. Never accepted as authorization.
    response.set_cookie(PROFILE,user.profile,max_age=LIFETIME,path="/",httponly=False,secure=SECURE,samesite="lax")
    return response


@auth.get("/_hub/ready")
def ready():
    return {"service":"sain-accounts-v1","ready":store.owner_exists()}


@auth.get("/_hub/session")
def has_session(request:Request):
    return {"authenticated":store.session(login_token(request)) is not None}


def respond(action,fields,dest,token,tasks,blocked=False,local=False):
    user=store.session(token)
    mail=account_mail.enabled()
    def view(screen,**kwargs):
        return account_page(screen,dest,user,mail=mail,count=store.session_count(user) if user else 0,**kwargs)
    if fields is None:
        if action in protected and user is None:return view("signin")
        if action in ("reset-email","bind-code") and not mail:return view("forgot" if action=="reset-email" else "account")
        return view(action)
    if action=="signout":
        if token:store.logout(token)
        return clear_session(RedirectResponse("/_eg/signin?next="+dest,303))
    if action in protected and user is None:return clear_session(view("signin",error="请先登录。",status=401))
    screen={"send-reset":"forgot","send-bind":"account","new-key":"account","change-password":"account",
            "signout-all":"account"}.get(action,action)
    get=lambda key:fields.get(key,"")
    if action=="device":
        if blocked:return status("登录请求较多，请稍后再试。",429)
        try:
            account=store.authenticate(get("username"),get("password"))
            store.prepare(account)
            return JSONResponse({"token":store.new_session(account,device=True),"profile":account.profile,
                                 "id":account.id,"name":account.name,"expiresIn":LIFETIME},
                                headers={"Cache-Control":"private, no-store"})
        except Problem:return status("账号或密码不正确。",401)
    def changed():
        return clear_session(view("signin",notice="密码已更新，所有设备均已退出。请重新登录并生成新的恢复码。"))
    if blocked:
        res=view(screen,error="操作较频繁，请稍后再试。",status=429)
        res.headers["Retry-After"]="60"
        return res
    try:
        if action=="signin":
            user=store.authenticate(get("username"),get("password"))
            store.prepare(user)
            if token:store.logout(token)
            return attach(RedirectResponse(dest,303),user,local)
        if action=="register":
            value=password(get("password"),get("confirm"))
            user,key=store.create(get("username"),value)
            if token:store.logout(token)
            return attach(view("key",key=key),user,local)
        if action=="signout-all":
            store.revoke(user)
            return clear_session(view("signin",notice="所有设备已退出。"))
        if action=="new-key":
            key=store.replace_key(user,get("password"))
            return view("key",key=key)
        if action=="change-password":
            store.change_password(user,get("password"),password(get("new_password"),get("confirm")))
            return changed()
        if action=="recover":
            store.reset_with_key(get("username"),get("key"),password(get("new_password"),get("confirm")))
            return changed()
        if action in ("send-reset","send-bind","reset-email","bind-code"):
            if not mail:
                return view("account" if action in protected else "forgot",error="邮箱服务尚未开通，请使用恢复码。",status=503)
            address=email_address(get("email"))
            if action=="send-reset":
                target=store.find_email(address)
                code=store.make_code(target,"reset",address) if target else None
                if code:tasks.add_task(account_mail.deliver,address,code,"reset")
                return view("reset-email",address=address)
            if action=="reset-email":
                store.finish_code(address,get("otp"),new=password(get("new_password"),get("confirm")))
                return changed()
            if action=="send-bind":
                store.require_password(user,get("password"))
                code=store.make_code(user,"bind",address)
                if code:tasks.add_task(account_mail.deliver,address,code,"bind")
                return view("bind-code",address=address,notice="" if code else "请先查看已有邮件，60 秒后可重新申请。")
            store.finish_code(address,get("otp"),binding=user)
            user=store.session(token)
            return view("account",notice="邮箱已验证，可以用来重设密码。")
        return status("请求格式不正确。",400)
    except Problem as err:
        return view(screen,error=str(err),status=400)
    except Exception as err:
        logging.getLogger("uvicorn.error").error("Account operation failed (%s)",type(err).__name__)
        return view(screen,error="当前操作没有完成，请稍后再试。",status=503)


@auth.api_route("/_eg/{action}",methods=["GET","POST","HEAD"])
async def handle(action:str,request:Request,tasks:BackgroundTasks):
    if action not in actions:return status("页面不存在。",404)
    token=login_token(request)
    post=request.method=="POST"
    if not post and action not in pages:return status("请通过账号页面操作。",405)
    fields=None
    blocked=False
    if post:
        if request.headers.get("origin")!=origin(request):return status("请通过自习室操作。",403)
        if not request.headers.get("content-type","").startswith("application/x-www-form-urlencoded"):
            return status("请使用登录表单。",415)
        raw=bytearray()
        async for part in request.stream():
            raw.extend(part)
            if len(raw)>16384:return status("表单过长。",413)
        try:fields={k:v[0] for k,v in parse_qs(raw.decode("utf8"),keep_blank_values=True,max_num_fields=12,errors="strict").items()}
        except (ValueError,UnicodeError):return status("请检查表单内容。",400)
        ip=request.client.host if request.client else "local"
        if action!="signout":
            blocked=not permit(("all",ip),30,300) or not permit(("all",),180,60)
            if action=="register":
                blocked=blocked or not permit(("new",ip),6,3600) or not permit(("registrations",),100,3600)
            elif action in ("send-bind","send-reset"):
                blocked=blocked or not permit(("mail",ip),8,600) or not permit(("address",digest(fields.get("email","").casefold())),5,3600)
            else:
                ident=normalize(fields.get("username","") or fields.get("email","")).casefold()
                blocked=blocked or not permit((action,ip,digest(ident)),10,300)
    next_path=(fields if post else request.query_params).get("next")
    dest = "/dictation" if next_path == "/dictation" else "/course"
    return await run_in_threadpool(respond,action,fields,dest,token,tasks,blocked,False)


mount_ui(auth, store, login_token)


class Hosted:
    """Only forward an authenticated request to the existing learning application."""
    async def __call__(self,scope,receive,send):
        if scope["type"]=="lifespan":return await auth(scope,receive,send)
        if scope["type"]!="http":return
        path=scope["path"]
        if not path.startswith(("/api/","/static/")):return await auth(scope,receive,send)
        request=Request(scope)
        user=await run_in_threadpool(store.session,login_token(request))
        async def deny(message,code):
            await status(message,code)(scope,receive,send)
        if not user:return await deny("请登录自习室。",401)
        layer=request.headers.get("x-study-profile")
        if (layer is not None and layer!=user.profile) or (request.method not in ("GET","HEAD") and not layer):
            return await deny("账号已切换，请刷新页面。",409)
        if request.method not in ("GET","HEAD") and request.headers.get("origin")!=origin(request):
            return await deny("请通过自习室操作。",403)
        if path=="/api/device/logout" and request.method=="POST":
            await run_in_threadpool(store.logout,login_token(request))
            return await JSONResponse({"ok":True})(scope,receive,send)
        if path.startswith("/api/device/") and not login_token(request).startswith("device:"):
            return await deny("请从本地运行版登录。",403)
        if request.method=="POST" and path.rstrip("/")=="/api/media/generate-unit-lesson" and main.settings.tts_engine not in ("auto","edge"):
            return await deny("本功能需要启用在线语音，请先阅读 AI 外教指南。", 409)
        if not user.owner:
            if path.rstrip("/")=="/api/media/youtube":
                return await deny("在线媒体导入只在站主账号开放，可直接使用教材录音。",403)
            if request.method=="POST" and not permit(("api",user.id),100,60):
                return await deny("操作频繁，请稍后重试。",429)
            if (path.startswith(("/api/chat/","/api/guided/","/api/media/","/api/device/tutor","/api/device/explain")) and request.method=="POST"
                    and not permit(("interactive",user.id),30,60)):
                return await deny("语音与外教请求较多，请稍后重试。",429)
        if path.rstrip("/") in ("/api/team", "/api/device/team"):
            if request.method == "POST" and not permit(("team", user.id), 30, 60):
                return await deny("小队操作太频繁，请稍后重试。", 429)
            request.state.team_store = store
            request.state.team_user = user
        try:await run_in_threadpool(store.prepare,user)
        except Exception as err:
            logging.getLogger("uvicorn.error").error("Learning store unavailable (%s)",type(err).__name__)
            return await deny("暂时无法读取个人学习库，请稍后重试。",503)
        async def send_allowed(message):
            if (message["type"]=="http.response.start" and message["status"]==200
                and path in ("/api/nce/home","/api/nce/state") and layer==user.profile):
                message["headers"]=list(message["headers"])+[
                    (b"x-sain-material",store.client_material(user,EDITION).encode("ascii")),
                    (b"cache-control",b"private, no-store")]
            await send(message)
        with learner_scope.use_folder(store.folder(user)):
            await main.app(scope,receive,send_allowed)


app=Hosted()
