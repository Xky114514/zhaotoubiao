const compact = (s) => String(s || '').replace(/<br\s*\/?>|\s/gi, '')
const cellsOf = (b) =>
  b.table?.cells ||
  b.text
    .replace(/^\||\|$/g, '')
    .split(/(?<!\\)\|/)
    .map((s) => s.trim())
const ruleColumn =
  /^(?:评分标准|评分规则|评分细则|评审标准|评分依据|评分内容|评审细则|评分准则|证明材料|扣分规则|档位)/
const nameColumn = /^(?:评审因素|评分因素|评分项|评审项目|评审要素|评分项目)$/
const isHeader = (names) =>
  names.some((s) => ruleColumn.test(s) && s.length < 32) &&
  names.some((s) => nameColumn.test(s) || /^(分值|权重|序号|得分)/.test(s))
const clean = (s) => s.replace(/<br\s*\/?>/gi, '\n').trim()

// Converted PDFs may drop empty columns between pages, or combine the serial and name.
export function scoreRows(blocks, headerIds) {
  const map = new Map()
  let header = [],
    last,
    lead
  for (const block of blocks) {
    if (!block.table && !block.text.startsWith('|')) {
      if (block.title || block.text.startsWith('#')) {
        header = []
        last = null
        lead = null
      }
      continue
    }
    const cells = cellsOf(block)
    const names = cells.map(compact)
    const carried = (block.header || block.table?.header || []).map(compact)
    if (isHeader(names)) {
      if (names.some((s) => nameColumn.test(s)) && names.some((s) => ruleColumn.test(s)))
        headerIds?.add(block.id)
      header = names
      continue
    }
    if (isHeader(carried)) header = carried
    const aligned = header.length === cells.length
    const at = (re) => (aligned ? cells[header.findIndex((c) => re.test(c))] : '')
    let name = at(nameColumn)
    let serial = at(/^(序号|编号)$/)
    let weight = at(/^权重/)
    const group = at(/^(组别|分组|类别|评分类别|评审类别)$/)
    const lastIsRule = header.length && ruleColumn.test(header.at(-1))
    const merged = cells[0].match(/^(\d+)(?:<br\s*\/?>|\s+)(.+)$/i)
    if (!aligned && lastIsRule && cells.length >= 3) {
      if (merged) [, serial, name] = merged
      else if (/^\d+$/.test(cells[0]) && cells.length >= 4) [serial, name] = cells
      if (header.at(-2)?.startsWith('权重')) weight = cells.at(-2)
    }
    const indices = aligned ? header.flatMap((v, i) => (ruleColumn.test(v) ? [i] : [])) : []
    const rule = indices.length
      ? indices
          .map((i) => cells[i])
          .filter(Boolean)
          .join('\n')
      : lastIsRule
        ? cells.at(-1)
        : ''
    const entry = {
      id: block.id,
      name: compact(name),
      serial: compact(serial),
      group,
      rule: clean(rule || ''),
      text: cells.filter(Boolean).map(clean).join(' '),
    }
    if (
      weight &&
      /^\d+(?:\.\d+)?[%％]?$/.test(weight) &&
      (header.some((h) => /权重.*[%％]/.test(h)) || /[%％]/.test(weight))
    )
      entry.weight = parseFloat(weight)
    entry.extra = []
    // Some PDFs put the start of a rule before its label on the next page.
    const unnamed = !entry.name && !entry.serial && !entry.group
    const onlyRule = entry.rule && cells.filter(Boolean).length === 1
    if (unnamed && onlyRule && /^[（(]一[）)]评分内容/.test(entry.rule)) {
      lead = entry
      last = null
    } else if (unnamed && last?.name && (onlyRule || last.id === block.continues)) {
      last.extra.push(block.id)
    } else {
      if (lead && entry.name && /^[（(]二[）)]评分依据/.test(entry.rule)) entry.extra.push(lead.id)
      lead = null
      last = entry
    }
    map.set(block.id, entry)
  }
  return map
}

