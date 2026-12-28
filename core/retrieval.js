import { uniq } from './evidence.js'
import { check } from './source.js'

export const blockLimit = 5000
export const retrievalLimit = 25

// Build logical table units before packing. A repeated header on a new page
// belongs to the next row, including when that row continues the previous one.
function tableUnits(rows) {
  const groups = []
  let headers = [],
    factor = '',
    lastNumber = '',
    col = -1,
    serial = -1
  for (const r of rows) {
    const cells = r.table.cells.map((x) => x.replace(/<br[^>]*>|\s/g, ''))
    const name = cells.findIndex((x) => /^(评审因素|评分因素|评分项|评分项目|评审项目|评分内容)$/.test(x))
    if (
      name >= 0 ||
      (r.table.isHeader &&
        cells.some((x) => /^(序号|编号|项目|规格|品名|名称|评分规则|评分标准|分值)$/.test(x)))
    ) {
      headers.push(r)
      col = name
      serial = cells.indexOf('序号')
      continue
    }
    const key = cells[col] || ''
    const sequence = cells[serial] || ''
    const numbered = /^\d+/.test(cells[0]) || /^\d+$/.test(sequence)
    const pageTail =
      !numbered &&
      (cells.every((x, i) => !x || i === cells.length - 1) ||
        /^[(（]?[一二三四五六七八九十]+[）)]?评分依据/.test(cells[0]))
    const continuation =
      (key && key === factor && (!sequence || sequence === lastNumber)) ||
      pageTail ||
      (col >= 0 ? !numbered && (!key || key === factor) : !!r.continues || !cells[0])
    if (groups.length && continuation) groups.at(-1).push(...headers, r)
    else groups.push([...headers, r])
    headers = []
    if (!continuation) {
      factor = key
      lastNumber = sequence
    }
  }
  if (headers.length) groups.push(headers)
  return groups
}

const length = (rows) => rows.reduce((n, r) => n + r.text.length + 1, -1)
function units(rows) {
  const result = []
  for (let i = 0; i < rows.length;) {
    if (!rows[i].table) {
      result.push([rows[i++]])
      continue
    }
    const start = i++
    while (i < rows.length && rows[i].table) i++
    const table = rows.slice(start, i)
    if (length(table) <= blockLimit) result.push(table)
    else result.push(...tableUnits(table))
  }
  return result
}

// Offsets refer to original evidence text. Even a single oversized row keeps
// its original B id, and linked fragments are always fetched as one unit.
export function retrievalIndex(rows, sections) {
  const byId = new Map(rows.map((r) => [r.id, r]))
  const chunks = []
  for (const section of sections) {
    const content = section.refs.map((id) => byId.get(id)).filter(Boolean)
    if (!content.length) continue
    if (
      content.every((r) => r.title) &&
      !section.roles.length &&
      sections.some(
        (s) =>
          s.headings.length > section.headings.length &&
          section.headings.every((h, i) => s.headings[i] === h),
      )
    )
      continue
    const parts = []
    let part, tableHeader
    function create(link) {
      part = { size: 0, slices: [], link }
      parts.push(part)
    }
    for (const group of units(content)) {
      if (!group[0].table) tableHeader = undefined
      const size = length(group)
      const link = size > blockLimit ? section.id + '/' + group[0].id : undefined
      if (!part || part.link || part.size + 1 + size > blockLimit) create(link)
      for (const row of group) {
        if (
          row.table?.cells.some((x) =>
            /^(序号|编号|评审因素|评分项|评分因素|分值|评分标准|品名|项目)$/.test(
              x.replace(/<br[^>]*>|\s/g, ''),
            ),
          )
        )
          tableHeader = row.table.cells
        let start = 0
        while (start < row.text.length) {
          if (part.size >= blockLimit - 1) create(link)
          const separator = part.slices.length ? 1 : 0
          let end = Math.min(row.text.length, start + blockLimit - part.size - separator)
          if (end < row.text.length && /[\uD800-\uDBFF]/.test(row.text[end - 1])) end--
          if (end === start) {
            create(link)
            continue
          }
          if (!part.slices.length && tableHeader && tableHeader !== row.table?.cells)
            part.header = tableHeader
          part.slices.push({ id: row.id, start, end })
          part.size += end - start + separator
          start = end
        }
      }
    }
    for (const [i, p] of parts.entries()) {
      chunks.push({
        ...p,
        id: parts.length === 1 ? section.id : section.id + '-' + String(i + 1).padStart(2, '0'),
        source: section.id,
        headings: section.headings,
        roles: section.roles,
        refs: uniq(p.slices.map((x) => x.id)),
      })
    }
  }
  return chunks
}

