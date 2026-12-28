import { check } from './source.js'
import { blocksForModel, groupRows, batchChars, batchRows } from './evidence.js'

// Prefer the closest specific heading. A generic child inherits its chapter's purpose.
const scoring = /评分|评标|评审|评选|评定办法|计分|赋分|分值|打分|得分|扣分|定标|比选办法|价格排序|合格制/
const purchase =
  /采购需求|采购要求|招标需求|项目需求|项目概况|项目背景|技术规格|技术参数|技术要求|服务要求|服务范围|服务内容|供货要求|采购内容|采购范围|采购项目概况|工作内容|设备参数|质量要求|项目要求|技术需求|商务需求|商务要求|商务条款|履约|交付|验收|付款|合同|投标文件组成|投标格式|清单|任务书|公告/
const shared =
  /资格|符合性|审查|无效|否决|废标|实质性|更正|修改公告|变更公告|补遗|澄清|报价|证明材料|投标人须知/
function targets(headings, rows) {
  const body = rows
    .filter((r) => !r.title)
    .map((r) => r.text)
    .join('\n')

  const title = headings.findLast((h) => shared.test(h) || scoring.test(h) || purchase.test(h)) || ''
  if (shared.test(title) || /更正为|改为|调整为|变更为|资格审查|符合性审查|投标无效/.test(body))
    return ['a2', 'a3']
  if (scoring.test(title) && /采购需求|采购要求|服务要求|技术要求/.test(title)) return ['a2', 'a3']
  if (scoring.test(title)) return ['a3']
  if (headings.slice(0, -1).some((h) => scoring.test(h) && !purchase.test(h))) return ['a3']
  const score = scoring.test(body) || /\d+(?:\.\d+)?\s*分(?!钟)|加分|满分/.test(body)
  const req =
    purchase.test(title) || /采购需求|交付期限|验收标准|合同履行|供应商须|投标人应|必须提供|须提交/.test(body)
  if (score && (req || /交付|验收|采购要求|服务要求|应提供|须提供|须按/.test(body))) return ['a2', 'a3']
  if (score) return ['a3']
  if (req || /服务|采购|供应商|交货|技术|付款|投标文件/.test(body)) return ['a2']
  if (/联系方式|联系信息|通讯录|版权声明|封面/.test(headings.at(-1) || '') && !rows.some((r) => r.signal))
    return []
  // Unclassified sections (including unheaded documents) must not disappear.
  return ['a2', 'a3']
}

export function headingIndex(rows, sourceSections = []) {
  const source = new Map(sourceSections.map((s) => [s.id, s]))
  const sections = []
  for (const row of rows) {
    if (row.reason) continue
    if (
      !sections.length ||
      row.title ||
      row.source !== sections.at(-1).id ||
      row.path !== sections.at(-1).rows[0].path
    )
      sections.push({
        id: row.source,
        headings: row.headings || source.get(row.source)?.path || (row.path ? row.path.split(' / ') : []),
        rows: [],
      })
    sections.at(-1).rows.push(row)
  }
  return sections.map(({ id, headings, rows }, i) => {
    const child = sections[i + 1]?.headings
    const container =
      rows.every((r) => r.title) &&
      child?.length > headings.length &&
      headings.every((h, j) => h === child[j])
    return { id, headings, refs: rows.map((r) => r.id), roles: container ? [] : targets(headings, rows) }
  })
}

