"""全国公共资源交易平台，供命令行、本机版及在线版共用。"""
from collections import Counter
from contextlib import closing, contextmanager
from datetime import date
from decimal import Decimal
from hashlib import sha256
from html import unescape
from pathlib import Path
import re
import tempfile
import time
from urllib.parse import unquote, urljoin, urlsplit
import zipfile

from bs4 import BeautifulSoup
import certifi
from curl_cffi import requests
from curl_cffi.requests.exceptions import ConnectionError, RequestException, Timeout
from pydantic import BaseModel, Field

from .origin import (MAX_HOPS, REDIRECTS, download_original, entry_url, origin_info,
                     resolve_files, source_file, source_key, trusted_path)
from .query import KEYWORD, LIMIT, PROVINCES, cities

BASE = "https://www.ggzy.gov.cn"
SITE = BASE + "/deal/dealList.html"
SEARCH = BASE + "/information/pubTradingInfo/getTradList"
FILE_HOST = "https://gdgpo.czt.gd.gov.cn/gpx-bid-file/"
file_host_retry_at = 0
ATTACHMENT_VERSION = 2


class Notice(BaseModel, extra="forbid"):
    noticeId: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,128}$")
    regionCode: str = Field(pattern=r"^[0-9]{6}$")
    stage: str = Field(pattern=r"^[0-9]{4}$")
    publishDate: str = Field(pattern=r"^[0-9]{8}$")

    def url(self, body=False):
        # 全国平台 a 页面是公告时间线，同一公告的 b 页面是正文 iframe。
        kind = "b" if body else "a"
        return (f"{BASE}/information/deal/html/{kind}/{self.regionCode}/{self.stage}/"
                f"{self.publishDate}/{self.noticeId}.html")


