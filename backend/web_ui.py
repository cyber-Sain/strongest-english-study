"""Single-origin web frontend. Only compiled UI files are public."""
import hashlib
import json
from functools import lru_cache

from fastapi import Request
from fastapi.responses import FileResponse, HTMLResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles

from config import settings

FRONT = settings.base_dir / "frontend"
OUTPUT = FRONT / ".next"
PUBLIC = FRONT / "public"


@lru_cache(maxsize=1)
def worker():
    files = {}
    for root, prefix in [(OUTPUT / "static", "/_next/static/"), (PUBLIC, "/")]:
        for p in root.rglob("*"):
            mime = {".css":"text/css", ".js":"text/javascript", ".svg":"image/svg+xml",
                    ".woff2":"font/woff2"}.get(p.suffix)
            if mime and p.is_file() and p.resolve().is_relative_to(root.resolve()):
                data = p.read_bytes()
                files[prefix+p.relative_to(root).as_posix()] = {
                    "sha":hashlib.sha256(data).hexdigest(), "type":mime, "bytes":len(data)}
    build = (OUTPUT / "BUILD_ID").read_text().strip()
    offline = '<html lang="zh-CN"><meta charset="utf-8"><title>最强英语自习室</title><p>无法连接学习服务，请检查连接后刷新。</p></html>'
    return ("const PACK="+json.dumps({"files":files,"build":build})+";\nconst OFFLINE="+
            json.dumps(offline)+";\n"+(settings.base_dir/"backend/study-worker.js").read_text("utf8"))


def mount_ui(app, store, login_token):
    app.mount("/_next/static", StaticFiles(directory=OUTPUT / "static", check_dir=False), name="assets")

    @app.get("/sain-study.svg")
    def icon():
        return FileResponse(PUBLIC / "sain-study.svg", media_type="image/svg+xml")

    @app.get("/manifest.webmanifest")
    def webmanifest():
        title = "最强英语自习室"
        return Response(json.dumps({"name":title, "short_name":title,"start_url":"/course",
            "display":"standalone","theme_color":"#4338ca","background_color":"#f8fafc",
            "icons":[{"src":"/sain-study.svg","type":"image/svg+xml","sizes":"any"}]}),
            media_type="application/manifest+json")

    @app.get("/study-worker.js")
    def service_worker():
        if not (OUTPUT/"BUILD_ID").exists():
            return Response(status_code=404)
        return Response(worker(), media_type="text/javascript",headers={"Cache-Control":"no-cache"})

    @app.get("/")
    @app.get("/course")
    @app.get("/dictation")
    def study_page(request: Request):
        page = "dictation" if request.url.path == "/dictation" else "course"
        if not store.session(login_token(request)):
            return RedirectResponse("/_eg/signin?next=/" + page, 303)
        html = OUTPUT / "server/app" / (page+".html")
        if not html.is_file():
            return HTMLResponse('<html lang="zh-CN"><meta charset="UTF-8"><h1>还没有生成学习界面</h1>'
                                '<p>请进入 frontend 目录执行 npm ci 和 npm run build，然后重新启动服务。</p></html>',503)
        return FileResponse(html,media_type="text/html",headers={"Cache-Control":"private, no-store"})
