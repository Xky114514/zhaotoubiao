"""Shared, read-through public tender snapshot. No user files or session data."""
import gzip
import json
import re
import threading
import time
from datetime import datetime
from pathlib import Path
from urllib.parse import quote

from fastapi.responses import StreamingResponse
from .portal import ATTACHMENT_VERSION, Notice, safe, allowed
from .query import CN, Filters, LIMIT

ROOT = "ggzy-v1/"
INDEX = ROOT + "index.gz"
FRESH_SECONDS = 600
LOCAL = Path(__file__).resolve().parents[2] / "data" / "ggzy-cache"


def file_key(guid):
    if not re.fullmatch(r"[\w-]{1,128}", guid):
        raise ValueError("invalid file id")
    return ROOT + guid + ".bin"


class Disk:
    def __init__(self, root=LOCAL):
        self.root = root

    def get(self, key):
        path = self.root / Path(key).name
        return path.read_bytes() if path.is_file() else None

    def put(self, key, body):
        self.root.mkdir(parents=True, exist_ok=True)
        path = self.root / Path(key).name
        tmp = path.with_suffix(".tmp")
        tmp.write_bytes(body)
        tmp.replace(path)

    def delete(self, keys):
        for key in keys:
            (self.root / Path(key).name).unlink(missing_ok=True)


class Private:
    def get(self, key):
        from vercel.blob import sync, BlobNotFoundError
        try:
            return sync.get_blob(key, access="private").body
        except BlobNotFoundError:
            return None

    def put(self, key, body):
        from vercel.blob import sync
        sync.put_blob(key, body, access="private", allow_overwrite=True,
                      content_type="application/octet-stream", cache_control_max_age=60)

    def delete(self, keys):
        if keys:
            from vercel.blob import sync
            sync.delete_blob(keys)


def read_index(store):
    raw = store.get(INDEX)
    if raw:
        return json.loads(gzip.decompress(raw))
    return dict(asOf=0, rows=[], total=0, details={}, blobs={}, retry={})


def publish(store, data, key=INDEX):
    body = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode()
    store.put(key, gzip.compress(body, compresslevel=4))


def needs_discovery(detail):
    if detail.get("attachmentError"):
        return True
    if detail.get("attachmentVersion") != ATTACHMENT_VERSION:
        return not detail["files"] or bool(detail.get("origin"))
    return False


def get_detail(data, ref, *, for_download=False):
    detail = data["details"].get(ref["noticeId"])
    if not detail or detail["ref"] != ref:
        return None
    if not for_download and needs_discovery(detail):
        return None
    files = [dict(f, cached=f["rowGuid"] in data["blobs"]) for f in detail["files"]]
    return {**{k:v for k,v in detail.items() if k != "ref"}, "files": files}


def select(data, filters):
    # The national list often omits city/platform IDs. A local subset cannot
    # answer another query or retrieve matches outside the first 20.
    if filters != Filters():
        return None
    items = []
    remaining = 1200000
    for row in data["rows"][:LIMIT]:
        item = row.copy()
        detail = get_detail(data, row["ref"])
        if detail:
            item["budgetAmount"] = detail.get("budgetAmount")
            item["purchasingUnit"] = detail.get("purchasingUnit")
            size = len(json.dumps(detail, ensure_ascii=False).encode())
            if size <= remaining:
                item["loaded"] = detail
                remaining -= size
        items.append(item)
    return dict(items=items, more=False, total=data["total"], page=1,
                filters=filters.model_dump(), cachedAt=data["asOf"])


class Catalog:
    def __init__(self, store):
        self.store = store
        self.until = 0
        self.lock = threading.Lock()

    def lookup(self, payload, refresh=False):
        if isinstance(payload, Filters) and (refresh or payload != Filters()):
            return None
        with self.lock:
            if time.monotonic() >= self.until:
                self.data = read_index(self.store)
                self.until = time.monotonic() + 60
            data = self.data
        now = time.time()
        if not data["asOf"] or now-data["asOf"] > 36*3600:
            return None
        if isinstance(payload, Filters):
            if (now-data["asOf"] >= FRESH_SECONDS or
                    datetime.fromtimestamp(now, CN).date() != datetime.fromtimestamp(data["asOf"], CN).date()):
                return None
            return select(data, payload)
        if isinstance(payload, Notice):
            return get_detail(data, payload.model_dump())
        detail = get_detail(data, payload.ref.model_dump(), for_download=True)
        if not detail or not allowed(payload.fileName) or not any(
                f["cached"] and payload.matches(f) for f in detail["files"]):
            return None
        body = self.store.get(file_key(payload.rowGuid))
        if not body or len(body) != data["blobs"][payload.rowGuid]:
            return None
        name = quote(safe(payload.fileName), safe="")
        return StreamingResponse((body[n:n+65536] for n in range(0,len(body),65536)),
            media_type="application/octet-stream",
            headers={"Content-Disposition": "attachment; filename*=UTF-8''" + name,
                     "X-Bid-Cache": "hit", "Cache-Control": "private, no-store",
                     "X-Content-Type-Options": "nosniff"})
