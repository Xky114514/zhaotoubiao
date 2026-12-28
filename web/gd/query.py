"""全国公共资源交易平台「交易公开」的省平台查询条件。"""
import json
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field, model_validator

CN = timezone(timedelta(hours=8))
KEYWORD = "食材配送"
LIMIT = 20
PERIODS = {"当天": "01", "近三天": "02", "近十天": "03", "近一月": "04", "近三月": "05", "时间区间": "06"}
STAGES = {"不限": "", "交易公告": "0001", "成交公示": "0002"}
# From dealList.html (provinceJson), /data/area.js and /data/platform.js.
REGIONS = json.loads(Path(__file__).with_name("regions.json").read_text("utf8"))
PROVINCES = REGIONS["provinces"]


def cities(province):
    return REGIONS["cities"].get(province, {})


def platforms(province, city):
    codes = [city] if city else (cities(province) or [province])
    return {key: name for code in codes for key, name in REGIONS["platforms"].get(code, {}).items()}


def date_range(start, end):
    today = datetime.now(CN).date()
    try:
        first = today.replace(year=today.year - 1)
    except ValueError:
        first = today.replace(year=today.year - 1, day=28)
    a, b = date.fromisoformat(start), date.fromisoformat(end)
    if not first <= a <= b <= today:
        raise ValueError("请选择近一年内的有效日期范围")
    return a.isoformat(), b.isoformat()


class Filters(BaseModel, extra="forbid"):
    keyword: str = Field(default=KEYWORD, min_length=1, max_length=80)
    province: str = Field(default="440000", max_length=6)
    city: str = Field(default="", max_length=6)
    platform: str = Field(default="", max_length=32)
    period: str = Field(default="近三月", max_length=8)
    infoType: str = Field(default="不限", max_length=8)
    start: str = Field(default="", max_length=10)
    end: str = Field(default="", max_length=10)
    page: int = Field(default=1, ge=1, le=50)

    @model_validator(mode="after")
    def validate_conditions(self):
        self.keyword = self.keyword.strip() or KEYWORD
        if self.province and self.province not in PROVINCES:
            raise ValueError("请选择省份")
        if self.city and self.city not in cities(self.province):
            raise ValueError("城市与省份不匹配")
        if self.platform and self.platform not in platforms(self.province, self.city):
            raise ValueError("来源平台与地区不匹配")
        if self.period not in PERIODS or self.infoType not in STAGES:
            raise ValueError("请选择发布时间和信息类型")
        if self.period == "时间区间":
            self.start, self.end = date_range(self.start, self.end)
        else:
            self.start = self.end = ""
        return self

    def form(self):
        # 业务类型不限。原站对“不限”省市、平台、信息类型不传相应字段。
        params = dict(SOURCE_TYPE="1", DEAL_TIME=PERIODS[self.period], FINDTXT=self.keyword, PAGENUMBER=self.page)
        optional = dict(DEAL_PROVINCE=self.province, DEAL_CITY=self.city, DEAL_PLATFORM=self.platform,
                        DEAL_STAGE=STAGES[self.infoType], TIMEBEGIN=self.start, TIMEEND=self.end)
        params.update({k: v for k, v in optional.items() if v})
        return params
