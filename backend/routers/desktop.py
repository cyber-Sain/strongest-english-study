"""Read-only desktop release feed. The HTTPS gateway requires an existing login."""
import hashlib
import json
import re
from pathlib import Path

from fastapi import APIRouter, HTTPException, Response

router = APIRouter(prefix="/api/desktop", tags=["desktop"])
site = Path(__file__).resolve().parents[2] / "dist"
platforms = {"windows-x64": "exe", "macos-arm64": "zip"}
headers = {"Cache-Control": "private, no-store"}


def release():
    try:
        row = json.loads((site / "releases/stable.json").read_text(encoding="utf8"))
        if row["schema"] != 1 or not re.fullmatch(r"\d+\.\d+\.\d+", row["version"]):
            raise ValueError
        for platform in platforms:
            f = row["files"][platform]
            if not re.fullmatch("[a-f0-9]{64}", f["sha256"]) or not isinstance(f["notes"],list):
                raise ValueError
            if f["bytes"] <= 0 or (site / "releases" / f["sha256"]).stat().st_size != f["bytes"]:
                raise ValueError
        return row
    except (OSError, ValueError, KeyError, TypeError) as error:
        raise HTTPException(503, "客户端安装包尚未就绪，请稍后重试。") from error


def filename(platform, version):
    return f"SainStudy-{version}-{platform}.{platforms[platform]}"


@router.get("/updates")
def updates(response: Response):
    try:
        data = release()
    except HTTPException:
        response.headers.update(headers)
        return {"schema":1,"version":"1.0.0","files":{}, "sourceOnly":True}
    response.headers.update(headers)
    try:
        data["webBuild"] = (site.parent / "frontend/.next/BUILD_ID").read_text().strip()
    except OSError:
        data["webBuild"] = None
    for platform in platforms:
        f = data["files"][platform]
        f["filename"] = filename(platform, data["version"])
        f["url"] = f"/api/desktop/download/{platform}/{f['sha256']}"
    return data


@router.get("/download/{platform}/{digest}")
def download(platform: str, digest: str):
    if platform not in platforms:
        raise HTTPException(404, "该平台没有发布包。")
    data = release()
    f = data["files"][platform]
    if digest != f["sha256"]:
        raise HTTPException(409, "客户端版本已更换，请重新检查更新。")
    try:
        content = (site / "releases" / f["sha256"]).read_bytes()
    except OSError as error:
        raise HTTPException(503, "暂时无法获取安装包。") from error
    if len(content) != f["bytes"] or hashlib.sha256(content).hexdigest() != f["sha256"]:
        raise HTTPException(503, "文件完整性校验未通过。")
    return Response(content,media_type="application/zip" if platform=="macos-arm64" else "application/octet-stream",
                    headers={**headers,"Content-Disposition":'attachment; filename="'+filename(platform,data["version"])+'"'})
