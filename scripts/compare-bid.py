"""Local, read-only acceptance comparison. Never imported by the generation service."""
from pathlib import Path
import json
import re
import hashlib
import sys
from docx import Document


def digest(file):
    return hashlib.sha256(file.read_bytes()).hexdigest()


def normalized(text):
    return re.sub(r"[\s、（）()，.。]+", "", text)


def inspect(path):
    doc = Document(path)
    headings = [p.text for p in doc.paragraphs if p.style.name.startswith("Heading")]
    tables = [[[c.text.strip() for c in r.cells] for r in t.rows] for t in doc.tables]
    body = "\n".join([p.text for p in doc.paragraphs] + [" ".join(row) for table in tables for row in table])
    return headings, tables, body


def compare(folder, reference):
    frozen = json.loads((folder/"冻结记录.json").read_text(encoding="utf8"))
    candidate = folder/"投标文件初稿.docx"
    if digest(candidate) != frozen["sha256"]:
        raise ValueError("文件校验失败，请使用已冻结的版本")
    headings, tables, body = inspect(candidate)
    _, baseline, sample = inspect(reference)
    numbered = [normalized(re.sub(r"^\d+\s+", "", t)) for t in headings if re.match(r"^\d+\s+", t)]
    titles = list(map(normalized, frozen["titles"]))
    order = [t for t in numbered if t in titles]
    clauses = next((t[1:] for t in tables if "偏离情况" in t[0] and len(t) > 2), [])
    valid = sum(len(row) == 5 and all(row) and row[0] == str(i) for i, row in enumerate(clauses, 1))
    units = frozen["matrix"]
    present = sum(u["passed"] and any(normalized(u["criterion"]) in normalized(t) for t in headings) for u in units)
    fields = frozen["fields"]
    missing = [f["name"] for f in fields if not f["lines"]]
    words = ["采购投标及履约承诺函","项目编号","食品经营许可证","食品生产许可证","统一社会信用代码","投标折扣率","社会保险","偏离情况","送达","分车","追溯","台风","退货","检测报告","投诉","盖章"]
    rows = [
        "# 食材配送投标初稿验收记录", "",
        "本地对照测评在生成版本冻结后执行。示范稿只供比较，验收依据以采购原文为准。", "",
        f"候选文件 SHA-256　`{frozen['sha256']}`",
        f"\n示范文件 SHA-256　`{digest(reference)}`", "",
        "## 目录、条款与方案", "",
        f"- 已定位 {len(order)}/{len(titles)} 个指定目录项，顺序{'一致' if order==titles else '存在差异'}。",
        f"- 实质性条款明细表有 {valid}/{len(frozen['clauses'])} 行含响应、偏离和证明位置栏。待核实的偏离结论、证明材料和页码均需人工补齐。",
        f"- 独立写作子项 {present}/{len(units)} 项通过规则检查且在 Word 中找到对应标题。检查不代表实际得分。",
        f"- 字段索引覆盖 {len(fields)-len(missing)}/{len(fields)} 个候选字段。未命中的字段为{'、'.join(missing) or '无'}。关键词命中不代表该条件生效。",
        "", "## 与示范稿对照", "",
        "|检查项|初稿|示范稿|","|---|---:|---:|",
        f"|Word 原生表格|{len(tables)}|{len(baseline)}|",
        f"|正文及表格非空白字符|{len(''.join(body.split()))}|{len(''.join(sample.split()))}|",
        *[f"|{word}|{'有' if word in normalized(body) else '未匹配'}|{'有' if word in normalized(sample) else '未匹配'}|" for word in words],
        "", "表格数量与关键词只用于发现差异。需逐表确认字段、签章和附件，结合实际资源复核排程。篇幅较长的方案应复核重复叙述，尤其是跨章反复出现的岗位与配送时限。",
        "", "## 修订轨迹", "",
        *[f"- 第 {v['version']} 版　"+("通过规则检查" if v["passed"] else "、".join(v["issues"])) for v in sorted(frozen["assessments"],key=lambda x:x["version"])],
        "", "## 子项及原文行号", "", "|子项|名称|正文字符|依据行号|","|---|---|---:|---|",
        *[f"|{u['unit']}|{u['criterion']}|{u['characters']}|{', '.join(map(str,u['lines']))}|" for u in units],
        "", "## 递交前人工核验", "",
        *["- "+i["suggestion"] for i in frozen["manual"]],
        "- 逐项确认折扣率、签署授权、人员名单、劳动关系、仓储车辆及业绩，删除不适用的备选声明。",
        "- 演练参数是方案假设。应以排班、路线和实际运输记录验证后再授权承诺。",
        "- 投标人信息表存在原文跨列错位，需对照原始表格。核对负责人抄写、签名、盖章和上传要求。"
    ]
    target = folder/"验收对照.md"
    target.write_text("\n".join(rows)+"\n", encoding="utf8")
    print(target)


if __name__ == "__main__":
    compare(Path(sys.argv[1]), Path(sys.argv[2]))
