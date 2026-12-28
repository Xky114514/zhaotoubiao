import { groupRows, uniq } from './evidence.js'
import { normalize, hash } from './source.js'

const idsOf = (records) => new Set(records.map((r) => r.id))
const refsOf = (records) => new Set(records.flatMap((r) => r.refs))
const rowsOf = (rows, refs) =>
  rows.filter((r) => refs.has(r.id)).map(({ id, path, text }) => ({ id, path, text }))
const intersect = (refs, set) => refs.some((r) => set.has(r))
const groups = (items) => (items.length ? groupRows(items, 18000) : [[]])
export const uniqueByContent = (items) =>
  Array.from(new Map(items.map((item) => [hash(item), item])).values())

// Give every checker both branches. Never lose issues that have no extracted row.
export function checkBatches(d, rows, compact = false) {
  if (compact) {
    // The evidence already contains the quotes. Do not send the entire source
    // line twice for every extracted item or repeat empty scoring fields.
    const brief = ({ quote, source, ...item }) =>
      Object.fromEntries(
        Object.entries(item).filter(([, v]) => v != null && (typeof v !== 'object' || Object.keys(v).length)),
      )
    const refs = refsOf([...d.requirements, ...d.factors, ...d.checks])
    const data = {
      lot: d.lot,
      category: d.category,
      industry: d.industry,
      method: d.method,
      requirements: d.requirements.map(brief),
      factors: d.factors.map(brief),
      issues: d.checks,
      evidence: rowsOf(rows, refs),
    }
    // Split only dimensions that actually overflow the gateway, preserving
    // cross-branch comparisons and all unlinked findings.
    const pack = (requirements, factors, issues) => {
      const keys = refsOf([...requirements, ...factors, ...issues])
      const payload = {
        ...data,
        requirements,
        factors,
        issues,
        evidence: data.evidence.filter((r) => keys.has(r.id)),
      }
      if (JSON.stringify(payload).length < 158000) return [payload]
      if (issues.length && (requirements.length || factors.length))
        return [...pack(requirements, factors, []), ...pack([], [], issues)]
      const split = (values, build) => {
        const mid = Math.floor(values.length / 2)
        return [...build(values.slice(0, mid)), ...build(values.slice(mid))]
      }
      if (issues.length > 1) return split(issues, (x) => pack([], [], x))
      if (requirements.length > 1 && (requirements.length >= factors.length || factors.length <= 1))
        return split(requirements, (x) => pack(x, factors, []))
      if (factors.length > 1) return split(factors, (x) => pack(requirements, x, []))
      throw Error('单项复核原文超出网关容量，请拆分过长条款')
    }
    return pack(data.requirements, data.factors, data.issues)
  }
  const result = []
  const seen = new Set()
  for (const requirements of groups(d.requirements))
    for (const factors of groups(d.factors)) {
      const keys = refsOf([...requirements, ...factors])
      const issues = d.checks.filter((x) => !x.refs.length || intersect(x.refs, keys))
      issues.forEach((i) => {
        seen.add(i)
        i.refs.forEach((k) => keys.add(k))
      })
      result.push({
        lot: d.lot,
        category: d.category,
        industry: d.industry,
        method: d.method,
        requirements,
        factors,
        issues,
        evidence: rowsOf(rows, keys),
      })
    }
  const other = d.checks.filter((x) => !seen.has(x))
  for (const issues of groupRows(other, 16000)) {
    const refs = refsOf(issues)
    const evidence = rowsOf(rows, refs)
    if (result.length === 1 && JSON.stringify([result, issues, evidence]).length < 95000) {
      result[0].issues.push(...issues)
      result[0].evidence = rowsOf(
        rows,
        refsOf([...result[0].requirements, ...result[0].factors, ...result[0].issues]),
      )
    } else result.push({ lot: d.lot, requirements: [], factors: [], issues, evidence })
  }
  return result
}
export function directoryBatches(data) {
  const entries = [...data.requirements, ...data.factors]
  if (entries.length <= 70 && JSON.stringify(data).length < 100000) return [data]
  const chunks = groupRows(entries, 26000)
  if (!chunks.length) return [data]
  return chunks.map((group, i) => {
    const ids = idsOf(group),
      refs = refsOf(group)
    const requirements = group.filter((x) => x.id.startsWith('R')),
      factors = group.filter((x) => x.id.startsWith('F'))
    const links = data.links.filter((x) => ids.has(x.requirement) && ids.has(x.factor))
    const issues = data.issues.filter((x) => !x.refs.length || intersect(x.refs, refs))
    for (const r of data.required) refs.add(r.ref)
    for (const id of refsOf(issues)) refs.add(id)
    const result = {
      ...data,
      part: i + 1,
      total: chunks.length,
      requirements,
      factors,
      links,
      issues,
      evidence: rowsOf(data.evidence, refs),
    }
    if (data.nodes) {
      const selected = new Set(
        data.nodes
          .filter((n) => !n.parent || intersect([...n.requirements, ...n.factors], ids))
          .map((n) => n.id),
      )
      for (const n of [...data.nodes].reverse()) if (selected.has(n.id)) selected.add(n.parent)
      result.nodes = data.nodes
        .filter((n) => selected.has(n.id))
        .map((n) => ({
          ...n,
          requirements: n.requirements.filter((id) => ids.has(id)),
          factors: n.factors.filter((id) => ids.has(id)),
          refs: n.refs.filter((id) => refs.has(id)),
        }))
      result.checks = data.checks.filter((c) => !c.refs.length || intersect(c.refs, refs))
    }
    return result
  })
}

// Merge only nodes with the same normalized title and complete ancestry.
export function mergePlans(parts) {
  if (parts.length === 1) return parts[0]
  const nodes = [],
    paths = new Map()
  for (const part of parts) {
    const aliases = new Map()
    for (const item of part.nodes) {
      const parent = item.parent ? aliases.get(item.parent) : null
      const key = JSON.stringify([parent, normalize(item.title)])
      if (!paths.has(key)) {
        const n = { ...item, id: 'N' + (nodes.length + 1), parent }
        paths.set(key, n)
        nodes.push(n)
      }
      const n = paths.get(key)
      for (const k of ['requirements', 'factors', 'refs']) n[k] = uniq([...n[k], ...item[k]])
      aliases.set(item.id, n.id)
    }
  }
  return { nodes }
}
