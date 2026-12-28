"""预存全国平台默认查询的前 20 条，更新时移除已不在首页的公告。"""
import os
import time
import tempfile
from pathlib import Path

from .catalog import Disk, file_key, needs_discovery, publish, read_index
from .portal import FILE_HOST, Notice, allowed, portal
from .query import Filters, LIMIT
from .service import Attachment, INTERVAL

DAY = 86400
CAPACITY = int(os.getenv("GD_CACHE_MB", "600"))*1024**2
MAX_FILE = 32*1024**2


def refresh_rows(api, data, until):
    if time.monotonic() >= until:
        return False
    result = api.search(Filters())
    rows = result["items"][:LIMIT]
    if result["total"] and not rows:
        return False
    refs = {row["ref"]["noticeId"]: row["ref"] for row in rows}
    data.update(rows=rows, total=result["total"], asOf=int(time.time()))
    data["details"] = {k:v for k,v in data["details"].items() if v["ref"] == refs.get(k)}
    return True


def priority(file):
    name = file["fileName"]
    if any(w in name for w in ("招标文件", "磋商文件", "采购文件", "谈判文件")):
        return 0
    if "委托" in name or "协议" in name:
        return 2
    return 1


def clean(data):
    live = {f["rowGuid"] for d in data["details"].values() for f in d["files"]}
    removed = [k for k in data["blobs"] if k not in live]
    for k in removed:
        del data["blobs"][k]
    ids = live | {row["ref"]["noticeId"] for row in data["rows"]}
    data["retry"] = {k:t for k,t in data["retry"].items() if t>time.time() and k in ids}
    return [file_key(k) for k in removed]


def warm(store, seconds=275, refresh=True, bootstrap=False, download_files=True):
    deadline = time.monotonic()+seconds
    data = read_index(store)
    errors = 0
    last_write = time.monotonic()

    def checkpoint():
        nonlocal last_write
        obsolete = clean(data) if download_files else []
        publish(store, data)
        if obsolete:store.delete(obsolete)
        last_write = time.monotonic()

    with portal(max(5, INTERVAL)) as api:
        if refresh:
            if not refresh_rows(api, data, deadline-45):
                return {"complete": False}
            checkpoint()
        # Finish the first page's metadata before spending time on file hosts.
        try:
            for x in data["rows"][:LIMIT]:
                if time.monotonic() >= deadline-35 or errors >= 3:
                    break
                ref = x["ref"]
                nid = ref["noticeId"]
                d = data["details"].get(nid)
                if time.monotonic()-last_write > 100:
                    checkpoint()
                # Upgrade cached notices that predate the official source mapping.
                upgrade = d and (needs_discovery(d) or ("origin" not in d and any(
                    f.get("url", "").startswith(FILE_HOST) and f["rowGuid"] not in data["blobs"] for f in d["files"])))
                if (not d or upgrade) and data["retry"].get(nid,0) <= time.time():
                    try:
                        fresh = api.detail(Notice.model_validate(ref))
                        if fresh.get("attachmentError"):
                            data["retry"][nid] = int(time.time()) + 600
                            if d and d["files"]:
                                continue
                        else:
                            data["retry"].pop(nid, None)
                        d = fresh
                        d.update(ref=ref,checked=int(time.time()))
                        data["details"][nid] = d
                        if upgrade and d.get("origin"):
                            for f in d["files"]:
                                data["retry"].pop(f["rowGuid"], None)
                        errors = 0
                    except Exception as e:
                        data["retry"][nid] = int(time.time())+DAY
                        errors += 1
                        if "429" in str(e) or "403" in str(e):
                            break
                        continue
            checkpoint()
            if not download_files:
                return dict(rows=len(data["rows"]), details=len(data["details"]),
                            files=len(data["blobs"]), size=sum(data["blobs"].values()), errors=errors)
            # Prioritize bidding documents over large award disclosures without changing list order.
            def notice_priority(row):
                files = data["details"].get(row["ref"]["noticeId"], {}).get("files", [])
                return min((priority(f) for f in files if f["rowGuid"] not in data["blobs"]), default=3)

            for x in sorted(data["rows"][:LIMIT], key=notice_priority):
                ref = x["ref"]
                nid = ref["noticeId"]
                d = data["details"].get(nid)
                if not d:
                    continue
                for f in sorted(d["files"], key=priority):
                    guid = f["rowGuid"]
                    if guid in data["blobs"] or data["retry"].get(guid,0)>time.time() or not allowed(f["fileName"]):
                        continue
                    if time.monotonic() >= deadline-65 or errors>=3:
                        break
                    available = CAPACITY-sum(data["blobs"].values())
                    # Once full, replace the oldest files first, never evict for older notices.
                    if available < MAX_FILE:
                        older = [a["rowGuid"] for r in reversed(data["rows"])
                                 if r["ref"]["publishDate"] < ref["publishDate"]
                                 for a in data["details"].get(r["ref"]["noticeId"],{}).get("files",[])
                                 if a["rowGuid"] in data["blobs"]]
                        if not older:
                            continue
                        evicted = []
                        for old in older:
                            if old in data["blobs"]:
                                available += data["blobs"].pop(old)
                                evicted.append(file_key(old))
                            if available >= MAX_FILE:
                                break
                        checkpoint()
                        store.delete(evicted)
                    try:
                        Attachment(ref=ref, rowGuid=guid, fileName=f["fileName"])
                        with tempfile.TemporaryDirectory() as tmp:
                            path = api.download(f, Path(tmp), max_bytes=min(MAX_FILE,available), origin=d.get("origin"),
                                                timeout=75 if bootstrap else 22)
                            body = path.read_bytes()
                        store.put(file_key(guid), body)
                        data["blobs"][guid] = len(body)
                        data["retry"].pop(guid, None)
                        errors = 0
                    except Exception as e:
                        print("附件预存失败", nid, guid[:10], type(e).__name__)
                        data["retry"][guid] = int(time.time())+DAY
                        if "429" in str(e) or "403" in str(e):
                            errors = 3
                        elif "验证" not in str(e):
                            errors += 1
                    else:
                        if isinstance(store, Disk):
                            # Publish each completed local file while the batch continues.
                            checkpoint()
        finally:
            checkpoint()
    return dict(rows=len(data["rows"]), details=len(data["details"]),
                files=len(data["blobs"]), size=sum(data["blobs"].values()), errors=errors)


def local_update():
    store = Disk()
    while True:
        try:
            if time.time()-read_index(store)["asOf"] >= DAY:
                warm(store, seconds=1200, download_files=False)
        except Exception as exc:
            print("预存任务暂未完成，稍后重试", type(exc).__name__)
        time.sleep(3600)


if __name__ == "__main__":
    print(warm(Disk(), seconds=14400, bootstrap=True))