// Route after lot filtering. Keep mixed sections and amendments; a table
// under an OCR-generated heading can be the only copy of the scoring rules.
export function reportSections(rows, sections, role) {
  const byId = new Map(rows.map((r) => [r.id, r]))
  const selected = []
  const visible = []
  const fallback = []
  for (const s of sections) {
    const content = s.refs.map((id) => byId.get(id)).filter(Boolean)
    if (!content.length || (!s.roles.length && content.every((r) => r.title))) continue
    visible.push(s.id)
    if (s.roles.includes(role)) fallback.push(s.id)
    const path = s.headings.join(' / ')
    const body = content.map((r) => r.text).join('\n')
    const both = /补遗|澄清|更正|变更公告|修改公告/.test(path) || /更正为|调整为|变更为/.test(body)
    const rules =
      /评分标准|评分准则|评审因素|评审要素|评分细则|技术分|满分|得\s*\d+(?:\.\d+)?\s*分(?!钟)/.test(body)
    const needs =
      /用户需求书|采购需求|采购要求|项目需求|技术要求|服务要求|供货要求|项目概况|项目基本信息/.test(path)
    if (role === 'a3') {
      const method = scoring.test(path) || /暗标|明标/.test(path)
      const evidence =
        /暗标|明标|评标方法|评审方法|综合评分法|最低评标价|评分项|分值|加分|扣分|合格制|评分依据|评分内容|评审标准|\d+(?:\.\d+)?\s*分(?!钟)/.test(
          body,
        )
      if (both || method || rules || evidence) selected.push(s.id)
    } else {
      const facts =
        /项目编号[：:]|项目名称[：:]|采购人[：:]|交付期限|验收标准|配送时间|配送要求|供应商须|服务期限|技术规格|服务范围/.test(
          body,
        )
      const procedure =
        /投标文件的编制|投标文件的递交|开标程序|评审程序|质疑处理|资格审查表|符合性审查表|声明函|格式自定|通用条款说明|评标办法附表|投标人资格|投标人须知|优惠政策|法定代表人证明|授权委托书/.test(
          path,
        )
      if (both || needs || facts || (s.roles.includes(role) && !procedure)) selected.push(s.id)
    }
  }
  // With no positive routing signal, have the role check the scoped text
  // instead of reporting an empty result from a heading heuristic.
  return selected.length ? selected : fallback.length ? fallback : visible
}

// Directory lookup is scoped before a model sees any heading or requests its text.
export function sectionCatalog(rows, sections) {
  const byId = new Map(rows.map((r) => [r.id, r]))
  return sections.flatMap(({ id, headings, refs }) => {
    const visible = refs.map((ref) => byId.get(ref)).filter(Boolean)
    if (!visible.length) return []
    // Preserve header hints for tables underneath OCR headings without exposing body rows.
    const columns = [
      ...new Set(
        visible
          .filter((r) => r.table?.isHeader)
          .flatMap((r) => r.table.header)
          .map((x) => x.replace(/<br[^>]*>|\s/g, ''))
          .filter((x) =>
            /^(?:序号|编号|分值|评审因素|评审要素|评分因素|评分项|评分内容|评分标准|评分准则|评分规则|评审标准|权重(?:[(（][%％][）)])?|技术要求|商务要求|实质性条款(?:具体内容)?|审查内容|资格要求|符合性要求|采购内容|品名|数量|规格|单位|交付|验收)$/.test(
              x,
            ),
          ),
      ),
    ].slice(0, 12)
    const body = visible.map((r) => r.text).join('\n')
    const path = headings.join(' / ')
    const signals = []
    if (
      columns.some((c) => /评分准则|评分标准|评审因素|评审要素|评分因素|评分内容/.test(c)) ||
      /综合评分法|评标方法[：:]|评分准则|技术部分.*75|评分细则/.test(body)
    )
      signals.push('评分表')
    if (/★|▲|实质性条款/.test(body + path)) signals.push('实质性★')
    if (/项目编号[：:]|项目名称[：:]|招标文件信息|采购人[：:]/.test(body + path)) signals.push('项目信息')
    if (/更正为|调整为|变更为|补遗|变更公告|修改公告/.test(body + path)) signals.push('更正补遗')
    if (/合同条款|合同范本|违约金|食品安全险|公众责任险|公共责任险|送货清单/.test(body + path))
      signals.push('履约交付')
    return [
      {
        id,
        headings,
        bodyBlocks: visible.filter((r) => !r.title).length,
        ...(columns.length ? { columns } : {}),
        ...(signals.length ? { signals } : {}),
      },
    ]
  })
}

