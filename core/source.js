import { structured } from './indexing.js'
import { Lexer } from 'marked'
import { createHash, randomUUID } from 'node:crypto'
export const uid = () => randomUUID()
export const hash = (x) => createHash('sha256').update(JSON.stringify(x)).digest('hex')
export function check(ok, message) {
  if (!ok) throw new Error(message)
}
export const rules = {
  项目概况: /项目概况|项目名称|采购人名称|项目编号|预算金额|最高限价|投标截止|开标时间|合同履行期限|招标公告/,
  资格审查: /资格要求|资格条件|特定资格|许可证|资质要求|资格性?审查|联合体/,
  采购需求: /采购需求|技术要求|项目需求|服务范围|交货期|配送时间|服务要求|技术规格|技术需求/,
  商务条款: /商务条款|商务要求|付款方式|支付方式|结算方式|服务期限|履约保证金|验收标准|违约责任/,
  评分办法: /评分标准|评分细则|分值|得分|评分因素|评审标准|评分项|评标方法|评分办法|评审办法/,
  无效投标: /废标|投标无效|无效投标|否决投标|符合性审查|不得出现|不予受理|实质性条款/,
  材料与格式:
    /投标文件格式|文件夹\/文件名称|投标文件组成|证明材料|签字盖章|必须提供|须提供|投标函|材料与格式/,
}
export function classify(title, body) {
  const hits = (s) =>
    Object.entries(rules)
      .filter(([, re]) => re.test(s))
      .map(([key]) => key)
  const byTitle = hits(title),
    byText = hits(body)
  if (byTitle.length === 1) return { tag: byTitle[0], via: '标题' }
  const choices = byTitle.length ? byText.filter((t) => byTitle.includes(t)) : byText
  return choices.length === 1
    ? { tag: choices[0], via: '正文' }
    : { tag: '待分类', via: choices.length || byTitle.length ? '匹配冲突' : '未命中' }
}
export function split(md) {
  check(typeof md === 'string' && !!md.trim(), '请上传非空的 UTF-8 Markdown 文件')
  check(md.length <= 1_000_000, '文件超过一百万字符，请按采购包拆分')
  md = md.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const indexed = structured(md)
  if (indexed) return indexed
  const sections = [],
    path = []
  let current,
    line = 1
  function flush() {
    if (current && current.raw.trim()) {
      const { title, body } = current
      const parent = sections.findLast((x) => x.depth && x.depth < current.depth)
      sections.push({
        parent: parent?.id || null,
        endLine: current.line + current.raw.trimEnd().split('\n').length - 1,
        digest: hash(current.raw),
        ruleVersion: hash(Object.values(rules).map(String)).slice(0, 12),
        ...current,
        id: 'S' + String(sections.length + 1).padStart(3, '0'),
        ...classify(title, body),
        body: body.trim(),
      })
    }
  }
  // Only top-level Markdown heading tokens start a section. Nested headings do not copy parent text.
  for (const token of Lexer.lex(md)) {
    const raw = token.raw
    if (token.type === 'heading' || !current) {
      flush()
      const depth = token.depth || 0,
        title = depth ? token.text.replace(/[*_]/g, '').trim() || '无标题' : '前言'
      if (depth) {
        path.length = depth - 1
        path.push(title)
      }
      current = { title, path: path.filter(Boolean), depth, line, raw: '', body: '' }
    }
    current.raw += raw
    if (token.type !== 'heading') current.body += raw
    line += raw.split('\n').length - 1
  }
  flush()
  check(sections.length, '没有可分析的章节')
  return sections
}
export const enumerated = (s) =>
  s
    .split('\n')
    .filter((l) => /^\s*(?:[-*+]|\d+[.、)）]|[一二三四五六七八九十]+、)\s*/.test(l))
    .map((l) => l.replace(/^\s*(?:[-*+]|\d+[.、)）]|[一二三四五六七八九十]+、)\s*/, '').trim())
    .filter(Boolean)
export const requiredTitles = (sections) =>
  sections[0]?.ruleVersion === 'structured-v2'
    ? sections.flatMap((s) => s.items.map((i) => i.title))
    : [
        ...new Set(
          sections
            .filter((s) => /投标文件格式|投标文件组成|文件夹\/文件名称/.test(s.title))
            .flatMap((s) => enumerated(s.body)),
        ),
      ]
export function normalize(str) {
  return str.toLowerCase().replace(/[\s\p{P}]/gu, '')
}
export const contains = (s, term) => normalize(s).includes(normalize(term))
