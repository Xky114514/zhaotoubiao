import fields from './fields.json' with { type: 'json' }
import { classify, hash } from './source.js'

export const plain = (s) => s.replace(/<[^>]+>|\*\*|[\s#]/g, '').replace(/^[-+]/, '')
const unique = (xs) => [...new Set(xs)]
const cleanTitle = (t) => t.replace(/[（(](?:格式自定|须加盖[^）)]+)[）)]/g, '').trim()
function composition(lines) {
  let list = []
  for (const [i, line] of lines.entries()) {
    const text = plain(line)
    if (/投标文件(?:组成[：:]|主要包括以下)/.test(text)) {
      if (list.length) break
      list.active = true
      continue
    }
    if (!list.active || !text || /^-\d+-$/.test(line.trim())) continue
    const m = text.match(/^[（(](\d+)[）)](.+)$/)
    if (!m) {
      if (list.length) break
      continue
    }
    list.push({ number: +m[1], title: cleanTitle(m[2]), line: i + 1, condition: m[2] })
  }
  return list.slice()
}
const roleRules = [
  [/招标文件信息|自行采购招标文件|^目录$/, '项目资料', '项目概况'],
  [/符合性审查表/, '符合性审查', '无效投标'],
  [/合同条款|合同范本/, '参考合同', '商务条款'],
  [/投标文件组成|投标文件格式/, '投标格式', '材料与格式'],
  [/用户需求|采购需求/, '需求书', '采购需求'],
  [/招标公告/, '公告', '项目概况'],
  [/关键信息|评分|评标信息/, '评审规则', '评分办法'],
  [/资格/, '资格审查', '资格审查'],
  [/特别警示/, '警示', '无效投标'],
  [/第.{1,4}章/, '通用条款', '商务条款'],
]
export function structured(md) {
  if (!/投标文件组成/.test(md)) return
  const lines = md.split('\n'),
    items = composition(lines)
  if (
    !items.length ||
    !/\|.*评分内容/.test(md) ||
    !items.some((i) => /方案|制度|流程|计划|预案/.test(i.title))
  )
    return
  const sections = [],
    version = hash(md),
    formNames = new Set(items.map((i) => i.title))
  let role = '项目资料',
    tag = '项目概况',
    chapter = '',
    s
  for (const [i, line] of lines.entries()) {
    const clean = plain(line),
      form = cleanTitle(clean.replace(/^[一二三四五六七八九十百]+、/, ''))
    const heading =
      /^#{1,6}\s/.test(line) ||
      (form !== clean && formNames.has(form) && /^[一二三四五六七八九十百]+、/.test(clean))
    if (!s || heading) {
      const title = heading ? clean : '前言'
      const rule = roleRules.find(([re]) => re.test(title))
      if (
        rule &&
        (/^第.{1,4}章|特别警示|^(?:招标文件信息|自行采购招标文件|资格性审查表|符合性审查表|评标信息|目录)$/.test(
          title,
        ) ||
          role === '项目资料')
      ) {
        ;[, role, tag] = rule
        chapter = title
      }
      const root = chapter === title
      const parent = root ? null : sections.findLast((row) => row.depth === 1)?.id
      s = {
        title,
        line: i + 1,
        raw: '',
        depth: root ? 1 : 2,
        parent: parent || null,
        role,
        tag,
        via: '章节与来源',
        path: unique([chapter, title].filter(Boolean)),
        id: 'S' + String(sections.length + 1).padStart(3, '0'),
        version,
        ruleVersion: 'structured-v2',
      }
      if (role === '投标格式' && formNames.has(form)) s.form = form
      sections.push(s)
    }
    s.raw += line + (i < lines.length - 1 ? '\n' : '')
    s.endLine = i + 1
  }
  for (const section of sections) {
    section.digest = hash(section.raw)
    section.body = section.raw.slice(section.title === '前言' ? 0 : section.raw.indexOf('\n') + 1).trim()
    section.tags = unique([section.tag, classify(section.title, section.body).tag]).filter(
      (t) => t !== '待分类',
    )
    section.items = items.filter((x) => x.line >= section.line && x.line <= section.endLine)
  }
  // Let the general pipeline handle unfamiliar scoring and form layouts.
  if (
    !sections.some((s) => s.form) ||
    !scoreGroups({
      items,
      rows: lines
        .map((raw, i) => ({ line: i + 1, text: plain(raw) }))
        .filter((r) => r.text && !/^\|[-:|]+\|$/.test(r.text)),
    }).some((g) => g.units.length)
  )
    return
  return sections
}
const aliases = {
  directory: /投标文件组成|投标文件目录|对应节点/,
  template: /原表|依照提供的格式|投标文件组成要求及格式/,
  price_count: /唯一折扣率|两个或以上.*折扣率/,
  registration: /办理注册手续|招标文件的获取/,
  performance_security: /履约担保/,
}
export function indexOf(sections) {
  const rows = [],
    items = sections.flatMap((s) => s.items || [])
  let page = 0
  for (const s of sections)
    for (const [i, raw] of s.raw.split('\n').entries()) {
      const marker = raw.match(/<!--\s*第\s*(\d+)\s*页/)
      if (marker) page = +marker[1]
      const text = plain(raw)
      if (!text || /^\|[-:|]+\|$/.test(text) || /^-\s*\d+\s*-$/.test(raw.trim())) continue
      const line = s.line + i,
        keys = fields
          .filter((f) => aliases[f.id]?.test(text) || f.terms.some((t) => text.includes(t)))
          .map((f) => f.id)
      rows.push({
        line,
        page,
        source: s.id,
        role: s.role,
        raw,
        text,
        keys,
        tags: unique([
          ...s.tags,
          ...(text.includes('★') ? ['星号'] : []),
          ...(/除外|另有规定|例外/.test(text) ? ['例外'] : []),
          ...(/^\|/.test(text) ? ['表格'] : []),
        ]),
      })
    }
  const project = rows.find((r) => /^项目编号[：:]/.test(r.text))?.text.slice(5)
  const name = rows.find((r) => /^项目名称[：:]/.test(r.text))?.text.slice(5)
  const lot = unique(
    rows.map((r) => r.text.match(/^(?:包号|合同包|标包编号)[：:]([^|，。]+)/)?.[1]).filter(Boolean),
  )
  return {
    project,
    name,
    lot: lot.length === 1 ? lot[0] : null,
    version: sections[0].version,
    items,
    rows,
    fields: fields.map((f) => {
      const lines = rows.filter((r) => r.keys.includes(f.id)).map((r) => r.line)
      return { ...f, lines, status: lines.length ? '候选，待核实' : '未定位，待核实' }
    }),
  }
}
function scoreGroups({ rows, items }) {
  const groups = []
  let group
  for (const r of rows) {
    if (!r.text.startsWith('|')) {
      group = null
      continue
    }
    if (r.text.includes('评分内容') && /[（(]一[）)]评分内容/.test(r.text)) {
      group = { rows: [] }
      groups.push(group)
    }
    if (!group) continue
    if (
      /商务部分|诚信情况|资格性审查|序号\|实质性条款/.test(r.text) ||
      r.line - group.rows.at(-1)?.line > 6 ||
      group.rows.length >= 5
    ) {
      group = null
      continue
    }
    group.rows.push(r)
  }
  const results = []
  for (const g of groups) {
    const all = g.rows.map((r) => r.text).join('')
    const item = items.find((i) => all.includes(i.title + '|'))
    if (!item) continue
    const weight = Number(all.split(item.title + '|')[1].split('|')[0])
    const rubric = all.split('评分依据')[1] || ''
    const content = all
      .split('评分内容')[1]
      .split(/（二）|\(二\)/)[0]
      .replaceAll('|', '')
    const units = /方案|流程|制度|预案|计划/.test(item.title)
      ? [...content.matchAll(/(\d+)[.、．](?!\d)(.*?)(?=\d+[.、．](?!\d)|$)/g)]
          .map((m) => m[2].replace(/[；。:：;]+$/, ''))
          .filter(Boolean)
      : []
    results.push({
      item,
      weight,
      units,
      rows: g.rows,
      points: +rubric.match(/每.*?得(\d+)分/)?.[1] || null,
      cap: +rubric.match(/累计最高得(\d+)分/)?.[1] || null,
    })
  }
  return results
}
function substantial(rows) {
  const clauses = []
  let active = false
  for (const r of rows) {
    if (/^\|序号\|实质性条款具体内容\|$/.test(r.text)) {
      active = true
      continue
    }
    if (!active) continue
    const m = r.text.match(/^\|(\d+)\|(.+)\|$/)
    const prev = clauses.at(-1)
    if (m) {
      let text = m[2]
      if (prev && text.indexOf('★') > 0 && !/[。；]$/.test(prev.text)) {
        prev.text += text.slice(0, text.indexOf('★'))
        prev.rows.push(r)
        text = text.slice(text.indexOf('★'))
      }
      clauses.push({ number: +m[1], text, rows: [r] })
    } else if (prev && (/^\|\|/.test(r.text) || (!/[。；]$/.test(prev.text) && !/^注/.test(r.text)))) {
      prev.text += r.text.replaceAll('|', '')
      prev.rows.push(r)
    } else break
  }
  return clauses
}
const topics = [
  [/货源|采购渠道|来源/, /索证|溯源|产地|供货商|采购渠道|检疫/],
  [/供货保障|物流/, /缺货|配送时间|临时|加货|专人负责跟踪|提前下单/],
  [/自然灾害/, /台风|暴雨|恶劣天气/],
  [/退货|加急/, /退换|换货|退货|补货|更换问题/],
  [/食品安全应急|公共卫生/, /事故|应急|疫情|中毒|召回/],
  [/人员|职责|劳动|日常管理/, /在职|员工|项目团队|人员要求|健康证|考核/],
  [/监控|安全|检测/, /快检|抽检|检验|检测报告|检疫/],
  [/保存|运输|物流|包装|加工|规程/, /车厢|温度|分车|冷链|包装|加工|冷藏车/],
  [/投诉|反馈/, /投诉|处理意见|整改/],
  [/追溯/, /平台|追溯|批次|溯源/],
]
function retrieve(rows, title) {
  const patterns = topics.filter(([re]) => re.test(title)).map(([, re]) => re)
  const must = /应急/.test(title)
    ? /应急方案|临时加货|临时有|临时增加|专人负责跟踪/
    : /时间地点要求|提前一天.*配送/
  return rows
    .filter(
      (r) => ['需求书', '参考合同'].includes(r.role) && r.text.length < 850 && !/折扣率|基准价/.test(r.text),
    )
    .map((r) => ({
      r,
      rank:
        (must.test(r.text) ? 20 : 0) +
        patterns.filter((re) => re.test(r.text)).length * 4 +
        (r.text.includes(title) ? 8 : 0) +
        (/车厢|分车|不得使用第三方|项目团队/.test(r.text) && patterns.some((re) => re.test(r.text)) ? 3 : 0),
    }))
    .filter((a) => a.rank)
    .sort((a, b) => b.rank - a.rank)
    .slice(0, 13)
    .map((a) => a.r)
}
export function analyzeIndexed(sections) {
  const index = indexOf(sections),
    { items, rows } = index,
    requirements = []
  function add(item, kind, text, spans, extra = {}) {
    const [row] = spans
    requirements.push({
      id: 'R' + (requirements.length + 1),
      kind,
      text,
      source: row.source,
      quote: row.raw.trim(),
      item: item.number,
      lines: unique(spans.map((r) => r.line)),
      refs: unique(spans.map((r) => r.source)),
      mandatory: true,
      ...extra,
    })
  }
  for (const i of items) {
    const format = sections.find((s) => s.form === i.title)
    const links = rows.filter(
      (r) =>
        r.line === i.line ||
        r.line === format?.line ||
        (/盖章|公章/.test(i.condition) && /另有规定的除外/.test(r.text)),
    )
    add(i, '指定目录', i.title, links, { condition: i.condition, form: format?.id })
  }
  for (const g of scoreGroups(index)) {
    add(g.item, '评分办法', g.item.title, g.rows, {
      weight: g.weight,
      points: g.points,
      cap: g.cap,
      units: g.units,
    })
    for (const [j, title] of g.units.entries()) {
      const evidence = retrieve(rows, title)
      add(g.item, '评分子项', title, [...g.rows, ...evidence], {
        unit: 'N' + g.item.number + '.' + (j + 1),
        points: g.points,
        scoreLines: g.rows.map((r) => r.line),
      })
    }
  }
  const matrix = items.find((i) => /实质性条款/.test(i.title))
  if (matrix) {
    for (const c of substantial(rows)) add(matrix, '实质性条款', c.text, c.rows, { number: c.number })
    for (const r of rows.filter(
      (r) =>
        r.role === '需求书' && r.text.includes('★') && !requirements.some((q) => q.lines.includes(r.line)),
    ))
      add(matrix, '星号关联', r.text, [r])
  }
  const price = items.find((i) => /报价/.test(i.title))
  const sources = rows.filter((r) => /基准价/.test(r.text) && /平均/.test(r.text))
  const conflicts = []
  if (
    price &&
    sources.some((r) => /1至25/.test(r.text)) &&
    sources.some((r) => /5日、15日、25日/.test(r.text))
  ) {
    const question = '请采购人澄清基准价应取上月1至25日均价，还是5、15、25日三天均价'
    add(price, '条款冲突', question, sources, { condition: '待核实' })
    conflicts.push({
      node: 'N' + price.number,
      question,
      sources: sources.map(({ line, role, raw }) => ({ line, role, raw })),
    })
  }
  return { index, requirements, conflicts }
}
export function indexedNodes(requirements) {
  return requirements
    .filter((r) => r.kind === '指定目录')
    .map((r) => {
      const related = requirements.filter((q) => q.item === r.item)
      return {
        id: 'N' + r.item,
        title: r.text,
        requirements: related.map((q) => q.id),
        refs: unique(related.flatMap((q) => q.refs)),
        units: related.filter((q) => q.unit).map((q) => q.unit),
      }
    })
}
