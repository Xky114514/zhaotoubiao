"""从全国公告的原文入口逐跳查找公开附件，始终限定在同一公告。"""
import re
from collections import deque
from hashlib import sha256
from urllib.parse import parse_qs, unquote, urljoin, urlsplit

from bs4 import BeautifulSoup

BASE = "https://ygp.gdzwfw.gov.cn/ggzy-portal/"
MAPPING = BASE + "center/apis/dt2c/url-mapping/"
NOTICE = BASE + "center/apis/trading-notice/new/"
DOWNLOAD = BASE + "base/sys-file/download/"
HEADERS = {"Referer": BASE}
MISMATCH = "未能核实原公告与附件的对应关系，请在公告原文核对"
REDIRECTS = (301, 302, 303, 307, 308)
MAX_HOPS = 5
MAPPING_PATTERN = re.compile(re.escape(MAPPING) + r"([0-9]{1,24}-([A-Za-z0-9]{4}))")
GD_PAGE = re.compile(re.escape(BASE) + r"#/44/new/jygg/(v[123])/([AD])\?(.+)")
# 只接受公告路径，不允许把原文地址变成任意网站的代理。
PAGES = {
    "www.ggzy.gov.cn": r"/information/deal/html/[ab]/\d{6}/\d{4}/\d{8}/[\w-]+\.html",
    "ggzyjy.sc.gov.cn": r"/jyxx/[\w/-]+\.html?",
    "ggzy.guizhou.gov.cn": r"/tradeInfo/detailHtml",
    "zfcg.czt.fujian.gov.cn": r"/maincms-web/articleDetail",
}
NEXT_LINK = re.compile(r"(?:查看|点击|前往)?(?:原文(?:链接地址|链接|地址)?|公告原文|原公告|相关附件|附件列表|附件下载|招标文件下载)")


def trusted_path(url):
    if not url or len(url) > 4096 or re.search(r"[\s\\\x00-\x1f]", url):
        return None
    try:
        parsed = urlsplit(url)
    except ValueError:
        return None
    path = unquote(parsed.path)
    if (parsed.scheme != "https" or ".." in path.split("/") or "\\" in path
            or re.search(r"[\x00-\x1f]|%[0-9a-fA-F]{2}", path)):
        return None
    return parsed


def page_url(url):
    parsed = trusted_path(url)
    if not parsed:
        return False
    if MAPPING_PATTERN.fullmatch(url) or GD_PAGE.fullmatch(url):
        return True
    path = PAGES.get(parsed.netloc)
    return bool(path and re.fullmatch(path, parsed.path) and not parsed.fragment)


def compact(text):
    return re.sub(r"\s+", "", text or "")


def project_number(text):
    match = re.search(r"项目编号\s*[:：]\s*([^\s，,；;]+)", text)
    return match[1] if match else ""


def origin_info(doc, text, base=""):
    title = doc.select_one(".h4_o")
    if not title or not title.get_text(strip=True):
        return None
    links = doc.select(".detail_url a[href]")
    links.extend(a for a in doc.select("#mycontent a[href]") if NEXT_LINK.fullmatch(compact(a.get_text())))
    links.extend(doc.select("#mycontent iframe[src]"))
    for link in links:
        target = (link.get("href") or link.get("src") or "").strip()
        if not target or target.startswith("#"):
            continue
        try:
            url = urljoin(base, target)
        except ValueError:
            continue
        if not page_url(url):
            continue
        origin = dict(project=project_number(text), title=title.get_text(strip=True))
        mapping = MAPPING_PATTERN.fullmatch(url)
        if mapping:
            origin["mapping"] = mapping[1]
        else:
            origin["url"] = url
        return origin
    return None


def entry_url(origin):
    return MAPPING + origin["mapping"] if "mapping" in origin else origin["url"]


def verify_timeline(api, ref, origin):
    # 工程公告的项目编号常只出现在全国平台外层时间线。只读取所选公告的头部。
    response = api.request("timeline", ref.url(), timeout=10)
    doc = BeautifulSoup(response.text, "html.parser")
    title, info = doc.select_one(".h4_o"), doc.select_one(".p_o")
    if not title or compact(title.get_text()) != compact(origin["title"]) or not info:
        raise RuntimeError(MISMATCH)
    origin["project"] = project_number(info.get_text(" ", strip=True))
    if not origin["project"]:
        raise RuntimeError(MISMATCH)


def notice_params(route, origin, biz):
    version, trading, query = route.groups()
    fields = parse_qs(query, max_num_fields=40)
    params = dict(version=version, tradingType=trading)
    for key, pattern in (("siteCode", r"44[0-9]{4}"), ("noticeId", r"[a-zA-Z0-9_-]{1,128}"),
                         ("bizCode", r"[a-zA-Z0-9]{4}"), ("projectCode", r"[^\x00-\x1f]{1,180}")):
        values = fields.get(key, [])
        if len(values) != 1 or not re.fullmatch(pattern, values[0]):
            raise RuntimeError(MISMATCH)
        params[key] = values[0]
    if params["projectCode"] != origin["project"] or (biz and params["bizCode"] != biz):
        raise RuntimeError(MISMATCH)
    return params


def read_data(api, operation, url, **params):
    response = api.request(operation, url, params=params, headers=HEADERS, timeout=10)
    data = response.json()
    if isinstance(data, dict) and "errcode" in data:
        if data["errcode"] != 0:
            raise RuntimeError("原公告平台未返回公开文件信息，请查看公告原文")
        return data["data"]
    return data