export function chooseChunks(index, requested, prior = []) {
  const selected = new Set(prior),
    skipped = []
  const byId = new Map(index.map((c) => [c.id, c]))
  const seen = new Set()
  for (const id of uniq(requested)) {
    const chunk = byId.get(id)
    if (!chunk || selected.has(id) || seen.has(chunk.link || id)) continue
    seen.add(chunk.link || id)
    const group = chunk.link ? index.filter((c) => c.link === chunk.link) : [chunk]
    if (selected.size + group.length > retrievalLimit) {
      skipped.push(chunk)
      continue
    }
    for (const c of group) selected.add(c.id)
  }
  return { ids: [...selected], skipped }
}

// A linked unit is indivisible at the transport boundary as well.
function* retrievalUnits(rows, index, ids) {
  const byId = new Map(rows.map((r) => [r.id, r]))
  const selected = new Set(ids)
  for (const chunk of index) {
    if (!selected.has(chunk.id)) continue
    const group = chunk.link ? index.filter((c) => c.link === chunk.link) : [chunk]
    if (group[0] !== chunk) continue
    const pieces = new Map()
    for (const c of group)
      for (const { id, start, end } of c.slices) {
        const r = byId.get(id)
        if (!pieces.has(id)) {
          const block = { id, section: c.id, text: '' }
          if (r.lot?.length) block.lot = r.lot
          if (!pieces.size && c.header) block.header = c.header
          else if (
            r.table?.header.length &&
            !r.table.isHeader &&
            !pieces.size &&
            r.table.header.every((x) => x.length < 100)
          )
            block.header = r.table.header
          if (r.continues && pieces.has(r.continues)) block.continues = r.continues
          pieces.set(id, block)
        }
        pieces.get(id).text += r.text.slice(start, end)
      }
    const content = [...pieces.values()]
    const cost =
      JSON.stringify(content).length +
      JSON.stringify(group.map(({ id, headings }) => ({ id, headings }))).length
    yield { chunk, cost, content, ids: group.map((c) => c.id) }
  }
}

// Preserve the original retrieval boundaries for saved two-round checkpoints.
export function retrieve(rows, index, ids) {
  const blocks = [],
    skipped = [],
    included = []
  let size = 0
  for (const { chunk, cost, content, ids: includedIds } of retrievalUnits(rows, index, ids)) {
    if (size + cost > 153000) {
      skipped.push(chunk)
      continue
    }
    blocks.push(...content)
    included.push(...includedIds)
    size += cost
  }
  return { blocks, skipped, included }
}

// Reserve space for the request envelope and instructions. Do not silently
// drop overflow or split the linked fragments of one rule between requests.
export function reportInputsFromChunks(rows, index, chunkIds) {
  const parts = []
  let size = 0
  for (const unit of retrievalUnits(rows, index, chunkIds)) {
    check(unit.cost <= 150000, '单条关联原文超过网关容量，无法完整提取 ' + unit.chunk.id)
    if (!parts.length || size + unit.cost > 150000) {
      parts.push({ blocks: [], included: [] })
      size = 0
    }
    parts.at(-1).blocks.push(...unit.content)
    parts.at(-1).included.push(...unit.ids)
    size += unit.cost
  }
  check(parts.length, '当前范围没有可读取的正文')
  return parts
}

export function reportInputs(rows, index, sections) {
  const sources = new Set(sections)
  const ids = index.filter((c) => sources.has(c.source)).map((c) => c.id)
  return reportInputsFromChunks(rows, index, ids)
}

// A retrieval round can exceed the model's output budget even when its input
// fits. Keep linked fragments together and preserve scoring table context.
export function reportParts(role, result, index) {
  const scoring = role === 'a3'
  const maxChars = scoring ? 16000 : 10000
  const maxRows = scoring ? 180 : 135
  const selected = new Set(result.included)
  const units = new Map()
  const bySection = new Map()
  for (const chunk of index) {
    if (!selected.has(chunk.id)) continue
    const key = (scoring && chunk.source) || chunk.link || chunk.id
    if (!units.has(key)) units.set(key, { included: [], blocks: [] })
    const unit = units.get(key)
    unit.included.push(chunk.id)
    bySection.set(chunk.id, unit)
  }
  for (const block of result.blocks) bySection.get(block.section).blocks.push(block)
  const parts = []
  let part,
    size = 0
  for (const unit of units.values()) {
    const chars = length(unit.blocks)
    if (!part || size + chars > maxChars || part.blocks.length + unit.blocks.length > maxRows) {
      part = { included: [], blocks: [] }
      parts.push(part)
      size = 0
    }
    part.blocks.push(...unit.blocks)
    part.included.push(...unit.included)
    size += chars
  }
  return parts
}
