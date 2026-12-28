import { readScore, sameName } from './score-table.js'
import { prepareScoreRows } from './report-repair.js'
import { z } from 'zod'
import { check } from './source.js'
import { chapters, fields, general, delivery, overview } from './report-fields.js'

const value = z.string().trim().min(1)
const refs = z.array(value).min(1)
const columns = (keys) => Object.fromEntries(keys.map((k) => [k, value]))
const base = {
  text: z.string().trim(),
  refs,
  replaces: z.array(value).optional(),
  subitems: z.array(value).optional(),
}
const hasContent = (item) => Boolean(item.text || item.subitems?.length)
const requirement = z
  .discriminatedUnion('kind', [
    z.object({ ...base, text: value, kind: z.literal(chapters[0]), details: z.object({ 字段: z.enum(fields) }) }),
    z.object({
      ...base,
      kind: z.literal(chapters[1]),
      details: z.object({ 主题: z.enum(general), 要点: value.optional() }),
    }),
    z.object({ ...base, kind: z.literal(chapters[2]), details: z.object(columns(['主题', '要点'])) }),
    z.object({ ...base, kind: z.literal(chapters[3]), details: z.object({ 要点: value }) }),
    z.object({ ...base, text: value, kind: z.literal(chapters[4]), details: z.object(columns(delivery)) }),
  ])
  .refine(hasContent, { message: '正文与子项不能同时为空' })
const factor = z.object({
  kind: value,
  text: value,
  refs,
  points: z.number().nonnegative().nullable(),
  weight: z.number().min(0).max(100).nullable(),
  units: z.array(value).optional(),
  details: z.object({
    ...columns(['原编号', '评审因素', '评审维度', '是否暗标', '是否强制']),
    来源位置: value.optional(),
  }),
})
const shared = {
  moreSections: z.array(value),
  gaps: z.array(value),
  excluded: z.array(z.union([z.object({ refs, reason: value }), z.object({ id: value, reason: value })])),
}
const schemas = {
  a2: z.object({ ...shared, category: value, industry: value, items: z.array(requirement) }).strict(),
  a3: z
    .object({
      ...shared,
      method: value,
      overview: z.array(z.object({ ...columns(overview), refs })),
      items: z.array(factor),
      excludedNotes: z.array(value).optional(),
    })
    .strict(),
}

function restoreRules(items, index) {
  const owners = new Set()
  for (const item of items) {
    const table = readScore(index, item)
    if (!table) {
      check(item.text !== '@原文', '仅评分表可以使用 @原文，正文必须填写完整规则')
      continue
    }
    for (const r of table.rows) {
      check(!owners.has(r.id), '同一评分行不能拆成多个因素 ' + r.id)
      owners.add(r.id)
      check(!r.name || sameName(r.name, item.details.评审因素), '评分因素与原文不一致 ' + r.id)
      check(!/^(商务|报价|价格)/.test(r.group || ''), '混入非技术评分行 ' + r.id)
    }
    item.refs = table.refs
    if (table.complete || item.text === '@原文') item.text = table.rule
    if (table.serial) item.details.原编号 = table.serial
    if (table.weight != null) {
      check(table.weight <= 100, '原文权重超出范围')
      item.weight = table.weight
    }
  }
}

export function validateReport(role, data, raw, changes = new Set()) {
  const index = role === 'a3' && prepareScoreRows(data, raw, changes)
  const parsed = schemas[role].parse(raw)
  for (const [i, item] of parsed.items.entries()) Object.assign(raw.items[i], item)
  if (role === 'a3') raw.overview = parsed.overview
  const ids = new Set(data.blocks.map((b) => b.id))
  const previous = new Set(data.correctionContext?.map((b) => b.id))
  for (const item of [...raw.items, ...(raw.overview || [])]) {
    for (const ref of item.refs) check(ids.has(ref), '证据不存在或不属于当前包 ' + ref)
    for (const ref of item.replaces || [])
      check(ids.has(ref) || previous.has(ref), '被更正的证据不存在 ' + ref)
    if (role === 'a2') check(item.text !== '@原文', '采购要求必须填写完整内容')
    if (role === 'a2' && /★|▲/.test(JSON.stringify([item.details, item.text, item.subitems]))) {
      const source =
        data.blocks
          .filter((b) => item.refs.includes(b.id))
          .map((b) => b.text)
          .join('') +
        (data.sections || [])
          .filter((s) => data.blocks.some((b) => item.refs.includes(b.id) && b.section === s.id))
          .map((s) => s.headings.join(' '))
          .join('')
      for (const mark of ['★', '▲'])
        check(!JSON.stringify(item).includes(mark) || source.includes(mark), '原文未标注 ' + mark)
    }
  }
  if (role === 'a3') {
    raw.overview = raw.overview.filter((summary) => {
      const name = summary.评分章节名称.replace(/\s/g, '')
      if (/技术/.test(name) || !/商务|报价|价格|资格|符合性|诚信/.test(name)) return true
      raw.excluded.push({ refs: summary.refs, reason: '非技术评审' })
      changes.add('排除非技术评分总览')
      return false
    })
    restoreRules(raw.items, index)
  }
}