def gd_columns(api, params, origin):
    node = read_data(api, "node", NOTICE + "singleNode", classify="",
                     **{k:params[k] for k in ("siteCode", "bizCode", "tradingType")})
    if not node:
        raise RuntimeError(MISMATCH)
    data = read_data(api, "original", NOTICE + "detail", nodeId=str(node), **params)
    if not data or compact(data.get("title")) != compact(origin["title"]):
        raise RuntimeError(MISMATCH)
    for key in ("noticeId", "projectCode"):
        if data.get(key) and data[key] != params[key]:
            raise RuntimeError(MISMATCH)
    return data["tradingNoticeColumnModelList"]


def next_pages(doc, url):
    # 不遍历关联公告、导航、操作手册或任意脚本。
    for meta in doc.select("meta[http-equiv][content]"):
        if meta["http-equiv"].lower() == "refresh":
            match = re.fullmatch(r"\s*\d+\s*;\s*url\s*=\s*(.+?)\s*", meta["content"], re.I)
            if match:
                yield urljoin(url, match[1].strip("'\""))
    for a in doc.select("a[href]"):
        if NEXT_LINK.fullmatch(compact(a.get_text())):
            yield urljoin(url, a["href"].strip())
    for frame in doc.select("iframe[src]"):
        yield urljoin(url, frame["src"].strip())


def resolve_files(api, origin, ref=None):
    """跟随受信任的重定向、原文及附件页，在广东动态详情页读取结构化附件。"""
    queue = deque([(entry_url(origin), None)])
    visited = set()
    documents = []
    while queue:
        url, biz = queue.popleft()
        if not page_url(url):
            raise RuntimeError(MISMATCH)
        if url in visited or len(visited) >= MAX_HOPS:
            raise RuntimeError("原文跳转异常或次数过多，请核对原文")
        visited.add(url)
        route = GD_PAGE.fullmatch(url)
        if route:
            if not origin["project"] and ref:
                verify_timeline(api, ref, origin)
            params = notice_params(route, origin, biz)
            columns = gd_columns(api, params, origin)
            files = [f for col in columns for f in col.get("noticeFileBOList") or []]
            linked = []
            for col in columns:
                if col.get("richtext"):
                    doc = BeautifulSoup(col["richtext"], "html.parser")
                    documents.append((doc, BASE))
                    linked.extend(p for p in next_pages(doc, BASE) if page_url(p) and p not in visited)
            if files or not linked:
                return params["version"], files, documents
            # 有些原文只给出了下一级附件页。继续核实同一公告，不遍历相关项目。
            for target in dict.fromkeys(linked):
                queue.append((target, params["bizCode"]))
            continue
        mapping = MAPPING_PATTERN.fullmatch(url)
        if mapping:
            if biz and biz != mapping[2]:
                raise RuntimeError(MISMATCH)
            biz = mapping[2]
        response = api.request("mapping" if mapping else "source", url,
                               headers=HEADERS if mapping else {}, timeout=8, accept=(200, *REDIRECTS))
        if response.status_code in REDIRECTS:
            location = response.headers.get("location", "")
            if not location:
                raise RuntimeError(MISMATCH)
            queue.appendleft((urljoin(url, location), biz))
            continue
        doc = BeautifulSoup(response.text, "html.parser")
        # 中转页只提供下一跳。只有标题相符的页面可以贡献附件。
        headings = doc.select("h1,h2,h3,h4,.h4_o,.title,.article-title,title")
        project = project_number(doc.get_text(" ", strip=True))
        if origin["project"] and project and project != origin["project"]:
            raise RuntimeError(MISMATCH)
        title = compact(origin["title"])
        if any(compact(h.get_text()) == title or compact(h.get_text()).startswith(title + "_") for h in headings):
            documents.append((doc, url))
        for target in next_pages(doc, url):
            if page_url(target) and target not in visited and (target, biz) not in queue:
                queue.append((target, biz))
    if not documents:
        raise RuntimeError(MISMATCH)
    return None, [], documents


def source_file(version, file):
    guid = file.get("rowGuid") or ""
    flow = str(file.get("flowId"))
    if (not re.fullmatch(r"v[123]", version or "") or not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", guid)
            or not re.fullmatch(r"[0-9]{1,32}", flow)):
        raise RuntimeError(MISMATCH)
    return dict(version=version, rowGuid=guid, flowId=flow)


def source_key(origin, source):
    # 同一项目的不同标段可能存在同名文件。文件标识跟随公告和原站文件编号。
    return sha256((entry_url(origin) + "\n" + source["rowGuid"]).encode()).hexdigest()


def download_original(api, origin, name, timeout, source=None):
    if not source:
        # 兼容旧的直链记录。只有同一公告中唯一同名的附件才可用作备用下载。
        if api.last_origin != origin:
            api.origin_files = resolve_files(api, origin)[:2]
            api.last_origin = origin
        version, files = api.origin_files
        matches = [f for f in files if f.get("fileName") == name]
        if len(matches) != 1:
            raise RuntimeError(MISMATCH)
        source = source_file(version, matches[0])
    verified = source_file(source["version"], source)
    version, guid, flow = verified["version"], verified["rowGuid"], verified["flowId"]
    check = read_data(api, "precheck", DOWNLOAD + "precheck/" + guid, siteCode="44")
    if not check or check.get("allow") is not True or check.get("needCaptcha") is not False:
        raise RuntimeError("原公告平台要求验证或不允许下载，请查看公告原文")
    url = f"{DOWNLOAD}{version}/{guid}?{flow}"
    response = api.request("download", url, headers=HEADERS, stream=True, timeout=timeout,
                           accept=(200, *REDIRECTS))
    if response.status_code == 200:
        return response
    response.close()
    return api.direct_file(urljoin(url, response.headers.get("location", "")), timeout)
