import { chapters, fields, general } from './report-fields.js'
import { repairReport, prepareScoreRows, reconcileExclusions } from './report-repair.js'
import { readScore, sameName } from './score-table.js'

const list = (value) => (Array.isArray(value) ? value : value == null ? [] : [value])
const object = (value) => value && typeof value === 'object' && !Array.isArray(value)
const strings = (value) =>
  list(value)
    .filter((s) => typeof s === 'string' && s.trim())
    .map((s) => s.trim())
const text = (value) =>
  typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : ''
const number = (value) => (Number.isFinite(value) ? value : null)
const attributes = (obj) =>
  Object.fromEntries(Object.entries(obj || {}).map(([key, value]) => [key, text(value)]))

// Build display records without rejecting an extraction for a missing field or a bad citation.
export function formatReport(role, data, raw, changes) {
  const blocks = new Map(data.blocks.map((b) => [b.id, b]))
  const refs = (value) => {
    const ids = strings(value)
    const usable = ids.filter((id) => blocks.has(id))
    if (ids.length !== usable.length) changes.add('忽略当前批次无法定位的引用')
    return usable
  }
  const source = object(raw) ? raw : {}
  const input = {
    ...source,
    items: list(source.items ?? source[role === 'a2' ? 'requirements' : 'factors']).filter(object),
    excluded: list(source.excluded)
      .filter(object)
      .map((group) => {
        if (!Object.hasOwn(group, 'sections')) return group
        const sections = new Set(strings(group.sections))
        const { sections: _, ...rest } = group
        const included = data.blocks.filter((b) => sections.has(b.section)).map((b) => b.id)
        if (included.length) changes.add('展开整章排除')
        return { ...rest, refs: [...strings(group.refs), ...included] }
      }),
  }
  const out = repairReport(role, data, input, changes)
  const result = {
    reportSchema: 1,
    category: text(out.category),
    industry: text(out.industry),
    method: text(out.method),
    gaps: strings(out.gaps),
    moreSections: strings(out.moreSections),
    excludedNotes: role === 'a3' ? strings(out.excludedNotes) : [],
    excluded: out.excluded.flatMap((g) => refs(g.refs ?? g.id).map((id) => ({ id, reason: text(g.reason) }))),
    overview:
      role === 'a3'
        ? list(out.overview)
            .filter(object)
            .filter((o) => !/^(商务|报价|价格|资格|符合性|诚信)/.test(text(o.评分章节名称)))
            .map((o) => ({ ...attributes(o), refs: refs(o.refs) }))
        : [],
    items: out.items.map((item) => ({
      kind: text(item.kind) || (role === 'a2' ? chapters[2] : '技术'),
      text: text(item.text),
      details: attributes(item.details),
      refs: refs(item.refs),
      subitems: strings(item.subitems),
      units: strings(item.units),
      doubts: strings(item.doubts),
      replaces: strings(item.replaces),
      ranges: list(item.ranges).filter(object),
      points: number(item.points),
      weight: number(item.weight),
      base: number(item.base),
      cap: number(item.cap),
    })),
  }
  const table = role === 'a3' && prepareScoreRows(data, result, changes)
  for (const item of result.items) {
    const d = item.details
    if (role === 'a2') {
      if (item.kind === chapters[0] && !fields.includes(d.字段)) {
        item.kind = chapters[2]
        d.要点 ||= d.字段
      }
      if (item.kind === chapters[1] && !general.includes(d.主题)) item.kind = chapters[2]
      if (item.kind === chapters[2]) d.主题 ||= '服务要求'
      if (item.kind === chapters[4]) d.交付物名称 ||= item.text
    } else if (item.refs.length) {
      const score = readScore(table, item)
      if (score?.rows.some((r) => /^(商务|价格|报价)/.test(r.group || ''))) item.kind = '商务'
      if (score && score.rows.every((r) => !r.name || !d.评审因素 || sameName(r.name, d.评审因素))) {
        item.refs = score.refs
        if (score.complete || item.text === '@原文') item.text = score.rule
        if (score.serial) d.原编号 = score.serial
        if (score.weight != null) item.weight = score.weight
      }
    }
    if ((!item.text && !(role === 'a2' && item.subitems.length)) || item.text === '@原文')
      item.text =
        item.refs
          .map((id) => blocks.get(id)?.text)
          .filter(Boolean)
          .join('\n') || '未明确'
  }
  reconcileExclusions(result, changes)
  return result
}
