import { uniq, htmlTableRows } from './evidence.js'
import { hash } from './source.js'
import { scoreRows as indexScoreTable } from './score-table.js'
export const numeric = (text) => [...String(text).matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]))
export function calculate({ points, weight, base, earned, contribution }) {
  if (earned != null && points > 0 && contribution != null && earned >= 0 && earned <= points)
    return (earned / points) * contribution
  if (base != null && base >= 0 && weight != null && weight >= 0 && weight <= 100)
    return (base * weight) / 100
  return null
}
export function intervals(ranges = []) {
  const issues = []
  const sorted = [...ranges].sort((a, b) => (a.min ?? -Infinity) - (b.min ?? -Infinity))
  for (const [i, x] of sorted.entries()) {
    if (x.min != null && x.max != null && (x.min > x.max || (x.min === x.max && !(x.left && x.right))))
      issues.push('无效区间')
    if (!i) continue
    const y = sorted[i - 1],
      end = y.max ?? Infinity,
      start = x.min ?? -Infinity
    if (end > start || (end === start && y.right && x.left)) issues.push('区间重叠')
    if (end < start || (end === start && !y.right && !x.left)) issues.push('区间空档')
  }
  return uniq(issues)
}
export function finding(level, message, refs, suggestion = '请对照原文核实') {
  return { level, message, refs: uniq(refs), suggestion }
}
export function collect(rows, chunks, prefix) {
  const map = new Map(rows.map((x) => [x.id, x])),
    seen = new Set(),
    items = []
  for (const c of chunks)
    for (const r of c.items) {
      const refs = uniq(r.refs),
        key = hash({ ...r, refs })
      if (seen.has(key)) continue
      seen.add(key)
      const row = map.get(refs[0])
      items.push({ ...r, id: prefix + (items.length + 1), refs, source: row?.source, quote: row?.raw })
    }
  for (const r of items)
    for (const ref of r.replaces) {
      const prior = items.filter((i) => i !== r && i.refs.includes(ref))
      if (
        prior.length === 1 &&
        !prior[0].superseded &&
        !r.superseded &&
        r.refs.some((id) => /更正为|改为|变更为|替换|删除|修订为|调整为|以.*为准/.test(map.get(id).text))
      )
        prior[0].superseded = r.id
      else r.doubts.push('修改目标不明确')
    }
  return items
}
export function verify(rows, draft) {
  const issues = [],
    map = new Map(rows.map((x) => [x.id, x]))
  const add = (...args) => issues.push(finding(...args))
  for (const r of rows) {
    if (r.uncertain) add('阻断', '适用包不明确', [r.id])
    if (r.signal && r.tags.includes('待分类')) add('待核', '关键条款尚未分类', [r.id])
    if (/(?:详见|参见|见|按照).{0,12}附件/.test(r.text) && /评分|评审|清单|技术要求/.test(r.text)) {
      const target = r.text.match(/附件\s*[\d一二三四五六七八九十A-Z]*/)?.[0].trim()
      if (
        target &&
        !rows.some((x) => x.id !== r.id && x.text.includes(target) && (x.title || /^附件/.test(x.text)))
      )
        add(
          '阻断',
          '关键附件未找到：' + target,
          [r.id],
          '请核对原文。确实缺失时将完整材料整理为单份 Markdown 后重新提交',
        )
    }
  }
  for (const r of draft.requirements.filter((x) => x.superseded)) {
    const replacement = draft.requirements.find((x) => x.id === r.superseded)
    const old = measures(r.text).filter((v) => !measures(replacement.text).includes(v))
    const affected = draft.factors.filter(
      (x) => !x.superseded && measures(x.text).some((v) => old.includes(v)),
    )
    if (affected.length)
      add('待核', '采购要求已更正，原评分条件仍含旧值，需单独核对', [
        ...r.refs,
        ...replacement.refs,
        ...affected.flatMap((x) => x.refs),
      ])
  }
  const all = [...draft.requirements, ...draft.factors]
  const tableRules = draft.factors.some((f) => f.weight != null) ? indexScoreTable(rows) : new Map()
  const html = htmlTableRows(rows)
  if (!draft.requirements.some((x) => !x.superseded))
    add(
      '阻断',
      '未提取到采购要求',
      rows.slice(0, 1).map((x) => x.id),
    )
  const excludedScores = new Set(
    (draft.excluded || [])
      .filter((e) => e.role === 'a3' && ['商务或价格', '非技术评审'].includes(e.reason))
      .map((e) => e.id),
  )
  const scoreRows = rows.filter((r) => r.tags.includes('评标办法') && !r.title && !r.table?.isHeader)
  const outsideScope = (r) =>
    excludedScores.has(r.id) || (/商务评分|价格评分|商务部分|价格部分/.test(r.path) && !/技术/.test(r.path))
  draft.scoringStatus = issues.some((i) => i.message.includes('关键附件'))
    ? '引用附件缺失'
    : /不设.*评分/.test(draft.method)
      ? '明确不设置'
      : draft.factors.length
        ? '已识别'
        : scoreRows.length && scoreRows.every(outsideScope)
          ? '未涉及技术评分'
          : scoreRows.some((r) => r.table && !outsideScope(r))
            ? '解析失败'
            : '原文未找到'
  if (draft.scoringStatus === '解析失败')
    add(
      '阻断',
      '已找到评审表但未能提取有效规则',
      rows.filter((r) => r.tags.includes('评标办法') && r.table).map((r) => r.id),
    )
  if (
    !draft.factors.length &&
    !/不设|合格制|最低评标价/.test(draft.method) &&
    draft.scoringStatus === '原文未找到'
  )
    add(
      '待核',
      '未在原文中找到技术评分标准',
      rows
        .filter((x) => x.tags.includes('评标办法'))
        .slice(0, 5)
        .map((x) => x.id),
    )
  for (const x of all) {
    const src = x.refs.map((id) => map.get(id)).filter(Boolean)
    if (src.length !== x.refs.length || !src.length) {
      add('阻断', '依据无效或超出分析范围 ' + x.id, x.refs)
      continue
    }
    const points = uniq(
      src
        .map((r) => html.get(r.id))
        .filter(
          (entry) =>
            entry?.points &&
            entry.refs.every((id) => x.refs.includes(id)) &&
            (!entry.header || x.refs.includes(entry.header)),
        ),
    ).map((entry) => entry.points + '分')
    const raw =
      src
        .map((r) => [r.text, r.path, r.table?.header?.join(' ')].join(' '))
        .join(' ')
        .replace(/<br\s*\/?>/gi, ' ') +
      ' ' +
      points.join(' ')
    const weightColumn = x.weight != null && src.some((r) => tableRules.get(r.id)?.weight === x.weight)
    verifyMeaning(x, src, raw, draft, add, weightColumn)
    const values = numeric(raw)
    const missing = uniq(
      numeric(
        [
          x.text,
          ...Object.values(x.details),
          ...x.units,
          x.points,
          x.cap,
          x.weight,
          x.base,
          ...x.ranges.flatMap((r) => [r.min, r.max, r.score]),
        ].join(' '),
      ),
    ).filter((n) => !values.includes(n))
    if (missing.length) add('阻断', x.id + ' 存在原文无法验证的数字 ' + missing.join('、'), x.refs)
    for (const reason of [...x.doubts, ...intervals(x.ranges)])
      add(reason === '修改目标不明确' ? '阻断' : '待核', reason, x.refs)
    if (x.weight != null && ((!weightColumn && !/%|％|百分之/.test(raw)) || x.weight > 100 || x.weight < 0))
      add('待核', '权重缺少明确百分比依据或超出范围', x.refs)
    if (x.points != null && x.points < 0 && !/扣|减/.test(raw)) add('待核', '负分缺少扣减依据', x.refs)
    if (x.cap != null && x.points != null && x.points > x.cap) add('待核', '单位得分超过封顶值', x.refs)
    if (
      x.weight != null &&
      x.base != null &&
      measures(raw).includes(x.weight + '%') &&
      measures(raw).includes(x.base + '分') &&
      /组内|组中|本组/.test(raw) &&
      /[%％]/.test(raw)
    )
      x.contribution = calculate(x)
    else delete x.contribution
    if (
      x.refs.some((k) => map.get(k).text.includes('★')) &&
      !rows.some((r) => /★.*(?:表示|代表|指|不得|无效|实质性)/.test(r.text))
    )
      add('提示', '星号含义未明确，不直接标记为否决', x.refs)
  }
  const conflicts = new Map()
  for (const f of draft.factors.filter((x) => !x.superseded)) {
    const key = hash([f.kind, f.text, f.details.阶段, f.details.原编号, f.refs])
    const prior = conflicts.get(key)
    if (
      prior &&
      ['points', 'weight', 'cap', 'base'].some((k) => prior[k] != null && f[k] != null && prior[k] !== f[k])
    )
      add('待核', '同一评分因素存在多种分值口径', f.refs)
    conflicts.set(key, f)
  }
  const groups = new Map()
  for (const r of draft.factors.filter((r) => r.details.同层组 && r.points != null && !r.superseded)) {
    const id = [r.details.阶段, r.details.同层组].join('/')
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id).push(r)
  }
  for (const group of groups.values()) {
    const total = group.find((r) => r.details.计分层 === '合计')
    const children = group.filter((r) => r.details.计分层 === '直接赋分')
    if (
      total &&
      children.length &&
      Math.abs(children.reduce((s, r) => s + r.points, 0) - total.points) > 1e-7
    )
      add(
        '待核',
        '同层分值之和与声明满分不一致',
        group.flatMap((r) => r.refs),
      )
  }
  return issues
}
export function consolidate(issues, previous = []) {
  const map = new Map()
  for (const x of issues) {
    const id = hash([x.level, x.message, x.refs]).slice(0, 18)
    const prior = previous.find((i) => i.id === id && i.retained)
    map.set(id, { ...x, id, retained: prior?.retained })
  }
  return [...map.values()]
}
export const unresolved = (d) =>
  d.issues.some((i) => i.level === '阻断' || (i.level === '待核' && !i.retained))