// Validate AI-selected chunk IDs, expand linked groups, and add deterministic safety-net chunks.
export function supplementSelectedChunks(rows, chunks, sections, role, selectedIds = []) {
  const byId = new Map(chunks.map((c) => [c.id, c]))
  const rowById = new Map(rows.map((r) => [r.id, r]))
  const chosen = new Set()
  const supplemented = []
  const addChunk = (chunk, isSupplement = false) => {
    if (!chunk) return
    const group = chunk.link ? chunks.filter((c) => c.link === chunk.link) : [chunk]
    for (const c of group) {
      if (!chosen.has(c.id)) {
        chosen.add(c.id)
        if (isSupplement) supplemented.push(c.id)
      }
    }
  }
  for (const id of selectedIds) addChunk(byId.get(id), false)
  // Always include amendments and obvious critical anchors so AI selection cannot drop them.
  for (const chunk of chunks) {
    const content = chunk.refs.map((id) => rowById.get(id)).filter(Boolean)
    const path = chunk.headings.join(' / ')
    const body = content.map((r) => r.text).join('\n')
    const isAmendment = /补遗|澄清|更正|变更公告|修改公告/.test(path) || /更正为|调整为|变更为/.test(body)
    if (isAmendment) addChunk(chunk, true)
    if (role === 'a3') {
      const hasScoreTable =
        /评分准则|评分标准|评审因素|评审要素|评分因素|评分内容|评标方法[：:]/.test(body) &&
        /权重|分值|\d+(?:\.\d+)?\s*分(?!钟)/.test(body)
      if (hasScoreTable && !/履约考核|月度考核|季度考评/.test(path + body.slice(0, 120))) addChunk(chunk, true)
    } else if (role === 'a2') {
      if (/招标文件信息|项目基本信息/.test(path) && /项目编号[：:]|项目名称[：:]/.test(body))
        addChunk(chunk, true)
    }
  }
  // If AI returned empty and no safety anchor matched, fall back to deterministic routing.
  if (!chosen.size) {
    const fallbackSources = new Set(reportSections(rows, sections, role))
    for (const chunk of chunks) {
      if (fallbackSources.has(chunk.source)) addChunk(chunk, true)
    }
  }
  const ordered = chunks.filter((c) => chosen.has(c.id)).map((c) => c.id)
  return { ids: ordered, supplemented }
}

// The gateway limits the serialized user message to 160k characters. With an
// explicit selection, send paths once per section, not once per evidence row.
// Leave room for scope, correction context, and the output contract.
const contextLimit = 144000
function selectedBatches(rows, sections, selected) {
  const chosen = new Set(selected)
  const byId = new Map(rows.map((r) => [r.id, r]))
  const batches = []
  let batch = [],
    size = 0
  function flush() {
    if (batch.length) batches.push(batch)
    batch = []
    size = 0
  }
  for (const { id, headings, refs } of sections) {
    if (!chosen.has(id)) continue
    const overhead = JSON.stringify({ id, headings }).length + 1
    const content = refs.map((ref) => byId.get(ref)).filter(Boolean)
    const blocks = content.map((r) => ({
      id: r.id,
      section: id,
      text: r.text,
      ...(r.lot?.length ? { lot: r.lot } : {}),
      ...(r.continues ? { continues: r.continues } : {}),
    }))
    const lengths = blocks.map((b) => JSON.stringify(b).length + 1)
    if (size + overhead + lengths.reduce((a, b) => a + b, 0) > contextLimit) flush()
    for (const [i, block] of blocks.entries()) {
      const r = content[i]
      if (size + lengths[i] > contextLimit) flush()
      if (!i || !batch.length) size += overhead
      if (
        (!i || !batch.length || content[i - 1].table?.id !== r.table?.id) &&
        r.table?.header.length &&
        !r.table.isHeader
      ) {
        block.header = r.table.header
        size += JSON.stringify(block.header).length + 12
      }
      size += lengths[i]
      check(size < 155000, '单行或表头过长，无法在网关限制内完整读取')
      batch.push(block)
    }
  }
  flush()
  return batches
}

// Keep sections intact when packing a request. Split only oversized sections,
// retaining the heading path and column names on every fragment.
export function extractionBatches(rows, sections, role, selected) {
  if (!sections) return groupRows(blocksForModel(rows)) // resume pre-index checkpoints
  if (selected) return selectedBatches(rows, sections, selected)
  const byId = new Map(blocksForModel(rows).map((r) => [r.id, r]))
  const batches = []
  let batch = [],
    size = 0
  for (const section of sections) {
    if (!section.roles.includes(role)) continue
    const content = section.refs.map((id) => byId.get(id)).filter(Boolean)
    for (const part of groupRows(content)) {
      const length = part.reduce((n, r) => n + JSON.stringify(r).length, 0)
      if (batch.length && (size + length > batchChars || batch.length + part.length > batchRows)) {
        batches.push(batch)
        batch = []
        size = 0
      }
      batch.push(...part.map((r) => ({ ...r, section: section.id })))
      size += length
    }
  }
  if (batch.length) batches.push(batch)
  return batches
}
