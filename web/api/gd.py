import os
import re
import secrets
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from curl_cffi.requests import AsyncSession
from gd.service import router_for
from gd.catalog import Catalog, Private
from gd.warm import warm

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
store = Private()
app.include_router(router_for("web", Catalog(store)))


@app.get("/api/gd")
def scheduled_update():
    return JSONResponse(warm(store,download_files=False), headers={"Cache-Control": "no-store"})

@app.middleware("http")
async def check_request(request: Request, call_next):
    denied = JSONResponse({"detail": "请先登录"}, status_code=401)
    if request.method == "GET":
        secret = os.getenv("CRON_SECRET", "").strip()
        if not secret or not secrets.compare_digest(request.headers.get("authorization", ""), "Bearer " + secret):
            return denied
        return await call_next(request)
    if request.headers.get("x-bid") != "web":
        return denied
    return await call_next(request)

