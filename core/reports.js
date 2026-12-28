import { scoreRows, readScore, sameName } from './score-table.js'
import { chapters, fields, general, technicalTopics, delivery, overview, scoring } from './report-fields.js'

const unknown = '未明确'
const clean = (v) =>
  String(v ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .trim() || unknown
const cleanAllowEmpty = (v) =>
  String(v ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .trim()
const unique = (xs) => [...new Set(xs)]
const heading = (text, level = 1) => ({ kind: 'heading', text, level })
const table = (columns, widths, rows, bold = false) => ({ kind: 'table', columns, widths, rows, bold })
const row = (cells, refs = []) => ({ cells: cells.map(clean), refs })
const group = (items, style = 'bullet', label = '') => ({
  kind: 'group',
  label,
  style,
  items: items.map((x) => {
    const children = (x.subitems || []).map(cleanAllowEmpty).filter(Boolean)
    const itemLabel = cleanAllowEmpty(x.details?.要点)
    let body = cleanAllowEmpty(x.text)
    if (itemLabel && body) {
      const escaped = itemLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      body = body.replace(new RegExp('^' + escaped + '[：:]\\s*'), '')
    }
    return {
      label: itemLabel,
      text: body || (children.length ? '' : unknown),
      children,
      refs: x.refs || [],
    }
  }),
})
const profileMatchers = [
  /项目名称/,
  /项目编号|采购编号/,
  /采购人(?:名称)?/,
  /采购类别|项目类别/,
  /服务地点|配送地点/,
  /服务期限?\/?周期|服务期限?|交货期|交付期/,
  /服务对象|就餐人数/,
  /服务范围|采购清单/,
  /分标包|包号|标项信息/,
]
const topics = [
  [/应急|临时|投诉|补送|退换/, '应急处理与投诉响应'],
  [/人员|岗位|驾驶员/, '人员配置与岗位要求'],
  [/车辆|运输|冷藏|冷链|温度/, '车辆与运输要求'],
  [/时限|配送时间|\d[:：]\d|送达/, '配送时间与响应时限'],
  [/食品安全|检测|检疫/, '食品安全保障与检测要求'],
  [/溯源|平台|信息化/, '信息化管理要求'],
  [/验收|品类|质量/, '质量控制与验收标准'],
  [/考核|制度/, '管理制度与考核'],
]
// Historical snapshots and the offline extractor have flat records. Only map explicit facts.
function adapt(x) {
  if (chapters.includes(x.kind)) return x
  if (/资格|符合性|商务|价格/.test(x.kind) || /^(?:项目)?(?:最高限价|预算)/.test(x.text)) return null
  const n = profileMatchers.findIndex((re) => re.test(x.text.slice(0, 12)))
  if (n >= 0)
    return {
      ...x,
      kind: chapters[0],
      text:
        x.text
          .replace(/^[★▲]?服务期要求[：:]/, '')
          .replace(profileMatchers[n], '')
          .replace(/^[：:为\s]+/, '') || x.text,
      details: { 字段: fields[n] },
    }
  if (/背景|目标|禁止|转包|分包/.test(x.text))
    return { ...x, kind: chapters[1], details: { 主题: general[/禁止|转包|分包/.test(x.text) ? 2 : 0] } }
  if (/仓储|货源|渠道|保险/.test(x.text))
    return { ...x, kind: chapters[3], details: { 要点: x.text.match(/仓储|货源|渠道|保险/)[0] } }
  const topic = topics.find(([re]) => re.test(x.text))?.[1] || '服务要求'
  return { ...x, kind: chapters[2], details: { 主题: topic + (x.text.match(/[★▲]/)?.[0] || '') } }
}

function purchase(draft) {
  const current = draft.requirements.filter((x) => !x.superseded)
  const records = current.map(adapt).filter(Boolean)
  const section = (n) => records.filter((x) => x.kind === chapters[n])
  const title = (n) => heading(n + 1 + '. ' + chapters[n])
  const doc = [
    title(0),
    table(
      ['项目识别信息', '内容'],
      [17, 83],
      fields.map((field) => {
        const list = section(0).filter((x) => x.details.字段 === field)
        const values = unique(list.map((x) => x.text))
        if (!values.length && field === fields[8] && draft.lot && draft.lot !== '全项目')
          values.push(draft.lot)
        return row(
          [field, values.join('\n')],
          list.flatMap((x) => x.refs),
        )
      }),
      true,
    ),
    title(1),
  ]
  general.forEach((label, i) =>
    doc.push(
      group(
        section(1).filter((x) => x.details.主题 === label),
        i ? 'number' : 'plain',
        label,
      ),
    ),
  )
  doc.push(title(2))
  const baseTopic = (name) => String(name || '服务要求').replace(/\s*[★▲]+$/g, '').trim() || '服务要求'
  const ch3 = section(2)
  const rawTopics = unique(ch3.map((x) => baseTopic(x.details.主题)))
  const orderedTopics = [
    ...technicalTopics.filter((t) => rawTopics.includes(t)),
    ...rawTopics.filter((t) => !technicalTopics.includes(t)),
  ]
  orderedTopics.forEach((base, i) => {
    const list = ch3.filter((x) => baseTopic(x.details.主题) === base)
    const starred = list.some((x) => String(x.details.主题 || '').includes('★'))
    doc.push(heading('3.' + (i + 1) + ' ' + base + (starred ? ' ★' : ''), 2), group(list))
  })
  if (!orderedTopics.length) doc.push(group([]))
  doc.push(title(3), group(section(3)), title(4))
  const rows = section(4).map((x) =>
    row(
      delivery.map((k) => x.details[k]),
      x.refs,
    ),
  )
  for (const item of current.filter((x) => !draft.reportSchema && x.kind === chapters[2])) {
    const match = item.text.match(
      /(?:提交|提供|交付)(?:一次)?([^，。；]+?(?:证明|报告|记录|台账|清单|证书|承诺书))/,
    )
    if (match) rows.push(row([match[1], null, item.text, null, null], item.refs))
  }
  doc.push(table(delivery, [16, 16, 18, 28, 22], rows, true))
  return doc
}

function sourceLocation(x, rowMap) {
  const explicit = cleanAllowEmpty(x.details?.来源位置)
  if (explicit && explicit !== unknown) return explicit
  const first = (x.refs || []).map((id) => rowMap.get(id)).find(Boolean)
  if (!first) return unknown
  const sectionName = first.path ? first.path.split(' / ').at(-1) : ''
  const serial =
    x.details?.原编号 && x.details.原编号 !== unknown ? '序号 ' + x.details.原编号 : ''
  return [first.page ? '第 ' + first.page + ' 页' : '', sectionName, serial].filter(Boolean).join(' · ') || first.id
}

function extractOriginalScoreTables(rows) {
  if (!rows?.length) return []
  const byTable = new Map()
  for (const r of rows) {
    if (!r.table?.cells?.length) continue
    if (!byTable.has(r.table.id)) byTable.set(r.table.id, [])
    byTable.get(r.table.id).push(r)
  }
  const tables = [...byTable.values()]
  // Merge page-break continuation slices of the same scoring table when there is no heading switch.
  const merged = []
  for (const groupRows of tables) {
    const first = groupRows[0]
    const prev = merged.at(-1)
    const sameSection = prev && prev.at(-1).source === first.source && first.line - prev.at(-1).line <= 6
    const headerRow = groupRows[0].table.cells.join('')
    const isContinuation =
      sameSection &&
      (!/^(?:序号|评审步骤|标段基本信息)/.test(headerRow.replace(/<br[^>]*>|\s/g, '')) ||
        /评分准则|评分依据|商务部分|诚信情况/.test(headerRow))
    if (isContinuation) prev.push(...groupRows)
    else merged.push([...groupRows])
  }
  const isRealScoreTable = (tRows) => {
    if (tRows.length < 2) return false
    const path = tRows.map((r) => r.path || '').join(' ')
    if (/考核评分表|异常情况登记表|商务要求|实质性条款/.test(path)) return false
    const headText = tRows
      .slice(0, 6)
      .map((r) => r.text.replace(/<br[^>]*>|\s/g, ''))
      .join(' ')
    const hasNumericScoreHeader = /权重|分值|评分准则/.test(headText)
    if (!hasNumericScoreHeader && /资格性?审查|资格评审|符合性审查/.test(path)) return false
    if (/评审步骤/.test(headText) && !/评分准则|评分内容/.test(headText)) return false
    const hasFactorCol = /评审因素|评审要素|评分因素|评分项|评分内容/.test(headText)
    const hasScoreCol = /权重|分值|评分准则|评分标准|评分细则/.test(headText)
    return hasFactorCol && hasScoreCol
  }
  const valid = merged.filter(isRealScoreTable)
  if (!valid.length) return []
  const blocks = [
    heading('原件表格引用', 1),
    {
      kind: 'group',
      label: '',
      style: 'plain',
      items: [{ label: '', text: '以下引用原件表格，列名、单位、参数及适用条件以原表为准。', children: [], refs: [] }],
    },
  ]
  valid.forEach((tRows, idx) => {
    const colCount = Math.min(8, Math.max(2, ...tRows.map((r) => r.table.cells.length)))
    const pad = (cells) => {
      const out = cells.slice(0, colCount).map((c) => cleanAllowEmpty(c))
      while (out.length < colCount) out.push('')
      return out
    }
    const headerCells = pad(tRows[0].table.cells)
    const bodyRows = tRows.slice(1).map((r) => ({ cells: pad(r.table.cells), refs: [r.id] }))
    const baseWidth = Math.floor(100 / colCount)
    const widths = Array.from({ length: colCount }, (_, j) =>
      j === colCount - 1 ? 100 - baseWidth * (colCount - 1) : baseWidth,
    )
    const startPage = tRows.find((r) => r.page)?.page
    const label = startPage
      ? `${idx + 1}. 原件第 ${startPage} 页评分表`
      : `${idx + 1}. ${tRows[0].path?.split(' / ').at(-1) || '原件评分表'}`
    blocks.push(heading(label, 2), table(headerCells, widths, bodyRows, false))
  })
  return blocks
}

function scores(draft, rows = []) {
  const rowMap = new Map(rows.map((r) => [r.id, r]))
  const factors = draft.factors.filter((x) => !x.superseded && !/商务|报价|价格|资格|符合性/.test(x.kind))
  const empty =
    {
      明确不设置: '原文明示不设置评分。',
      引用附件缺失: '未找到原文引用的评分附件，请核对上传材料。',
      解析失败: '已找到评审表，未能提取有效的技术评分规则，请核对原表。',
      未涉及技术评分: '已识别的评审条款未涉及技术评分。',
    }[draft.scoringStatus] || '原文未找到技术评分细则，请核对评标办法或评分附件是否完整。'
  let summaries = (draft.overview || []).map((x) =>
    row(
      overview.map((k) => x[k]),
      x.refs,
    ),
  )
  if (!summaries.length) {
    summaries = unique(factors.map((x) => x.kind)).map((kind) => {
      const list = factors.filter((x) => x.kind === kind)
      const detail = (k) => unique(list.map((x) => x.details[k]).filter(Boolean)).join('\n')
      return row(
        [kind, detail('技术分总分/权重'), detail('技术合格线'), detail('是否分标包'), detail('匿名要求')],
        list.flatMap((x) => x.refs),
      )
    })
  }
  const cells = factors.map((x, i) => {
    const d = x.details
    const unit = [x.points != null ? x.points + ' 分' : '', x.weight != null ? x.weight + '%' : '']
      .filter(Boolean)
      .join(' / ')
    return row(
      [
        d.原编号 && d.原编号 !== unknown ? d.原编号 : i + 1,
        d.评审因素,
        unit,
        d.评审维度,
        x.text,
        d.是否暗标 || d.匿名要求,
        d.是否强制,
        sourceLocation(x, rowMap),
      ],
      x.refs,
    )
  })
  const doc = [
    heading('1. 技术评分总览'),
    { ...table(overview, [18, 17, 23, 15, 27], summaries), empty: factors.length ? unknown : empty },
    heading('2. 技术评分点明细'),
    { ...table(scoring, [5, 13, 9, 12, 36, 7, 9, 9], cells), empty },
  ]
  const notes = (draft.excludedNotes || [])
    .map((s) =>
      String(s || '')
        .replace(/商务标/g, '商务/资信类')
        .replace(/待核对|待核/g, '说明')
        .trim(),
    )
    .filter(Boolean)
  if (factors.length && (draft.lot || notes.length)) {
    doc.push(heading('3. 分标包/子项目评分'))
    const lotText =
      draft.lot && draft.lot !== '全项目'
        ? `本项目当前分析范围为 ${draft.lot}，上述技术评分点均适用于该标包。`
        : '本项目按整项目统一评审或仅设单一标包，上述技术评分点均适用于本项目。'
    doc.push({
      kind: 'group',
      label: '',
      style: 'plain',
      items: [{ label: '', text: lotText, children: [], refs: [] }],
    })
    if (notes.length) {
      doc.push({
        kind: 'group',
        label: '剔除说明',
        style: 'number',
        items: notes.map((text) => ({ label: '', text, children: [], refs: [] })),
      })
    }
  }
  if (factors.length && rows.length) doc.push(...extractOriginalScoreTables(rows))
  return doc
}

// Adapt earlier report versions for display only. Never mutate the stored source or model output.
function historical(draft, rows) {
  const requirements = []
  const basic = (i, text, refs) => {
    if (text) requirements.push({ kind: chapters[0], text, refs, details: { 字段: fields[i] } })
  }
  for (const r of rows) {
    const m = r.text.match(
      /^(项目名称|项目编号|采购人(?:名称)?|项目类型|采购类别|服务地点|服务期限|服务对象|服务范围|包号)[：:]\s*(.+)$/,
    )
    if (m) {
      const n = m[1] === '项目类型' ? 3 : profileMatchers.findIndex((re) => re.test(m[1]))
      if (n >= 0) basic(n, m[2], [r.id])
    }
  }
  for (const x of draft.requirements) {
    if (x.superseded) continue
    if (x.kind === '项目画像' && !x.edited) {
      for (const i of [2, 3, 4, 5, 6, 7, 8]) {
        if (!requirements.some((y) => y.details.字段 === fields[i])) basic(i, x.details[fields[i]], x.refs)
      }
      if (/采购范围[：:]|学校位于|项目背景|为保障|为保证/.test(x.text)) {
        const [body, scope] = x.text.split(/(?:本项目)?采购范围[：:]/)
        basic(7, scope?.trim(), x.refs)
        if (body) requirements.push({ ...x, kind: chapters[1], text: body, details: { 主题: general[0] } })
        const address = body.match(/(?:学校位于|服务地点[：:])([^，。]+)/)
        if (address) basic(4, address[1], x.refs)
        continue
      }
      if (x.text.startsWith('|')) continue
    }
    const entry = adapt(x)
    if (!entry) continue
    if (entry.kind === chapters[0] && !x.edited) {
      if (requirements.some((y) => y.details.字段 === entry.details.字段)) continue
      entry.text = entry.text.split(/；(?:预算|采购方式|最高限价)/)[0]
    }
    if (entry.kind === chapters[2] && !chapters.includes(x.kind)) {
      const parts = x.text.match(/^([★▲]?[^：:|。，；]{2,18})[：:](.+)$/s)
      if (parts) {
        entry.details.要点 = parts[1]
        entry.text = parts[2]
      }
    }
    requirements.push(entry)
  }
  const map = scoreRows(rows)
  const factors = draft.factors.map((f) => {
    if (f.edited) return f
    const table = readScore(map, f)
    if (
      !table?.complete ||
      !table.rows.some((r) => r.name) ||
      table.rows.some((r) => r.name && !sameName(r.name, f.details.评审因素))
    )
      return f
    return {
      ...f,
      text: table.rule,
      refs: table.refs,
      points:
        table.weight != null && table.weight === f.points && f.weight !== table.weight ? null : f.points,
      weight: table.weight ?? f.weight,
      details: {
        ...f.details,
        原编号: table.serial || f.details.原编号,
        评审维度: f.details.评审维度 || f.details.计分对象,
      },
    }
  })
  const summary = rows.filter(
    (r) =>
      r.table?.cells.some((cell) => /^技术(?:部分|分|评分)$/.test(cell)) &&
      r.table.header.some((h) => /权重.*[%％]/.test(h)) &&
      /^\d+(?:\.\d+)?$/.test(r.table.cells.at(-1)),
  )
  return {
    ...draft,
    requirements,
    factors,
    overview: draft.overview?.length
      ? draft.overview
      : summary.map((r) => ({
          评分章节名称: r.table.cells.find((c) => c.includes('技术')),
          '技术分总分/权重': r.table.cells.at(-1) + '%',
          refs: [r.id],
        })),
  }
}
export function buildReports(draft, available = ['requirements', 'scoring'], rows = []) {
  if (rows.length && !draft.reportSchema) draft = historical(draft, rows)
  const result = {}
  if (available.includes('requirements')) result.requirements = purchase(draft)
  if (available.includes('scoring')) result.scoring = scores(draft, rows)
  return result
}

const escapeText = (text) =>
  String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/([\\|*_\x60[\]])/g, '\\$1')
    .replace(/\r?\n/g, '<br>')
export function reportMarkdown(doc) {
  const line = (cells) => '| ' + cells.map(escapeText).join(' | ') + ' |'
  return (
    doc
      .map((block) => {
        if (block.kind === 'heading') return '#'.repeat(block.level) + ' ' + escapeText(block.text)
        if (block.kind === 'table') {
          const body = block.rows.map(({ cells }) => line(cells))
          if (!body.length)
            body.push(line([block.empty || unknown, ...block.columns.slice(1).map(() => unknown)]))
          return [line(block.columns), line(block.columns.map(() => '---')), ...body].join('\n')
        }
        const parts = block.label ? ['**' + escapeText(block.label) + '：**', ''] : []
        if (!block.items.length) parts.push(unknown)
        block.items.forEach((item, i) => {
          const prefix = block.style === 'number' ? i + 1 + '. ' : block.style === 'bullet' ? '- ' : ''
          const body = escapeText(item.text)
          const title = item.label ? '**' + escapeText(item.label) + '：**' + (body ? ' ' : '') : ''
          parts.push(prefix + title + body)
          for (const child of item.children) parts.push('    - ' + escapeText(child))
          if (!prefix) parts.push('')
        })
        return parts.join('\n')
      })
      .join('\n\n') + '\n'
  )
}
