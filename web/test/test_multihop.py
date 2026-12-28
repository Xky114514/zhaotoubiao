"""原文跳转及跨站附件回归。所有页面及文件均由本地模拟。"""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock

from curl_cffi.requests.exceptions import Timeout

from web.gd import origin, portal, service
from web.test.test_origin import reply


def html(markup):
    response = reply()
    response.text = markup
    return response


def redirect(location, status=302):
    return reply(status=status, headers={"location": location})


class MultiHop(unittest.TestCase):
    def setUp(self):
        self.http = Mock()
        self.api = portal.Portal(self.http, 0)
        self.ref = portal.Notice(noticeId="notice1", stage="0101", regionCode="440000", publishDate="20261112")
        self.title = "第一标段食材配送招标公告"
        self.mapping = origin.MAPPING + "100-3C14"
        self.location = (origin.BASE + "#/44/new/jygg/v3/A?noticeId=lot-1&projectCode=E123"
                         "&bizCode=3C14&siteCode=440600")
        self.timeline = html(f'<h4 class="h4_o">{self.title}</h4><p class="p_o">招标项目编号：E123</p>')
        self.file = dict(fileName="招标文件.pdf", rowGuid="F-001", flowId="1001")
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.folder = Path(self.directory.name)
        service.detail_cache.clear()
        self.addCleanup(service.detail_cache.clear)

    def national(self, link=None, body="第一标段"):
        return html(f'<h4 class="h4_o">{self.title}</h4>'
                    f'<span class="detail_url"><a href="{link or self.mapping}">原文链接地址</a></span>'
                    f'<div id="mycontent">{body}</div>')

    def province(self, files, **extra):
        data = dict(title=self.title, tradingNoticeColumnModelList=[dict(noticeFileBOList=files)])
        data.update(extra)
        return reply(data)

    def test_empty_national_list_timeline_redirects_dynamic_files_and_download(self):
        self.http.request.side_effect = [
            self.national(), redirect("101-3C14", 301), redirect(self.location, 307), self.timeline,
            reply("node-A"), self.province([self.file, self.file, dict(self.file, fileName="软件.exe")]),
            reply(dict(allow=True, needCaptcha=False)), reply()]
        result = self.api.detail(self.ref)
        self.assertNotIn("attachmentError", result)
        self.assertEqual([f["fileName"] for f in result["files"]], ["招标文件.pdf"])
        file = result["files"][0]
        self.assertNotIn("url", file)
        self.assertEqual(len(file["rowGuid"]), 64)
        path = self.api.download(file, self.folder, origin=result["origin"])
        self.assertEqual(path.read_bytes(), b"%PDF-sample")
        calls = self.http.request.call_args_list
        self.assertEqual(calls[3].args[1], self.ref.url())
        self.assertEqual(calls[2].args[1], origin.MAPPING+"101-3C14")
        self.assertEqual(calls[5].kwargs["params"]["tradingType"], "A")
        self.assertEqual(calls[5].kwargs["params"]["noticeId"], "lot-1")
        self.assertEqual(calls[-2].args[1], origin.DOWNLOAD+"precheck/F-001")
        self.assertEqual(calls[-1].args[1], origin.DOWNLOAD+"v3/F-001?1001")
        self.assertTrue(all(not call.kwargs["allow_redirects"] for call in calls))

    def test_partial_list_direct_route_and_two_same_named_files(self):
        url = portal.FILE_HOST+"folder/direct.pdf"
        body = f'<p>项目编号：E123</p><a href="{url}">委托协议.pdf</a>'
        extra = dict(self.file, rowGuid="F-002", flowId="1002")
        self.http.request.side_effect = [
            self.national(self.location, body), reply("node"),
            self.province([dict(self.file, fileName="委托协议.pdf", rowGuid="F-000"), self.file, extra]),
            reply(dict(allow=True, needCaptcha=False)), reply()]
        result = self.api.detail(self.ref)
        files = result["files"]
        self.assertEqual(len(files), 3)
        self.assertEqual(files[0]["url"], url)
        self.assertIn("sourceFile", files[0])
        self.assertNotEqual(files[1]["rowGuid"], files[2]["rowGuid"])
        self.api.download(files[2], self.folder, origin=result["origin"])
        self.assertEqual(self.http.request.call_args.args[1], origin.DOWNLOAD+"v3/F-002?1002")

    def test_wrong_section_and_mismatched_notice_id_are_rejected(self):
        for wrong in (dict(title="第二标段食材配送招标公告"), dict(noticeId="lot-2"), dict(projectCode="E456")):
            self.http.request.side_effect = [self.national(), redirect(self.location), self.timeline,
                                             reply("node"), self.province([self.file], **wrong)]
            result = self.api.detail(self.ref)
            self.assertEqual(result["files"], [])
            self.assertIn("未能核实", result["attachmentError"])

    def test_redirect_cycle_foreign_host_bad_business_code_and_hop_limit(self):
        for chain in ([self.mapping], ["https://127.0.0.1/x"],
                      [self.location.replace("3C14", "3822")],
                      [origin.MAPPING+str(i)+"-3C14" for i in range(origin.MAX_HOPS)]):
            self.http.request.reset_mock()
            self.http.request.side_effect = [self.national(body='项目编号：E123'), *map(redirect, chain)]
            result = self.api.detail(self.ref)
            self.assertEqual(result["files"], [])
            self.assertTrue(result.get("attachmentError"))
            self.assertEqual(self.http.request.call_count, 1+len(chain))

    def test_static_html_iframe_meta_refresh_relative_file_and_download_redirect(self):
        page = "https://ggzyjy.sc.gov.cn/jyxx/002002/index.html"
        self.http.request.side_effect = [
            self.national(page), html('<meta http-equiv="Refresh" content="0;url=notice.html">'),
            html('<a href="next.html">相关附件</a><a href="other.html">关联公告</a>'),
            html('<iframe src="list.html"></iframe>'),
            html(f'<h1>{self.title}</h1><a href="files/123.pdf">采购需求.pdf</a>'
                 '<a href="files/manual.pdf">操作手册.pdf</a><a href="http://127.0.0.1/a.pdf">错误.pdf</a>'),
            redirect("final.pdf", 308), reply()]
        result = self.api.detail(self.ref)
        self.assertEqual(len(result["files"]), 1)
        file = result["files"][0]
        self.assertEqual(file["url"], page.replace("index.html", "files/123.pdf"))
        self.api.download(file, self.folder)
        self.assertEqual(self.http.request.call_args.args[1], page.replace("index.html", "files/final.pdf"))

    def test_redirect_does_not_accept_untrusted_download_target(self):
        self.http.request.side_effect = [redirect("https://invalid.example/file.pdf")]
        with self.assertRaisesRegex(RuntimeError, "跳转异常"):
            self.api.direct_file(portal.FILE_HOST+"a.pdf", 10)
        self.http.request.assert_called_once()

    def test_partial_failure_keeps_national_files_and_can_retry_without_waiting(self):
        body = f'<p>项目编号：E123</p><a href="{portal.FILE_HOST}gd/a.pdf">协议.pdf</a>'
        self.http.request.side_effect = [
            self.national(body=body), reply(status=503), self.national(body=body), redirect(self.location),
            reply("node"), self.province([self.file])]
        first = service.describe(self.api, self.ref)
        self.assertEqual(len(first["files"]), 1)
        self.assertIn("503", first["attachmentError"])
        second = service.describe(self.api, self.ref)
        self.assertEqual(len(second["files"]), 2)
        self.assertNotIn("attachmentError", second)

    def test_signed_public_file_endpoint_requires_a_supported_name(self):
        url = "https://zfcg.czt.fujian.gov.cn/gpx-public-file?accessCode=example"
        markup = f'<div id="mycontent"><a href="{url}">采购文件.zip</a><a href="{url}2">其他.exe</a></div>'
        files = portal.parse_detail(markup, portal.BASE)["files"]
        self.assertEqual([f["fileName"] for f in files], ["采购文件.zip"])

    def test_one_retry_for_entire_route_and_no_retry_on_permission_denial(self):
        body = "项目编号：E123"
        self.http.request.side_effect = [self.national(body=body), Timeout("network"), redirect(self.location),
                                         Timeout("network")]
        self.assertIn("attachmentError", self.api.detail(self.ref))
        self.assertEqual(self.http.request.call_count, 4)
        self.http.request.side_effect = [self.national(body=body), reply(status=403)]
        self.assertIn("403", self.api.detail(self.ref)["attachmentError"])
        self.assertEqual(self.http.request.call_count, 6)

    def test_embedded_source_without_header_link_and_wrong_project_on_static_page(self):
        self.http.request.side_effect = [
            html(f'<h4 class="h4_o">{self.title}</h4><div id="mycontent">项目编号：E123'
                 '<iframe src="https://ggzyjy.sc.gov.cn/jyxx/002002/index.html"></iframe></div>'),
            html(f'<h1>{self.title}</h1>项目编号：E999<a href="files/123.pdf">采购需求.pdf</a>')]
        detail = self.api.detail(self.ref)
        self.assertIn("未能核实", detail["attachmentError"])
        self.assertEqual(detail["files"], [])

    def test_dynamic_notice_can_link_to_another_attachment_page(self):
        extra = '<a href="https://ggzyjy.sc.gov.cn/jyxx/002002/index.html">附件列表</a>'
        self.http.request.side_effect = [
            self.national(body="项目编号：E123"), redirect(self.location), reply("node"),
            self.province([], tradingNoticeColumnModelList=[dict(richtext=extra)]),
            html(f'<h1>{self.title}</h1><a href="files/abc.pdf">采购需求.pdf</a>')]
        result = self.api.detail(self.ref)
        self.assertEqual([f["fileName"] for f in result["files"]], ["采购需求.pdf"])

    def test_maintenance_html_with_pdf_content_type_is_never_saved(self):
        content = reply(headers={"content-type": "application/pdf"})
        content.iter_content.return_value = ["<!DOCTYPE html><p>系统正在维护中</p>".encode()]
        self.http.request.side_effect = [content]
        file = dict(rowGuid="a"*64, fileName="报价明细.pdf", url=portal.FILE_HOST+"gd/a.pdf")
        with self.assertRaisesRegex(RuntimeError, "维护"):
            self.api.download(file, self.folder)
        self.assertEqual(list(self.folder.iterdir()), [])
