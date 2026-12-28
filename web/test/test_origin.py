import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from curl_cffi.requests.exceptions import SSLError

from web.gd import origin, portal


def reply(data=None, status=200, headers=None):
    response = Mock(status_code=status, headers=headers or {})
    response.json.return_value = {"errcode": 0, "data": data}
    response.iter_content.return_value = [b"%PDF-sample"]
    return response


class AttachmentSource(unittest.TestCase):
    def setUp(self):
        timer = patch.object(portal, "file_host_retry_at", 0)
        timer.start()
        self.addCleanup(timer.stop)
        self.http = Mock()
        self.api = portal.Portal(self.http, 0)
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.html = f"""
          <h4 class="h4_o">食材配送公告</h4>
          <span class="detail_url"><a href="{origin.MAPPING}12345-3822">原文链接地址</a></span>
          <div id="mycontent"><p>项目编号：GD-123</p>
            <a href="{portal.FILE_HOST}gd/contract.pdf">委托代理协议.pdf</a></div>"""
        detail = portal.parse_detail(self.html, portal.BASE)
        self.source = detail["origin"]
        self.file = detail["files"][0]
        self.location = (origin.BASE + "#/44/new/jygg/v3/D?noticeId=001&projectCode=GD-123"
                         "&bizCode=3822&siteCode=440200")
        self.listed = dict(fileName=self.file["fileName"], rowGuid="ABC", flowId="111")

    def simulate(self, *, address=None, title="食材配送公告", files=None, captcha=False):
        data = dict(title=title, tradingNoticeColumnModelList=[
            dict(noticeFileBOList=files if files is not None else [self.listed])])
        self.http.request.side_effect = [
            SSLError("connection closed"), reply(status=302, headers={"location":address or self.location}),
            reply("node-1"), reply(data), reply({"allow":True,"needCaptcha":captcha}), reply()]

    def fetch(self):
        return self.api.download(self.file, self.folder, origin=self.source)

    def test_tls_error_follows_verified_source_and_checks_permission(self):
        self.simulate()
        self.assertEqual(self.fetch().read_bytes(), b"%PDF-sample")
        calls = self.http.request.call_args_list
        self.assertEqual(calls[0].args[1], self.file["url"])
        self.assertEqual(calls[1].args[1], origin.MAPPING + "12345-3822")
        self.assertEqual(calls[3].kwargs["params"]["projectCode"], "GD-123")
        self.assertEqual(calls[4].args[1], origin.DOWNLOAD + "precheck/ABC")
        self.assertEqual(calls[5].args[1], origin.DOWNLOAD + "v3/ABC?111")
        self.assertTrue(all(c.kwargs["allow_redirects"] is False for c in calls))
        # Short cooldown for the unreachable file host. Even with a cached listing
        # each selected attachment must pass a fresh permission check.
        self.http.request.side_effect = [reply({"allow":False,"needCaptcha":False})]
        with self.assertRaisesRegex(RuntimeError, "不允许"):
            self.api.open_file(self.file, self.source, 30)
        self.assertEqual(self.http.request.call_args.args[1], origin.DOWNLOAD + "precheck/ABC")

    def test_different_project_or_untrusted_redirect_is_rejected(self):
        for location in [self.location.replace("GD-123", "GD-456"),
                         self.location.replace("ygp.gdzwfw.gov.cn", "invalid.example.org")]:
            self.http.request.reset_mock()
            portal.file_host_retry_at = 0
            self.simulate(address=location)
            with self.assertRaisesRegex(RuntimeError, "未能核实"):
                self.fetch()
            self.assertEqual(self.http.request.call_count, 2)

    def test_same_filename_is_insufficient(self):
        for args in [dict(title="另一个公告"),dict(files=[]),dict(files=[self.listed,self.listed])]:
            portal.file_host_retry_at = 0
            self.api = portal.Portal(self.http, 0)
            self.simulate(**args)
            with self.assertRaisesRegex(RuntimeError, "未能核实"):
                self.fetch()
            self.assertTrue(self.http.request.call_args.args[1].endswith("/detail"))

    def test_protected_files_do_not_retry(self):
        self.simulate(captcha=True)
        with self.assertRaisesRegex(RuntimeError, "要求验证"):
            self.fetch()
        self.assertEqual(self.http.request.call_count, 5)
        self.assertEqual(list(self.folder.iterdir()), [])

    def test_direct_success_and_http_denial_do_not_use_alternate_source(self):
        self.http.request.side_effect = [reply(status=403), reply()]
        with self.assertRaisesRegex(RuntimeError, "403"):
            self.fetch()
        self.assertEqual(self.fetch().read_bytes(), b"%PDF-sample")
        self.assertEqual(self.http.request.call_count, 2)

    def test_oversized_file_rejected_before_reading_body(self):
        response = reply(headers={"content-length": "5000"})
        self.http.request.return_value = response
        with self.assertRaisesRegex(RuntimeError, "超过大小限制"):
            self.api.download(self.file, self.folder, max_bytes=100, origin=self.source)
        response.iter_content.assert_not_called()
        self.assertEqual(list(self.folder.iterdir()), [])

    def test_foreign_mapping_is_ignored(self):
        html = self.html.replace(origin.BASE, "https://invalid.example.org/")
        self.assertIsNone(portal.parse_detail(html, portal.BASE)["origin"])
