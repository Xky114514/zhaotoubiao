import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch, Mock

from fastapi import FastAPI
from fastapi.testclient import TestClient

from web.gd import catalog, service, warm
from web.gd.portal import parse_list
from web.gd.query import Filters, LIMIT
from web.test.test_gd import listing


class CachedSearch(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.store = catalog.Disk(Path(tmp.name))
        self.query = Filters()
        self.result = parse_list(listing(100), self.query)
        self.ref = self.result["items"][0]["ref"]
        self.file = dict(rowGuid="a"*64, fileName="招标.pdf", url="https://www.ggzy.gov.cn/information/a.pdf")
        self.data = dict(asOf=int(time.time()), rows=self.result["items"], total=100,
                         blobs={self.file["rowGuid"]:4}, details={}, retry={})
        self.data["details"][self.ref["noticeId"]] = dict(ref=self.ref, files=[self.file],
            content="公告正文", checked=int(time.time()), budgetAmount="1300")
        self.store.put(catalog.file_key(self.file["rowGuid"]), b"test")
        catalog.publish(self.store, self.data)
        self.cache = catalog.Catalog(self.store)
        app = FastAPI()
        app.include_router(service.router_for("web", self.cache))
        self.client = TestClient(app, headers={"X-Bid":"web"})

    @patch.object(warm, "portal")
    def test_metadata_refresh_never_downloads_or_evicts_existing_originals(self, session):
        api = session.return_value.__enter__.return_value
        entry = self.result["items"][1]
        api.search.return_value = dict(items=[entry], total=1)
        new = dict(self.file, rowGuid="b"*64)
        api.detail.return_value = dict(content="正文", files=[new])
        for _ in range(2):
            report = warm.warm(self.store, download_files=False)
            self.assertEqual(report["files"], 1)
        api.detail.assert_called_once()
        api.download.assert_not_called()
        data = catalog.read_index(self.store)
        self.assertEqual(data["details"][entry["ref"]["noticeId"]]["files"], [new])
        self.assertEqual(data["blobs"], self.data["blobs"])
        self.assertEqual(self.store.get(catalog.file_key(self.file["rowGuid"])), b"test")

    def test_legacy_empty_and_incomplete_lists_do_not_hide_new_attachments(self):
        detail = self.data["details"][self.ref["noticeId"]]
        detail.update(files=[])
        self.assertNotIn("loaded", catalog.select(self.data, self.query)["items"][0])
        self.assertIsNone(catalog.get_detail(self.data, self.ref))
        detail.update(attachmentVersion=catalog.ATTACHMENT_VERSION, files=[self.file], attachmentError="超时")
        self.assertIsNone(catalog.get_detail(self.data, self.ref))
        self.assertTrue(catalog.get_detail(self.data, self.ref, for_download=True)["files"][0]["cached"])
        detail.pop("attachmentError")
        self.assertEqual(catalog.get_detail(self.data, self.ref)["files"][0]["fileName"], "招标.pdf")

    def test_default_only_never_filter_the_first_twenty(self):
        result = self.cache.lookup(self.query)
        self.assertEqual(result["total"], 100)
        self.assertEqual(len(result["items"]), LIMIT)
        self.assertFalse(result["more"])
        for q in [Filters(city="440300"), Filters(infoType="交易公告"), Filters(period="近三天"),
                  Filters(province=""), Filters(platform="124403004557484022")]:
            self.assertIsNone(self.cache.lookup(q))

    @patch.object(service, "portal")
    def test_no_portal_for_cached_search_detail_and_download(self, portal):
        page = self.client.post("/api/gd", json=self.query.model_dump()).json()
        self.assertEqual(page["items"][0]["loaded"]["content"], "公告正文")
        detail = self.client.post("/api/gd", json=self.ref).json()
        self.assertTrue(detail["files"][0]["cached"])
        file = dict(ref=self.ref, rowGuid=self.file["rowGuid"], fileName=self.file["fileName"])
        result = self.client.post("/api/gd", json=file)
        self.assertEqual(result.content, b"test")
        self.assertEqual(result.headers["x-bid-cache"], "hit")
        portal.assert_not_called()
        self.assertIsNone(self.cache.lookup(service.Attachment(**dict(file,fileName="伪造.pdf"))))
        self.assertIsNone(self.cache.lookup(service.Attachment(**dict(file,ref=dict(self.ref,stage="0202")))))
        self.store.delete([catalog.file_key(file["rowGuid"])])
        self.assertIsNone(self.cache.lookup(service.Attachment(**file)))

    @patch.object(service, "portal")
    def test_expiry_and_live_refresh(self, portal):
        api = portal.return_value.__enter__.return_value
        api.search.return_value = self.result
        for header in ("X-Bid-Live","X-Bid-Refresh"):
            self.client.post("/api/gd", json=self.query.model_dump(), headers={header:"1"})
        self.assertEqual(api.search.call_count, 2)
        self.data["asOf"] -= 601
        catalog.publish(self.store, self.data)
        self.assertIsNone(self.cache.lookup(self.query))

    def test_refresh_replaces_full_list_and_drops_evicted_details_and_files(self):
        api = Mock()
        before = self.data["asOf"]
        self.assertFalse(warm.refresh_rows(api, self.data, 0))
        self.assertEqual(self.data["asOf"], before)
        raw = listing(25)
        entries = parse_list(raw, Filters())["items"]
        more = parse_list(dict(raw,records=raw["records"][20:]), Filters())["items"]
        api.search.return_value = dict(items=entries[2:]+more, total=25)
        self.assertTrue(warm.refresh_rows(api, self.data, time.monotonic()+5))
        api.search.assert_called_once()
        self.assertEqual(len(self.data["rows"]), LIMIT)
        self.assertEqual(self.data["rows"][-1], more[1])
        self.assertEqual(self.data["details"], {})
        self.assertEqual(warm.clean(self.data), [catalog.file_key(self.file["rowGuid"])])

    @patch.object(warm,"portal")
    def test_failed_refresh_does_not_publish_or_fetch_page_two(self, session):
        api = session.return_value.__enter__.return_value
        api.search.side_effect = RuntimeError("验证码")
        with self.assertRaises(RuntimeError):
            warm.warm(self.store)
        api.search.assert_called_once()
        self.assertEqual(catalog.read_index(self.store), self.data)

    @patch.object(warm,"portal")
    def test_old_failed_direct_link_can_be_retried_with_verified_origin(self, session):
        file = dict(self.file, url="https://gdgpo.czt.gd.gov.cn/gpx-bid-file/a.pdf")
        key = file["rowGuid"]
        self.data["details"][self.ref["noticeId"]]["files"] = [file]
        self.data["blobs"].clear()
        self.data["retry"][key] = time.time()+86400
        self.data["rows"] = self.data["rows"][:1]
        catalog.publish(self.store, self.data)
        api = session.return_value.__enter__.return_value
        origin = dict(mapping="123-3822", project="GD-123", title="食材配送公告")
        api.detail.return_value = dict(content="正文", files=[file], origin=origin)
        def save(file, folder, **kwargs):
            path = folder/"a.pdf"
            path.write_bytes(b"%PDF-restored")
            return path
        api.download.side_effect = save
        warm.warm(self.store, refresh=False)
        self.assertEqual(api.download.call_args.kwargs["origin"], origin)
        updated = catalog.read_index(self.store)
        self.assertIn(key, updated["blobs"])
        self.assertNotIn(key, updated["retry"])
        self.assertEqual(self.store.get(catalog.file_key(key)), b"%PDF-restored")

    @patch.object(warm,"portal")
    def test_backfill_stores_only_advertised_files_and_does_not_repeat(self, session):
        api = session.return_value.__enter__.return_value
        api.search.return_value = parse_list(listing(2), Filters())
        new = dict(self.file,rowGuid="b"*64)
        api.detail.return_value = dict(content="正文", files=[new])
        def save(file,folder,**kw):
            path = folder/"招标.pdf"
            path.write_bytes(b"%PDF-example")
            return path
        api.download.side_effect = save
        for _ in range(2):
            report = warm.warm(self.store)
            self.assertEqual(report["files"],2)
        api.detail.assert_called_once()
        api.download.assert_called_once()
        self.assertEqual(self.store.get(catalog.file_key(new["rowGuid"])), b"%PDF-example")