export function readScore(map, item) {
  const ids = new Set(item.refs.flatMap((id) => [id, ...(map.get(id)?.extra || [])]))
  if ([...ids].some((id) => !map.has(id))) return null
  const rows = [...ids].map((id) => map.get(id)).sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)))
  const named = rows.find((r) => r.name)
  return {
    rows,
    refs: rows.map((r) => r.id),
    serial: named?.serial,
    weight: named?.weight,
    complete: rows.every((r) => r.rule),
    rule: rows.map((r) => r.rule || r.text).join('\n'),
  }
}
export const sameName = (a, b) => compact(a) === compact(b)

// Some tenders repeat all factors in an ungrouped index at the back. Its
// numbering can differ from the grouped rules. Never join on serial alone.
const pointer = (text) => /^(?:详见|见)(?:招标|采购)文件[。.]?$/.test(compact(text))
export function reconcileScoreTables(rows, chunks) {
  const items = chunks.flatMap((c) => c.items)
  if (!items.some((x) => pointer(x.text))) return chunks
  const index = scoreRows(rows)
  const source = new Map(rows.map((r) => [r.id, r]))
  const rules = items.filter((x) => !pointer(x.text))
  const outside = new Set(
    chunks.flatMap((c) =>
      c.excluded.filter((e) => /商务|价格|非技术评审|诚信评分/.test(e.reason)).map((e) => e.id),
    ),
  )
  const replacements = new Map(),
    removed = new Map()
  for (const item of items) {
    if (!pointer(item.text) || item.refs.length !== 1) continue
    const [id] = item.refs
    const row = source.get(id)
    const entry = index.get(id)
    if (!entry?.name || !pointer(entry.rule) || !sameName(entry.name, item.details.评审因素)) continue
    const matches = (ref) => {
      const r = index.get(ref)
      return (
        r?.name === entry.name &&
        r.rule &&
        !pointer(r.rule) &&
        JSON.stringify(source.get(ref).lot || []) === JSON.stringify(row.lot || []) &&
        (item.weight == null || r.weight == null || r.weight === item.weight)
      )
    }
    const candidates = rules.filter((x) => x.refs.some(matches))
    const excluded = [...outside].some(matches)
    if (!candidates.length && excluded) {
      removed.set(item, '非技术评审')
      continue
    }
    if (excluded || candidates.length !== 1) continue
    const original = candidates[0]
    const detail = replacements.get(original) || original
    if (['points', 'weight'].some((k) => detail[k] != null && item[k] != null && detail[k] !== item[k]))
      continue
    // Carry over a full score only from an explicit numeric score column.
    const column = row.table?.header?.findIndex((s) => /^(分值|满分)$/.test(compact(s)))
    const value = row.table?.cells?.[column]
    if (
      detail.points == null &&
      item.points != null &&
      /^\d+(?:\.\d+)?$/.test(value) &&
      Number(value) === item.points
    ) {
      replacements.set(original, { ...detail, points: item.points, refs: [...detail.refs, id] })
      removed.set(item, null)
    } else removed.set(item, '同名评分细则已列明')
  }
  return chunks.map((chunk) => {
    const mirrors = chunk.items.filter((x) => removed.has(x))
    const onlyIndex = mirrors.length && mirrors.length === chunk.items.length
    return {
      ...chunk,
      items: chunk.items.filter((x) => !removed.has(x)).map((x) => replacements.get(x) || x),
      excluded: [
        ...chunk.excluded,
        ...mirrors.filter((x) => removed.get(x)).map((x) => ({ id: x.refs[0], reason: removed.get(x) })),
      ],
      overview: (chunk.overview || []).filter(
        (o) => !onlyIndex || o.refs.some((ref) => /技术/.test(source.get(ref)?.text)),
      ),
    }
  })
}
