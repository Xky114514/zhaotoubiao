"""从全国公共资源交易平台查询食材配送，最多保存前 20 条。"""
import argparse
import json
import math
import re
import sys
from datetime import datetime
from pathlib import Path

from web.gd.portal import Notice, safe, portal
from web.gd.query import Filters, KEYWORD, LIMIT, PERIODS, STAGES, PROVINCES, cities, platforms

ROOT = Path(__file__).resolve().parent / "data" / "广东招标文件"
SETTINGS = ROOT / "下载设置.json"


def saved_options():
    values = json.loads(SETTINGS.read_text("utf8")) if SETTINGS.exists() else {}
    # Keep local download preferences, never replay an old subject or page count.
    values.pop("max-pages", None)
    values["keyword"] = KEYWORD
    if "province" not in values:
        values["province"] = "广东"
        city = values.get("city", "不限")
        values["city"] = {"广东省": "不限", "省级": "省本级"}.get(city, city)
        values["period"] = {"自定义": "时间区间", "最近1个月": "近一月"}.get(values.get("period"), "近三月")
    if "limit" in values:
        values["limit"] = str(min(LIMIT, int(values["limit"])))
    return values


def options_to_args(values):
    keys = ["province", "city", "platform", "info-type", "limit", "interval", "output"]
    keys += ["start", "end"] if values.get("period") == "时间区间" else ["period"]
    args = [f"--{key}={values[key]}" for key in keys if key in values]
    return args + (["--all-files"] if values.get("all-files") else [])


def code_for(value, mapping):
    if not value or value == "不限":
        return ""
    if value in mapping:
        return value
    matches = [k for k, v in mapping.items() if v == value]
    if len(matches) != 1:
        raise ValueError("请检查交易来源，重名平台请使用平台编号")
    return matches[0]


def make_filters(province, city, platform, info_type, period, start, end):
    province = code_for(province, PROVINCES)
    city = code_for(city, cities(province))
    platform = code_for(platform, platforms(province, city))
    if start or end:
        if period and period != "时间区间":
            raise ValueError("自定义时间请仅传 --start 和 --end")
        period = "时间区间"
    return Filters(province=province, city=city, platform=platform, infoType=info_type,
                   period=period or "近三月", start=start or "", end=end or "")


def run(args, api, filters):
    result = api.search(filters)
    rows = result["items"][:min(args.limit, LIMIT)]
    print(f"原站共 {result['total']} 条，本次保留 {len(rows)} 条", flush=True)
    saved = []
    for item in rows:
        ref = Notice.model_validate(item["ref"])
        folder = args.output / (safe(item["title"])[:42] + "_" + ref.noticeId[:36])
        folder.mkdir(parents=True, exist_ok=True)
        meta = folder / "公告.json"
        record = dict(url=item["url"], item=item)
        if not meta.exists():
            meta.write_text(json.dumps(record, ensure_ascii=False, indent=2), encoding="utf8")
        saved.append((ref, meta, record))
    downloaded = failed = 0
    for ref, meta, record in saved:
        print(record["item"]["title"], record["url"], flush=True)
        try:
            detail = api.detail(ref)
            record["detail"] = detail
            meta.write_text(json.dumps(record, ensure_ascii=False, indent=2), encoding="utf8")
            issue = detail.get("attachmentError")
            if issue:
                print("原发布平台附件未全部核实", issue, detail.get("sourceUrl", ""), flush=True)
                if "429" in issue or "403" in issue:
                    failed += 1
                    break
            for file in detail["files"]:
                if args.all_files or re.search(r"(招标|采购|磋商|谈判|询价|竞价|邀标)文件", file["fileName"]):
                    try:
                        api.download(file, meta.parent, origin=detail.get("origin"))
                        downloaded += 1
                    except Exception as exc:
                        if any(reason in str(exc) for reason in ("429", "403", "验证")):
                            raise
                        issue = type(exc).__name__
                        print("附件下载失败", file["fileName"], issue, flush=True)
            if issue:
                failed += 1
        except Exception as exc:
            failed += 1
            print("请在公告原站核对详情或附件", type(exc).__name__, flush=True)
            if any(reason in str(exc) for reason in ("429", "403", "验证")):
                break
    print(f"保留 {len(rows)} 条公告，本地可用附件 {downloaded} 份，读取异常 {failed} 条")
    return 2 if failed else 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--province", default="广东")
    parser.add_argument("--city", default="不限")
    parser.add_argument("--platform", default="不限")
    parser.add_argument("--info-type", choices=STAGES, default="不限")
    parser.add_argument("--keyword", default=KEYWORD, choices=[KEYWORD])
    parser.add_argument("--period", choices=PERIODS)
    parser.add_argument("--start", help="YYYY-MM-DD")
    parser.add_argument("--end", help="YYYY-MM-DD")
    parser.add_argument("--limit", type=int, default=LIMIT)
    parser.add_argument("--interval", type=float, default=5, help="请求间隔秒数")
    parser.add_argument("--output", type=Path, default=ROOT)
    parser.add_argument("--all-files", action="store_true", help="包含协议等其他附件")
    argv = sys.argv[1:]
    if argv == ["--saved"]:
        argv = options_to_args(saved_options())
        print("使用设置", argv)
    args = parser.parse_args(argv)
    if not 1 <= args.limit <= LIMIT or not math.isfinite(args.interval) or args.interval < 1:
        parser.error("条数须为 1 至 20，请求间隔至少为 1 秒")
    try:
        filters = make_filters(args.province, args.city, args.platform, args.info_type,
                               args.period, args.start, args.end)
    except ValueError as exc:
        parser.error(str(exc))
    with portal(args.interval) as api:
        return run(args, api, filters)


if __name__ == "__main__":
    ROOT.mkdir(parents=True, exist_ok=True)
    if sys.stdout is None:
        sys.stdout = sys.stderr = (ROOT / "运行日志.txt").open("a", encoding="utf8", buffering=1)
        print("\n", datetime.now(), "开始任务", sys.argv[1:])
    if sys.platform == "win32":
        import msvcrt
        lock = (ROOT / ".task.lock").open("a+b")
        try:
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError:
            sys.exit("已有任务正在运行，本次退出")
    try:
        sys.exit(main())
    except Exception as exc:
        print("执行失败", exc, file=sys.stderr)
        sys.exit(1)