const measures = (text) =>
  [
    ...text.matchAll(
      /([+-]?\d+(?:\.\d+)?)\s*(万元|元|个工作日|工作日|日|个月|月|小时|分钟|天|年|分(?!钟)|%|％|吨|千克|公斤|℃|台|套)/g,
    ),
  ].map((m) => Number(m[1]) + m[2].replace('％', '%'))
function verifyMeaning(x, src, raw, draft, add, weightColumn) {
  const summary = [x.text, ...x.units, ...Object.values(x.details)].join(' ')
  const missing = measures(summary).filter((v) => !measures(raw).includes(v))
  if (missing.length) add('阻断', x.id + ' 数字单位与原文不符 ' + uniq(missing).join('、'), x.refs)
  const stated =
    summary.match(/(?:不低于|不高于|高于|低于|超过|大于|小于|不少于|不超过)\s*\d+(?:\.\d+)?/g) || []
  if (stated.some((v) => !raw.replace(/\s/g, '').includes(v.replace(/\s/g, ''))))
    add('待核', x.id + ' 比较条件需核对', x.refs)
  if (x.details.原编号 && !raw.includes(String(x.details.原编号))) add('待核', x.id + ' 原编号需核对', x.refs)
  if (!x.id.startsWith('F')) return
  const headerless = src.filter(
    (r) => r.table && !r.table.header.length && r.table.cells.slice(1).some((v) => /^\d+(?:\.\d+)?$/.test(v)),
  )
  if (headerless.length) add('待核', '表格数字缺少表头，未推断计分口径', x.refs)
  const scoreEvidence = (n) =>
    measures(raw).includes(n + '分') ||
    src.some((r) =>
      r.table?.cells.some(
        (v, i) => v.trim() !== '' && Number(v) === n && /分值|得分|满分|分数/.test(r.table.header[i]),
      ),
    )
  if ([x.points, x.cap, x.base, ...x.ranges.map((v) => v.score)].some((n) => n != null && !scoreEvidence(n)))
    add('阻断', x.id + ' 分值没有对应的分数或表头依据', x.refs)
  if (
    x.weight != null &&
    !weightColumn &&
    !measures(raw).includes(x.weight + '%') &&
    !raw.includes('百分之' + x.weight)
  )
    add('阻断', x.id + ' 不能把原始数字作为权重', x.refs)
  if (x.weight != null && x.base != null && !/组中|组内|本组/.test(raw))
    add('待核', x.id + ' 组内折算依据不明，未计算', x.refs)
  if (
    /合格制|仅按价格排序|不设.*评分/.test(draft.method) &&
    [x.points, x.weight, x.base, x.cap, ...x.ranges].some((v) => v != null)
  )
    add('阻断', x.id + ' 未设置计分的评审方式出现数值评分', x.refs)
  if (
    /下限|保底/.test(
      Object.keys(x.details)
        .filter((k) => x.details[k] != null && x.details[k] !== '')
        .join(),
    ) &&
    !/下限|保底|最低|不得低于|扣完为止/.test(raw)
  )
    add('待核', x.id + ' 扣减下限未明确', x.refs)
}
export function countAwards(entries, { per, cap, distinctBy }) {
  if (!Number.isFinite(per) || per < 0 || !Array.isArray(entries)) return null
  if (distinctBy && entries.some((e) => e[distinctBy] == null)) return null
  const count = distinctBy ? new Set(entries.map((e) => e[distinctBy])).size : entries.length
  return Math.min(count * per, cap ?? Infinity)
}
export function rangeScore(value, ranges) {
  if (!Number.isFinite(value)) return null
  const hits = ranges.filter(
    (r) =>
      (r.min == null || value > r.min || (value === r.min && r.left)) &&
      (r.max == null || value < r.max || (value === r.max && r.right)),
  )
  return hits.length === 1 ? hits[0].score : null
}