def parse_list(data, filters):
    if int(data["current"]) != filters.page or not isinstance(data["records"], list):
        raise RuntimeError("全国平台未返回对应分页结果")
    items = {}
    kw = (filters.keyword or KEYWORD).strip()
    for row in data["records"]:
        title = unescape(row["title"]).strip()
        if kw and kw not in title:
            continue
        day = date.fromisoformat(row["publishTime"][:10])
        if filters.province and row["province"] != filters.province:
            continue
        if filters.start and not filters.start <= day.isoformat() <= filters.end:
            continue
        ref = Notice(noticeId=row["id"], regionCode=row["province"], stage=row["informationType"],
                     publishDate=day.strftime("%Y%m%d"))
        if urljoin(BASE, row["url"]) != ref.url():
            raise RuntimeError("全国平台公告链接格式有变，请在原站核对")
        # 市和平台经常返回 null，筛选以服务端 DEAL_CITY / DEAL_PLATFORM 为准。
        place = row.get("provinceText") or PROVINCES.get(ref.regionCode, "")
        city = row.get("cityText") or cities(ref.regionCode).get(filters.city)
        if city and city != place:
            place += " · " + city
        items.setdefault(ref.noticeId, dict(
            title=title, ref=ref.model_dump(), url=ref.url(), publishTime=day.isoformat(),
            areaName=place, businessType=row.get("businessTypeText"), infoType=row.get("informationTypeText"),
            platformName=row.get("transactionSourcesPlatformText")))
        if len(items) == LIMIT:
            break
    total = int(data["total"])
    pages = int(data.get("pages") or ((total + LIMIT - 1) // LIMIT))
    return dict(items=list(items.values()), page=filters.page, more=filters.page < pages and bool(items),
                total=total, filters=filters.model_dump())


def safe(name):
    return re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", name).strip(" .") or "未命名"


def allowed(name):
    return Path(name).suffix.lower() in {".pdf", ".docx", ".doc", ".zip", ".rar", ".7z",
                                         ".xls", ".xlsx", ".ofd", ".txt", ".png", ".jpg", ".jpeg", ".wps"}


def file_url(url):
    parsed = trusted_path(url)
    if not parsed or parsed.fragment:
        return False
    path = unquote(parsed.path)
    if parsed.netloc in {"gpx.ccgp-sichuan.gov.cn", "zfcg.czt.fujian.gov.cn"}:
        return path == "/gpx-public-file" and parsed.query.startswith("accessCode=")
    prefixes = {
        "gdgpo.czt.gd.gov.cn": "/gpx-bid-file/",
        "www.ggzy.gov.cn": "/information/",
        "obs.gcy.zfcg.gxzf.gov.cn": "/guangxi-xc-gov-open-doc/",
        "zcy-gov-open-doc.oss-cn-north-2-gov-1.aliyuncs.com": "/",
        "ggzyjy.sc.gov.cn": "/jyxx/",
    }
    prefix = prefixes.get(parsed.netloc)
    return bool(prefix and path.startswith(prefix) and allowed(path))


def attachments(content, base):
    files = {}
    for a in content.select("a[href]"):
        href = a["href"].strip()
        if not href or href.startswith("#"):
            continue
        try:
            url = urljoin(base, href)
            if not file_url(url):
                continue
        except ValueError:
            continue
        name = safe(a.get_text(strip=True))
        if re.search(r"操作手册|操作指南|CA认证驱动|制作工具|浏览器下载", name, re.I):
            continue
        path = unquote(urlsplit(url).path)
        suffix = Path(path).suffix
        if suffix and (not allowed(name) or Path(name).suffix.lower() != suffix.lower()):
            name = safe(path.split("/")[-1])
        if not allowed(name):
            continue
        guid = sha256(url.encode()).hexdigest()
        files[guid] = dict(rowGuid=guid, fileName=name[-240:], url=url)
    return list(files.values())


def supplement(api, ref, result):
    origin = result["origin"]
    if not origin:
        return
    version, files, documents = resolve_files(api, origin, ref)
    api.last_origin, api.origin_files = origin, (version, files)
    direct = {f["rowGuid"]: f for f in result["files"]}
    for doc, base in documents:
        for f in attachments(doc, base):
            direct.setdefault(f["rowGuid"], f)
    # 按原站文件编号去重。同名、不同编号的原件分别保留。
    native = {}
    for raw in files:
        if not raw.get("fileName") or not allowed(raw["fileName"]):
            continue
        try:
            source = source_file(version, raw)
        except RuntimeError:
            result["attachmentError"] = "部分原站附件缺少下载信息，请在原发布平台核对。"
            continue
        key = source_key(origin, source)
        native[key] = dict(rowGuid=key, fileName=safe(raw["fileName"])[-240:], sourceFile=source)
    names = Counter(f["fileName"] for f in native.values())
    for key, file in native.items():
        matches = [f for f in direct.values() if f["fileName"] == file["fileName"]]
        if len(matches) == 1 and names[file["fileName"]] == 1:
            matches[0]["sourceFile"] = file["sourceFile"]
        else:
            direct[key] = file
    result["files"] = list(direct.values())


def parse_detail(html, base):
    doc = BeautifulSoup(html, "html.parser")
    content = doc.select_one("#mycontent")
    if not content:
        raise RuntimeError("全国平台未提供可读取的正文，请查看公告原文")
    # 政府采购公告内嵌转义 HTML，合同通常直接展示表格。
    for section in content.select(".detail_content"):
        if not section.find() and "<" in section.get_text():
            section.replace_with(BeautifulSoup(section.get_text(), "html.parser"))
    for el in content.select("script,style,noscript"):
        el.decompose()
    for el in content.select("iframe"):
        el.clear()  # 保留 src 供原文识别，不将框架内的占位文字视作正文。
    files = attachments(content, base)
    owner = content.select_one(".noticePurchase-purchaserOrgName")
    for el in content.select("p,div,tr,li,br,h1,h2,h3,h4,h5,h6"):
        el.insert_before("\n")
        el.insert_after("\n")
    for el in content.select("td,th"):
        el.insert_after("  ")
    text = "\n".join(re.sub(r"[ \t\xa0]+", " ", s.strip()) for s in content.get_text().splitlines() if s.strip())
    origin = origin_info(doc, text, base)
    if not text and not files and not origin:
        raise RuntimeError("全国平台未提供可读取的正文，请查看公告原文")
    match = re.search(r"(?:^|\n)(?:\d+[.、．]\s*)?(?:项目|采购)?预算(?:金额)?\s*[:：]\s*"
                      r"(?:人民币)?\s*([\d,，.]+)\s*(万?)元", text)
    budget = None
    if match:
        number = re.sub("[,，]", "", match[1])
        if re.fullmatch(r"\d{1,16}(?:\.\d+)?", number):
            budget = str(Decimal(number) * (10000 if match[2] else 1))
    buyer = re.search(r"采购人(?:信息\s*名\s*称|名称)\s*[:：]?\s*([^\n]+)", text)
    return dict(content=text, files=files, budgetAmount=budget, origin=origin,
                purchasingUnit=owner.get_text(strip=True) if owner else (buyer[1].strip() if buyer else None))


def valid(path, suffix):
    if not path.is_file():
        return False
    with path.open("rb") as f:
        head = f.read(512).lstrip()
    if not head or head.startswith((b"<", b"{", b"[")):
        return False
    if suffix in (".docx", ".xlsx", ".zip", ".ofd"):
        return zipfile.is_zipfile(path)
    if suffix == ".pdf":
        return head.startswith(b"%PDF-")
    return True


class Portal:
    def __init__(self, client, interval, pace=None):
        self.client = client
        self.interval = interval
        self.next_at = 0
        self.pace = pace
        self.last_origin = None
        self.origin_files = None
        self.can_retry_detail = False

    def request(self, operation, url, *, accept=(200,), **kwargs):
        try:
            return self._request(operation, url, accept, kwargs)
        except (ConnectionError, Timeout):
            if not self.can_retry_detail or operation not in {"detail", "timeline", "mapping", "source", "node", "original"}:
                raise
            # 每份公告的整个查找过程最多补试一次，沿用原有请求间隔。
            self.can_retry_detail = False
            return self._request(operation, url, accept, kwargs)

    def _request(self, operation, url, accept, kwargs):
        if self.pace:
            self.pace(operation)
        else:
            time.sleep(max(0, self.next_at - time.monotonic()))
        try:
            method = "POST" if "data" in kwargs else "GET"
            response = self.client.request(method, url, allow_redirects=False, **kwargs)
        finally:
            self.next_at = time.monotonic() + self.interval
        if response.status_code not in accept:
            response.close()
            raise RuntimeError(f"原站返回 HTTP {response.status_code}，请在公告原站核对")
        return response

    def search(self, filters):
        response = self.request("search", SEARCH, data=filters.form(), timeout=20)
        result = response.json()
        code = str(result.get("code"))
        if code != "200":
            raise RuntimeError({
                "829": "全国平台要求验证码，请前往原站完成验证并查询",
                "800": "全国平台提示访问过于频繁，请稍后重试",
                "804": "请缩短发布时间或选择更具体的地区",
                "801": "全国平台拒绝了查询，请检查筛选条件",
            }.get(code, "全国平台查询失败，请稍后重试"))
        return parse_list(result["data"], filters)

    def detail(self, ref):
        self.can_retry_detail = True
        url = ref.url(body=True)
        response = self.request("detail", url, headers={"Referer": ref.url()}, timeout=12)
        result = parse_detail(response.text, url)
        result["attachmentVersion"] = ATTACHMENT_VERSION
        if result["origin"]:
            result["sourceUrl"] = entry_url(result["origin"])
            try:
                supplement(self, ref, result)
            except (RequestException, RuntimeError, ValueError, KeyError, TypeError, AttributeError) as exc:
                # 保留已找到的直链和正文，网络故障不能被缓存成“无附件”。
                result["attachmentError"] = (str(exc) if isinstance(exc, RuntimeError) else
                                             "暂时无法读取原发布平台的附件，请稍后重试。")
        self.can_retry_detail = False
        return result

    def direct_file(self, url, timeout, operation="download"):
        visited = set()
        for _ in range(MAX_HOPS):
            if url in visited or not file_url(url):
                raise RuntimeError("附件跳转异常，请在原站核对")
            visited.add(url)
            response = self.request(operation, url, stream=True, timeout=timeout, accept=(200, *REDIRECTS))
            if response.status_code == 200:
                return response
            response.close()
            url = urljoin(url, response.headers.get("location", ""))
        raise RuntimeError("附件跳转次数过多，请在原站核对")

    def open_file(self, file, origin, timeout):
        global file_host_retry_at
        url = file.get("url")
        source = file.get("sourceFile")
        if not url:
            if not origin or not source or file["rowGuid"] != source_key(origin, source):
                raise RuntimeError("原站附件与公告不匹配")
            return download_original(self, origin, file["fileName"], timeout, source)
        if not origin or not url.startswith(FILE_HOST):
            return self.direct_file(url, timeout)
        # Only switch on connection failures, never HTTP denials or invalid content.
        if time.monotonic() >= file_host_retry_at:
            try:
                return self.direct_file(url, (5, timeout), "direct")
            except (ConnectionError, Timeout):
                file_host_retry_at = time.monotonic() + 300
        return download_original(self, origin, file["fileName"], timeout, source)

    def download(self, file, folder, max_bytes=300*1024**2, *, timeout=120, origin=None):
        if not allowed(file["fileName"]) or (file.get("url") and not file_url(file["url"])):
            raise RuntimeError("此附件请在公告原站下载")
        target = folder / (file["rowGuid"][:10] + "_" + safe(file["fileName"])[-100:])
        suffix = target.suffix.lower()
        if valid(target, suffix):
            print("已有文件，跳过", target)
            return target
        tmp = target.with_suffix(target.suffix + ".part")
        try:
            with closing(self.open_file(file, origin, timeout)) as r:
                if any(x in r.headers.get("content-type", "").lower() for x in ("html", "json")):
                    raise RuntimeError("平台未返回附件，请在公告原站下载")
                length = r.headers.get("content-length", "")
                if length.isdigit() and int(length) > max_bytes:
                    raise RuntimeError("附件超过大小限制，请在公告原站下载")
                with tmp.open("wb") as out:
                    for block in r.iter_content():
                        if out.tell() + len(block) > max_bytes:
                            raise RuntimeError("附件超过大小限制，请在公告原站下载")
                        out.write(block)
            if not valid(tmp, suffix):
                with tmp.open("rb") as stream:
                    header = stream.read(4096).lstrip()
                if header.startswith(b"<") and "维护".encode() in header:
                    raise RuntimeError("原站返回系统维护页，未取得附件，请稍后重试")
                raise RuntimeError("附件格式校验失败，请在公告原站下载")
            tmp.replace(target)
            print("已下载", target)
            return target
        finally:
            tmp.unlink(missing_ok=True)
            self.next_at = time.monotonic() + self.interval


@contextmanager
def portal(interval, pace=None):
    with tempfile.TemporaryDirectory() as tmp:
        # Windows 下 libcurl 可能无法读取中文项目路径下的 CA 文件。
        ca = Path(tmp) / "ca.pem"
        ca.write_bytes(Path(certifi.where()).read_bytes())
        with requests.Session(impersonate="chrome", verify=str(ca), timeout=30,
                              headers={"Referer": SITE}) as client:
            yield Portal(client, interval, pace)
