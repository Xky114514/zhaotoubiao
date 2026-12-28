"""两端共享的全国平台搜索、详情与附件接口。"""
import os
import tempfile
import threading
import time
from collections import OrderedDict
from pathlib import Path

from curl_cffi.requests.exceptions import Timeout
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from starlette.background import BackgroundTask

from .portal import Notice, allowed, portal, safe
from .query import Filters, LIMIT

MAX_BYTES = 300 * 1024**2
INTERVAL = max(1, min(10, float(os.getenv("GD_INTERVAL_SECONDS", "5"))))
next_request = {}
rate_lock = threading.Lock()
detail_lock = threading.Lock()
detail_cache = OrderedDict()


def pace(operation):
    with rate_lock:
        now = time.monotonic()
        wait = max(0, next_request.get(operation, 0) - now)
        if wait > INTERVAL:
            raise HTTPException(429, "查询较频繁，请稍后重试")
        next_request[operation] = now + wait + INTERVAL
    if wait:
        time.sleep(wait)


class Attachment(BaseModel, extra="forbid"):
    ref: Notice
    rowGuid: str = Field(pattern=r"^[a-f0-9]{64}$")
    fileName: str = Field(min_length=1, max_length=240)

    def matches(self, file):
        return self.rowGuid == file["rowGuid"] and self.fileName == file["fileName"]


def describe(api, ref, refresh=False):
    key = ref.model_dump_json()
    if not detail_lock.acquire(timeout=3):
        raise HTTPException(429, "其他公告仍在加载，请稍后重试")
    try:
        stamp, cached = detail_cache.get(key, (0, None))
        if not refresh and cached is not None and time.monotonic() - stamp < 300:
            return cached
        result = api.detail(ref)
        if result.get("attachmentError"):
            detail_cache.pop(key, None)
            return result
        detail_cache[key] = (time.monotonic(), result)
        detail_cache.move_to_end(key)
        if len(detail_cache) > LIMIT:
            detail_cache.popitem(last=False)
        return result
    finally:
        detail_lock.release()


def download(api, payload):
    # On a cold worker too, resolve the URL from the original notice, never from the client.
    detail = describe(api, payload.ref)
    file = next((f for f in detail["files"] if payload.matches(f)), None)
    if not file:
        raise HTTPException(404, "公告附件已变更，请重新搜索并查看详情")
    name = safe(payload.fileName)
    if not allowed(name):
        raise HTTPException(400, "此附件类型请在公告原站下载")
    tmp = tempfile.TemporaryDirectory()
    try:
        path = api.download(file, Path(tmp.name), max_bytes=MAX_BYTES, origin=detail.get("origin"))
        return FileResponse(path, filename=name, media_type="application/octet-stream",
                            headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"},
                            background=BackgroundTask(tmp.cleanup))
    except Exception:
        tmp.cleanup()
        raise


def router_for(client, cache=None):
    router = APIRouter()

    @router.post("/api/gd")
    def handle(request: Request, payload: Filters | Notice | Attachment):
        if request.headers.get("x-bid") != client:
            raise HTTPException(403, "请从标研发起请求")
        try:
            if cache is not None and request.headers.get("x-bid-live") != "1":
                refresh = isinstance(payload, Filters) and request.headers.get("x-bid-refresh") == "1"
                try:
                    hit = cache.lookup(payload, refresh=refresh)
                    if hit is not None:
                        return hit
                except Exception as exc:
                    print("预存读取失败，改用原站", type(exc).__name__)
            with portal(INTERVAL, pace=pace) as api:
                if isinstance(payload, Filters):
                    return api.search(payload)
                if isinstance(payload, Notice):
                    return describe(api, payload, refresh=request.headers.get("x-bid-live") == "1")
                return download(api, payload)
        except HTTPException:
            raise
        except Timeout:
            raise HTTPException(504, "原站响应超时，请重试或查看公告原文")
        except RuntimeError as exc:
            raise HTTPException(502, str(exc)[:160])
        except Exception as exc:
            print("全国平台请求失败", type(exc).__name__)
            message = "附件获取失败，请在原站下载后上传" if isinstance(payload, Attachment) else "全国平台暂时无法访问或响应不完整，请稍后再试"
            raise HTTPException(502, message)

    return router
