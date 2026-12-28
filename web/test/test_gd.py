import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from unittest.mock import Mock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from web.gd import service
from web.gd.portal import BASE, SEARCH, Portal, file_url, parse_detail, parse_list
from web.gd.query import CN, Filters, KEYWORD, LIMIT, PERIODS


def record(i, stage="0201", province="440000", day="2026-12-01"):
    uid = f"0044{i:032d}"
    return dict(id=uid, title=f"项目{i}食材配送", publishTime=day, informationType=stage,
                province=province, city=None, cityText=None, informationTypeText="采购/资审公告",
                businessTypeText="政府采购", transactionSourcesPlatformText=None,
                url=f"/information/deal/html/a/{province}/{stage}/{day.replace('-','')}/{uid}.html")


def listing(n=24):
    return dict(records=[record(i) for i in range(n)], total=n, current=1)


HTML = """
<div id="mycontent"><div class="detail_content">
  &lt;style&gt;hidden&lt;/style&gt;&lt;p&gt;预算金额：2,763,024.00元&lt;/p&gt;
  &lt;p&gt;采购人信息&lt;/p&gt;&lt;p&gt;名 称：测试单位&lt;/p&gt;
  &lt;a href="https://gdgpo.czt.gd.gov.cn/gpx-bid-file/tender.pdf?accessCode=example"&gt;采购文件.pdf&lt;/a&gt;
  &lt;a href="https://invalid.example.org/other.zip"&gt;外站.zip&lt;/a&gt;
</div></div>"""


