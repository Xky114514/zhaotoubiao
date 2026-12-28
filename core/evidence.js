import { hash, check } from './source.js'

export { modules } from './requirement-kinds.js'
export const classes = [
  '公告与须知',
  '资格与符合性',
  '采购需求',
  '评标办法',
  '投标格式',
  '合同与附件',
  '更正',
  '待分类',
]
const roles = [
  /公告|须知|项目概况|采购人|项目编号|预算|最高限价/,
  /资格|符合性|无效|否决|实质性|废标/,
  /需求|技术|清单|规格|任务书|服务|配送|运维|交付|验收/,
  /评标|评分|评审|得分|扣分|分值|加分|最高\s*[\d.]+\s*分/,
  /投标文件(组成|格式)|投标格式|材料目录|文件夹/,
  /合同|附件|商务|违约|支付|付款/,
  /更正|变更公告|补遗|修订公告/,
]
const lotPattern =
  /(?:合同包|采购包|标包编号|包号|标段|标包)\s*[：:]?\s*([A-Za-z]|\d+|[一二三四五六七八九十]+)(?![A-Za-z\d])|(?:第\s*)?([A-Z]|\d+|[一二三四五六七八九十]+)\s*(?:标段|包)(?!括|含)/g
function lotsOf(text) {
  const names = []
  const clean = text.replace(/同一包|任一包|每一包|每一标段|同一标段/g, '')
  for (const m of clean.matchAll(lotPattern)) names.push((m[1] || m[2]).toUpperCase() + '包')
  for (const m of clean.matchAll(/(?:[A-Z]|d+)(?:s*[、，,和及]s*(?:[A-Z]|d+))+s*(?:标段|包)(?!括|含)/g)) {
    for (const id of m[0].match(/[A-Z]|d+/g)) names.push(id + '包')
  }
  return [...new Set(names)]
}
const priority = /无效|不得|必须|应当|须|★|▲|得分|扣分|附件|否决/
const mdTitle = /^(#{1,6})\s+(.+)/
export const uniq = (xs) => [...new Set(xs)]

// Pandoc can put each HTML cell, or each paragraph of a cell, on its own
// source line. Only join complete rows within one in-scope table.
export function htmlTableRows(rows) {
  const index = new Map()
  let table, cells
  for (const row of rows) {
    const { text, id } = row
    if (/^<table\b/i.test(text)) {
      table = { rows: [], totals: [] }
      cells = null
    } else if (!table) continue
    else if (/^<\/table>/i.test(text)) {
      for (const entry of table.rows) for (const ref of entry.refs) index.set(ref, entry)
      table = null
    } else if (/^<tr\b/i.test(text)) cells = []
    else if (cells && /^<\/tr>/i.test(text)) {
      const values = cells.map((c) => c.text.replace(/<[^>]+>/g, '').trim())
      const header = values.indexOf('分值')
      if (header !== -1) {
        table.scoreOffset = values.length - header
        table.header = cells[header].id
      }
      const entry = { refs: cells.filter((_, i) => values[i]).map((c) => c.id), totals: table.totals }
      const total = /^总分[：:]?$/.test(values[0])
      const numeric = values.filter((s) => /^\d+(?:\.\d+)?$/.test(s))
      if (total && numeric.length === 1) {
        entry.points = numeric[0]
        table.totals.push(entry)
      } else if (
        table.scoreOffset &&
        cells.every((c) => /^<t[hd]\b/i.test(c.text) && !/colspan/i.test(c.text))
      ) {
        // Rowspan removes leading cells on continuation rows. Only use the
        // score column when its right-hand neighbors are present.
        const value = values.at(-table.scoreOffset)
        if (/^\d+(?:\.\d+)?$/.test(value)) {
          entry.points = value
          entry.header = table.header
        }
      }
      table.rows.push(entry)
      cells = null
    } else if (cells) cells.push(row)
  }
  return index
}
export function evidenceIndex(markdown, sections) {
  const rows = [],
    pages = [],
    lots = new Set(),
    heads = [],
    scope = []
  const lines = markdown
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
  let page = null,
    section = 0,
    table,
    number = 0,
    base = [],
    formatDepth = 0
  const seen = new Map()
  for (const [i, raw] of lines.entries()) {
    const line = i + 1
    while (sections[section + 1]?.line <= line) section++
    const marker = raw.match(/<!--\s*第\s*(\d+)\s*页[^>]*-->/)
    if (marker) {
      page = +marker[1] || null
      pages.push({ page, line, count: 0 })
    }
    const text = raw
      .replace(/<!--.*?-->/g, '')
      .replace(/\*\*/g, '')
      .trim()
    if (!text || /^\|?[\s:|-]*--[\s:|-]*\|?$/.test(text)) continue
    if (/^=+$/.test(text) && rows.at(-1)?.title && rows.at(-1).line === line - 1) continue
    if (pages.length) pages.at(-1).count++
    const current = sections[section]
    const title =
        current.line === line && current.depth
          ? text.match(mdTitle) ||
            (current.ruleVersion !== 'structured-v2'
              ? [null, '#'.repeat(current.depth), current.title]
              : null)
          : null,
      depth = title?.[1].length
    const explicit = lotsOf(text)
    const all = /各包通用|适用于(全部|所有|各)包|全项目|公共条款|各包共用/.test(text)
    if (title) {
      heads.length = scope.length = depth - 1
      heads.push(title[2])
      scope.push(all ? [] : explicit.length ? explicit : null)
      if (depth <= formatDepth) formatDepth = 0
      if (roles[4].test(title[2])) formatDepth = depth
    }
    if (/^(?:包号|合同包|采购包|标包编号|标段)[：:]/.test(text) && explicit.length) base = explicit
    if (/^投标文件组成[：:]/.test(text)) formatDepth = heads.length || 1
    if (all && !title) base = []
    const lot = all ? [] : explicit.length ? explicit : scope.filter(Boolean).at(-1) || base
    for (const l of lot) lots.add(l)
    const isTable = text.startsWith('|') || (text.includes('|') && (table || lines[i + 1]?.includes('---')))
    if (!isTable) table = null
    const cells = isTable
      ? text
          .replace(/^\||\|$/g, '')
          .split(/(?<!\\)\|/)
          .map((x) => x.trim())
      : []
    const header =
      isTable &&
      (/^\s*\|?[\s:|_-]*--[\s:|_-]*\|?\s*$/.test(lines[i + 1] || '') ||
        (/^(序号|编号|项目名称|分项|评分因素|评审因素)$/.test(cells[0]) &&
          cells.length > 1 &&
          !cells.some((x) => /^\d/.test(x))))
    if (isTable && (!table || header)) table = { id: ++number, row: 0, head: header ? cells : [] }
    const position = table
      ? { id: table.id, row: ++table.row, header: table.head, isHeader: header, cells }
      : undefined
    const path = heads.filter(Boolean).join(' / ')
    const combined = path + ' ' + text
    const tags = classes.filter((_, idx) => roles[idx]?.test(combined))
    const item =
      formatDepth &&
      !title &&
      text.match(
        /^(?:[-*+]\s*)?(\d+(?:\.\d+){1,2}[、．.]?(?=\s|[^\d.])|[（(]?\d+[)）.、．]|[一二三四五六七八九十]+、)\s*(.+)$/,
      )
    const exclusions = /^目\s*录$/.test(title?.[2] || '')
      ? '目录标题'
      : /^[-—]\s*\d+\s*[-—]$/.test(text)
        ? '页脚'
        : ''
    const duplicate = hash([lot, path, text])
    const row = {
      id: 'B' + line,
      line,
      page,
      path,
      source: sections[section].id,
      raw,
      text,
      title: !!title,
      ...(title ? { headings: heads.filter(Boolean) } : {}),
      lot,
      table: position,
      tags: tags.length ? tags : ['待分类'],
      signal: priority.test(text),
      duplicate: seen.get(duplicate),
      reason: exclusions,
      format: item
        ? {
            number: item[1],
            title: item[2].replace(/[（(]格式自定[）)]/g, '').trim(),
            locked: /不得.{0,6}(增|变更|改)|固定格式/.test(item[2]),
          }
        : undefined,
    }
    if (
      position &&
      !position.isHeader &&
      /^\|\s*\|/.test(text) &&
      rows.at(-1)?.table?.id === position.id &&
      !rows.at(-1).table.isHeader &&
      !explicit.length
    ) {
      const prior = rows.at(-1)
      row.continues = prior.continues || prior.id
      row.lot = prior.lot
    }
    if (!seen.has(duplicate)) seen.set(duplicate, row.id)
    rows.push(row)
  }
  let cursor = 0
  for (const p of pages) {
    while (cursor < rows.length && rows[cursor].line < p.line) cursor++
    const pageRows = rows.slice(cursor, cursor + p.count)
    cursor += p.count
    p.status = !p.count
      ? '空白或仅含页标'
      : pageRows.every((r) => r.duplicate)
        ? '重复内容，保留定位'
        : pageRows.every((r) => r.reason)
          ? '仅目录或页脚'
          : '已扫描'
  }
  check(rows.length, '文件缺少有效正文')
  return { version: hash(markdown), rows, pages, lots: [...lots] }
}
export const batchChars = 9500,
  batchRows = 48
export function groupRows(rows, max = batchChars) {
  const groups = []
  let size = 0,
    items = []
  for (const r of rows) {
    const length = JSON.stringify(r).length
    if (
      items.length &&
      (size + length > max || items.length >= batchRows) &&
      (!r.continues || size + length > 60000)
    ) {
      groups.push(items)
      items = []
      size = 0
    }
    check(length < 145000, '单行内容过长，请按表格行或段落拆分后重新提交')
    items.push(r)
    size += length
  }
  if (items.length) groups.push(items)
  return groups
}
export function scopedRows(index, lot) {
  if (index.wholeDocument && lot === '全项目') return index.rows
  return index.rows.filter((r) => !r.lot.length || r.lot.includes(lot))
}
export function locate(rows, refs) {
  const map = new Map(rows.map((x) => [x.id, x]))
  check(refs?.length > 0, '原文依据不能为空')
  const hits = uniq(refs).map((id) => map.get(id))
  check(hits.every(Boolean), '证据不存在或超出本包范围')
  return hits
}
export function anchor(r) {
  return [
    r.path,
    r.page ? '第' + r.page + '页' : '',
    '第' + r.line + '行',
    r.table ? '表' + r.table.id + ' 第' + r.table.row + '行' : '',
  ]
    .filter(Boolean)
    .join(' · ')
}
export function blocksForModel(rows) {
  return rows.map(
    ({ id, path, text, lot, tags, table, signal, page, format, continues, join, duplicate }) => ({
      id,
      path,
      text,
      lot,
      tags,
      signal,
      page,
      continues,
      join,
      duplicate,
      table: table && { id: table.id, row: table.row, header: table.header, isHeader: table.isHeader },
      format,
    }),
  )
}
export function requiredItems(rows) {
  const seen = new Set(),
    out = []
  for (const r of rows) {
    if (!r.format) continue
    const number = r.format.number?.replace(/[.、．]$/, '')
    const ancestor = number?.includes('.') ? number.slice(0, number.lastIndexOf('.')) : null
    const parent = ancestor && out.find((n) => n.number?.replace(/[.、．]$/, '') === ancestor)?.ref
    const key = [parent, r.format.title].join('/')
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ ...r.format, ref: r.id, parent: parent || undefined })
  }
  return out
}