class AgentTest(unittest.TestCase):
    def setUp(self):
        app = FastAPI()
        app.include_router(service.router_for("web"))
        self.client = TestClient(app, headers={"X-Bid": "web"})
        service.detail_cache.clear()
        service.next_request.clear()
        self.addCleanup(service.detail_cache.clear)
        self.ref = parse_list(listing(1), Filters())["items"][0]["ref"]

    def test_search_form_subject_order_and_cap(self):
        client = Mock()
        client.request.return_value.status_code = 200
        client.request.return_value.json.return_value = dict(code=200, data=listing(38))
        result = Portal(client, 0).search(Filters())
        client.request.assert_called_once_with("POST", SEARCH, allow_redirects=False,
            data=dict(SOURCE_TYPE="1", FINDTXT=KEYWORD, DEAL_TIME="05", DEAL_PROVINCE="440000",
                      PAGENUMBER=1), timeout=20)
        self.assertEqual(result["total"], 38)
        self.assertEqual([i["title"] for i in result["items"]], [record(i)["title"] for i in range(LIMIT)])
        self.assertEqual(result["items"][0]["url"], BASE + record(0)["url"])
        self.assertFalse(result["more"])

    def test_dates_and_source_filters(self):
        now = datetime.now(CN).date()
        begin = (now-timedelta(days=10)).isoformat()
        f = Filters(city="440300", platform="124403004557484022", infoType="交易公告",
                    period="时间区间", start=begin, end=now.isoformat())
        self.assertEqual(f.form(), dict(FINDTXT=KEYWORD, DEAL_PROVINCE="440000", SOURCE_TYPE="1",
            DEAL_CITY="440300", DEAL_PLATFORM="124403004557484022", DEAL_STAGE="0001",
            DEAL_TIME="06", TIMEBEGIN=begin, TIMEEND=now.isoformat(), PAGENUMBER=1))
        self.assertEqual(Filters(infoType="成交公示").form()["DEAL_STAGE"],"0002")
        for period in list(PERIODS)[:-1]:
            q = Filters(province="", period=period, start=begin, end=begin).form()
            self.assertNotIn("DEAL_PROVINCE", q)
            self.assertNotIn("TIMEBEGIN", q)
            self.assertNotIn("TIMEEND", q)
        rows = [record(1, day=begin), record(1, day=begin), record(2, province="310000", day=begin),
                record(3, day=now.isoformat()), dict(record(4, day=begin), title="食材供应"),
                record(5, day=(now-timedelta(days=11)).isoformat())]
        result = parse_list(dict(records=rows, current=1, total=6), f)
        self.assertEqual(len(result["items"]), 2)
        self.assertIn("深圳市", result["items"][0]["areaName"])

    def test_unrestricted_information_types_and_empty_results(self):
        rows = [record(1, "0202"), record(2, "0203"), record(3, "0101", "510000")]
        results = parse_list(dict(records=rows, total=3, current=1), Filters(province=""))
        self.assertEqual([x["ref"]["stage"] for x in results["items"]], ["0202", "0203", "0101"])
        self.assertEqual(parse_list(listing(0), Filters())["items"], [])
        with self.assertRaises(RuntimeError):
            parse_list(dict(listing(1), records=[dict(record(1), url="https://invalid.example/a")]), Filters())

    def test_verification_or_rate_limit_does_not_turn_into_empty_list(self):
        client = Mock()
        client.request.return_value.status_code = 200
        for code, text in ((829, "验证码"), (800, "频繁"), (804, "地区"), (801, "检查")):
            client.request.return_value.json.return_value = {"code":code}
            with self.assertRaisesRegex(RuntimeError, text):
                Portal(client, 0).search(Filters())

    def test_detail_and_download(self):
        http = Mock()
        http.request.return_value.status_code = 200
        http.request.return_value.text = HTML
        api = Portal(http, 0)
        with patch.object(service, "portal") as session:
            session.return_value.__enter__.return_value = api
            detail = self.client.post("/api/gd", json=self.ref).json()
            self.assertNotIn("hidden", detail["content"])
            self.assertEqual(detail["budgetAmount"], "2763024.00")
            self.assertEqual(detail["purchasingUnit"], "测试单位")
            self.assertEqual(len(detail["files"]), 1)
            self.assertEqual(http.request.call_args.args[1], BASE+record(0)["url"].replace("/a/", "/b/"))
            file = detail["files"][0]
            params = dict(ref=self.ref, rowGuid=file["rowGuid"], fileName=file["fileName"])
            invalid = self.client.post("/api/gd", json=dict(params, rowGuid="0"*64))
            self.assertEqual(invalid.status_code, 404)
            self.assertEqual(self.client.post("/api/gd", json=dict(params, url=file["url"])).status_code, 422)
            http.request.assert_called_once()
            http.request.return_value.headers = {"content-type":"application/pdf"}
            http.request.return_value.iter_content.return_value = [b"%PDF-example"]
            response = self.client.post("/api/gd", json=params)
            self.assertEqual(response.content, b"%PDF-example")
            self.assertEqual(http.request.call_count, 2)
            self.assertEqual(http.request.call_args.args[1], file["url"])
            self.assertFalse(http.request.call_args.kwargs["allow_redirects"])

    def test_plain_contract_and_untrusted_links(self):
        html = '<div id="mycontent"><table><tr><th>采购人名称</th><td>甲方</td></tr></table></div>'
        detail = parse_detail(html, BASE)
        self.assertEqual(detail["purchasingUnit"], "甲方")
        self.assertEqual(detail["files"], [])
        self.assertIsNone(detail["budgetAmount"])
        numbered = '<div id="mycontent"><p>3.项目预算：3110000.00元</p></div>'
        self.assertEqual(parse_detail(numbered, BASE)["budgetAmount"], "3110000.00")
        for url in ("http://127.0.0.1/a.pdf","https://www.ggzy.gov.cn@evil.com/information/f.zip",
                    "https://gdgpo.czt.gd.gov.cn/gpx-bid-file/%2e%2e/file.pdf", "javascript:void(0)"):
            self.assertFalse(file_url(url))

    def test_validation(self):
        self.assertEqual(self.client.post("/api/gd", json=self.ref, headers={"X-Bid":"local"}).status_code, 403)
        with patch.object(service, "portal") as session:
            for params in [dict(keyword="其他"),dict(page=2),dict(province="310000",city="440300"),
                           dict(period="时间区间", start="2020-01-02", end="2020-01-01"),
                           dict(platform="wrong"),dict(infoType="招标"),dict(self.ref,noticeId="../x")]:
                self.assertEqual(self.client.post("/api/gd", json=params).status_code, 422)
            session.assert_not_called()

    def test_cli_limits_and_saved_preferences(self):
        from gd_tenders import make_filters, options_to_args, run
        self.assertEqual(make_filters("广东","深圳市","不限","交易公告","近三月",None,None).city,"440300")
        self.assertEqual(options_to_args({"keyword":"其他","max-pages":10}), [])
        with tempfile.TemporaryDirectory() as tmp:
            api = Mock()
            api.search.return_value = parse_list(listing(45), Filters())
            api.detail.return_value = {"files":[]}
            with patch("builtins.print"):
                run(Mock(limit=35,output=Path(tmp)), api, Filters())
            self.assertEqual(len(list(Path(tmp).glob("*/公告.json"))), LIMIT)
            api.search.assert_called_once()
            self.assertEqual(api.detail.call_count, LIMIT)

    def test_pacing(self):
        with patch.object(service.time, "monotonic", return_value=100), patch.object(service.time, "sleep") as sleep:
            for operation in ("search", "detail", "download"):
                service.pace(operation)
            sleep.assert_not_called()
            service.pace("detail")
            sleep.assert_called_once_with(service.INTERVAL)
