import { chapters, fields, general, technicalTopics } from './report-fields.js'
import { scoreRows, readScore, sameName } from './score-table.js'
import { check } from './source.js'
import { htmlTableRows } from './evidence.js'

// Exact aliases only. Never classify by substring: a mixed or commercial group must stay distinct.
const labelKey = (s) =>
  s
    .trim()
    .replace(/^(?:第[一二三四五\d]+章|\d+[.、．])\s*/, '')
    .replace(/\s/g, '')
    .replaceAll('(', '（')
    .replaceAll(')', '）')
    .replaceAll('／', '/')
    .replace(/[：:]$/, '')
function aliases(names, alternatives) {
  const map = new Map()
  names.forEach((name, i) => {
    for (const label of [name, ...(alternatives[i] || [])]) map.set(labelKey(label), name)
  })
  return map
}
const modules = aliases(chapters, [
  ['项目基本情况', '基本信息', '项目信息', '项目画像'],
  ['整体服务需求', '总体服务需求', '项目整体需求'],
  ['分项技术细则', '分项服务要求', '分项技术要求', '技术及服务要求', '分项要求'],
  [
    '专业子类补充要求',
    '专业子类补充',
    '专业补充要求',
    '专业补充',
    '专业子类补充要求（食材配送）',
    '专业子类补充要求（供餐）',
  ],
  ['交付与验收', '交付物及验收', '交付物与验收标准'],
])
const profile = aliases(fields, [
  ['项目名'],
  ['采购编号'],
  ['采购人名称'],
  ['项目类别', '项目类型'],
  ['配送地点'],
  ['服务期', '服务期限', '服务周期'],
  ['供餐对象'],
  ['配送范围'],
  ['分包信息', '标包信息', '分标包信息'],
])
const topics = aliases(general, [
  ['背景与目标', '项目背景及目标'],
  ['实施要求', '整体实施要求'],
  ['服务边界', '禁止服务内容', '服务边界及禁止服务内容'],
])
const technical = aliases(['技术'], [['技术分', '技术评分', '技术标评分', '技术评分点', '技术评分点明细']])
const techTopicMap = aliases(technicalTopics, [
  ['人员配置', '人员要求', '岗位要求', '团队配置与岗位要求'],
  ['车辆与运输', '车辆运输要求', '冷链与运输要求', '配送车辆与运输要求'],
  ['配送时间', '配送时限与响应要求', '时间与响应时限', '配送时效与响应'],
  ['食品安全', '食品安全与检测要求', '食品安全保障', '食安与检测要求'],
  ['信息化管理', '信息化要求', '信息化与追溯要求'],
  ['质量控制', '质量与验收标准', '质量控制与验收', '品类质量与验收标准'],
  ['管理制度', '管理制度与考评', '制度与考核'],
  ['应急处理', '应急处理与投诉', '应急保障与投诉响应', '应急预案与投诉响应'],
])
const factorKeys = {
  原编号: ['原序号', '序号'],
  评审因素: ['原文评分项名称', '评分项名称', '评分因素', '评分项'],
  评审维度: ['评分维度'],
  是否暗标: ['暗标'],
  是否强制: ['是否强制要求', '强制要求', '是否强制/否决相关', '否决相关'],
  来源位置: ['来源', '出处', '表序号'],
}
const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

function normalizeLabel(obj, key, map, changes) {
  if (typeof obj[key] !== 'string') return
  const canonical = map.get(labelKey(obj[key]))
  if (canonical && canonical !== obj[key]) {
    obj[key] = canonical
    changes.add('分类或字段名称')
  }
}

function normalizeKeys(obj, keys, changes) {
  for (const [key, labels] of Object.entries(keys)) {
    const matches = labels.filter((label) => Object.hasOwn(obj, label))
    if (!Object.hasOwn(obj, key) && matches.length === 1) {
      obj[key] = obj[matches[0]]
      delete obj[matches[0]]
      changes.add('字段别名')
    }
  }
}

function arrayField(obj, key, changes) {
  if (typeof obj[key] === 'string' && obj[key].trim()) {
    obj[key] = [obj[key].trim()]
    changes.add('单值转数组')
  }
}

function normalizeScore(item, changes) {
  normalizeLabel(item, 'kind', technical, changes)
  for (const key of ['points', 'weight']) {
    const v = item[key]
    if (typeof v !== 'string') continue
    const s = v.trim()
    if (['未明确', 'null'].includes(s)) item[key] = null
    else if ((key === 'points' ? /^\d+(?:\.\d+)?\s*分?$/ : /^\d+(?:\.\d+)?\s*[%％]?$/).test(s))
      item[key] = parseFloat(s)
    else continue
    changes.add('分值或权重类型')
  }
  const d = item.details
  if (!object(d)) return
  normalizeKeys(d, factorKeys, changes)
  if (Number.isSafeInteger(d.原编号)) {
    d.原编号 = String(d.原编号)
    changes.add('序号类型')
  }
  for (const k of ['是否暗标', '是否强制'])
    if (typeof d[k] === 'boolean') {
      d[k] = d[k] ? '是' : '否'
      changes.add('布尔值格式')
    }
}

// The profile table already renders missing fields as 未明确. Only remove
// bare placeholders, never a claim, a citation, or a nested requirement.
function emptyProfile(item) {
  return (
    item?.kind === chapters[0] &&
    fields.includes(item.details?.字段) &&
    Object.keys(item.details).length === 1 &&
    typeof item.text === 'string' &&
    item.text.trim() === '未明确' &&
    Array.isArray(item.refs) &&
    !item.refs.length &&
    Object.keys(item).every(
      (k) =>
        ['kind', 'text', 'details', 'refs'].includes(k) ||
        (['subitems', 'replaces', 'units', 'doubts'].includes(k) &&
          Array.isArray(item[k]) &&
          !item[k].length),
    )
  )
}

// Resolve valid sections against the batch before subtracting cited IDs.
// Never turn an unknown ID into a silently empty exclusion.
function expandSections(data, out, changes) {
  if (!Array.isArray(out.excluded)) return
  for (const group of out.excluded) {
    if (!object(group) || !Object.hasOwn(group, 'sections')) continue
    const ids = group.sections
    check(
      Array.isArray(ids) && ids.length && !('refs' in group) && !('id' in group),
      '按章节排除时仅填写 sections 和 reason',
    )
    group.refs = [...new Set(ids)].flatMap((id) => {
      const blocks = data.blocks.filter((b) => b.section === id)
      check(typeof id === 'string' && blocks.length, '排除章节不在当前批次 ' + id)
      return blocks.map((b) => b.id)
    })
    delete group.sections
    changes.add('展开整章排除')
  }
}

// Run after schema validation and automatic continuation-row expansion.
// A real citation takes precedence over a broad exclusion, never vice versa.
export function reconcileExclusions(out, changes) {
  const cited = new Set([...out.items, ...(out.overview || [])].flatMap((item) => item.refs))
  let conflicts = 0
  out.excluded = out.excluded.filter(({ id }) => {
    if (!cited.has(id)) return true
    conflicts++
    return false
  })
  if (conflicts) {
    const warning = '已保留正文引用，移除重复排除的编号 ' + conflicts + ' 处'
    changes.add(warning)
    out.gaps.push(warning)
  }
}

function linkTableEvidence(data, items, changes) {
  if (!Array.isArray(items) || !data.blocks.some((b) => /^<table\b/i.test(b.text))) return
  const index = htmlTableRows(data.blocks)
  for (const item of items) {
    if (!Array.isArray(item?.refs) || typeof item.text !== 'string') continue
    const refs = new Set(item.refs)
    const addRow = (entry) => {
      for (const id of entry.refs) refs.add(id)
      if (entry.header) refs.add(entry.header)
    }
    for (const id of item.refs) {
      const row = index.get(id)
      if (!row) continue
      addRow(row)
      const total = item.text.match(/总分[为：:\s]*(\d+(?:\.\d+)?)\s*分/)
      if (total && row.totals.length === 1 && row.totals[0].points === total[1]) addRow(row.totals[0])
    }
    if (refs.size > item.refs.length) {
      item.refs = [...refs]
      changes.add('补全 HTML 表格同行依据')
    }
  }
}

const compactChars = (s) => String(s || '').replace(/[\s\p{P}★▲•·]/gu, '')
function bigramCoverage(source, target) {
  const a = compactChars(source),
    b = compactChars(target)
  if (a.length < 4 || b.length < 4) return 0
  let hits = 0
  const total = a.length - 1
  for (let i = 0; i < total; i++) if (b.includes(a.slice(i, i + 2))) hits++
  return hits / total
}

export function deduplicateTextAndSubitems(items, changes) {
  if (!Array.isArray(items)) return
  for (const item of items) {
    if (!object(item) || !Array.isArray(item.subitems) || !item.subitems.length) continue
    const subs = item.subitems.filter((s) => typeof s === 'string' && s.trim()).map((s) => s.trim())
    item.subitems = subs
    if (!subs.length) continue
    const text = typeof item.text === 'string' ? item.text.trim() : ''
    if (!text) continue
    if (subs.length === 1 && bigramCoverage(subs[0], text) >= 0.8) {
      item.subitems = []
      changes.add('移除重复子项')
      continue
    }
    if (
      subs.length >= 2 &&
      text.length >= 16 &&
      item.details?.要点 &&
      bigramCoverage(text, subs.join('')) >= 0.65
    ) {
      item.text = ''
      changes.add('去重正文与子项复读')
    }
  }
}

export function diagnoseReport(role, data, parsed, { parseRepaired = false, changes = new Set(), strictError = '', rowRetried = false } = {}) {
  const repairList = [...changes]
  const layers = {
    L1_json_syntax: parseRepaired ? ['JSON 围栏或语法经容错修复'] : [],
    L2_schema_type: repairList.filter((r) => /单值转数组|分值或权重类型|序号类型|布尔值格式|空辅助列表|总览转数组|字段别名|合并顶层疑问|移除空的顶层子项/.test(r)),
    L3_enum_chapter: repairList.filter((r) => /分类或字段名称|归入分项服务技术细则|归入项目整体服务需求|主题规范化/.test(r)),
    L4_evidence_ref: repairList.filter((r) => /无法定位的引用|重复排除|评分表头引用|补全 HTML 表格|排除非技术评分总览/.test(r)),
    L5_content_quality: repairList.filter((r) => /去重正文与子项复读|移除重复子项/.test(r)),
  }
  if (strictError) layers.L2_schema_type.push('严格校验偏差: ' + strictError.slice(0, 200))
  if (role === 'a2' && Array.isArray(parsed?.items)) {
    if ((data.blocks?.length || 0) > 100) {
      const ch5 = parsed.items.filter((x) => x.kind === chapters[4])
      if (ch5.length < 2) layers.L5_content_quality.push('交付物与验收条目偏少(' + ch5.length + ')')
    }
    const ch1Fields = new Set(parsed.items.filter((x) => x.kind === chapters[0]).map((x) => x.details?.字段))
    for (const reqField of ['项目名称', '项目编号', '采购人']) {
      if (!ch1Fields.has(reqField)) layers.L5_content_quality.push('缺少基本信息字段:' + reqField)
    }
  }
  if (role === 'a3' && Array.isArray(parsed?.items) && Array.isArray(parsed?.overview)) {
    const weights = parsed.items.map((x) => x.weight).filter((w) => Number.isFinite(w))
    const declared = parsed.overview
      .map((o) => String(o['技术分总分/权重'] || '').match(/(\d+(?:\.\d+)?)\s*[%％]?/))
      .filter(Boolean)
      .map((m) => Number(m[1]))
    if (weights.length && declared.length === 1) {
      const sum = Math.round(weights.reduce((a, b) => a + b, 0) * 100) / 100
      if (Math.abs(sum - declared[0]) > 0.01)
        layers.L5_content_quality.push(`技术权重合计(${sum})与总览声明(${declared[0]})不一致`)
    }
  }
  const issueCount = Object.values(layers).reduce((n, arr) => n + arr.length, 0)
  return {
    firstPassValid: !parseRepaired && !strictError && repairList.length === 0,
    driftLayers: layers,
    repairs: repairList,
    rowRetried,
    issueCount,
  }
}

// Normalize a copy, keeping the gateway response intact. All output must still pass the original schema.
export function repairReport(role, data, raw, changes) {
  if (!object(raw)) return raw
  const out = structuredClone(raw)
  if (data.task === 'selectSections') {
    normalizeKeys(out, { selected: ['selected_ids', 'sections', 'ids'] }, changes)
    arrayField(out, 'selected', changes)
    if (Object.hasOwn(out, 'keywords')) arrayField(out, 'keywords', changes)
    return out
  }
  if (!data.reportSchema) return out
  for (const key of ['moreSections', 'gaps', 'excluded']) {
    if (!Object.hasOwn(out, key)) {
      out[key] = []
      changes.add('空辅助列表')
    }
  }
  for (const key of ['moreSections', 'gaps']) arrayField(out, key, changes)
  if (role === 'a3') {
    normalizeKeys(out, { excludedNotes: ['excluded_notes', '剔除说明'] }, changes)
    if (Object.hasOwn(out, 'excludedNotes')) arrayField(out, 'excludedNotes', changes)
  }
  if (Array.isArray(out.doubts) && Array.isArray(out.gaps)) {
    out.gaps.push(...out.doubts)
    delete out.doubts
    changes.add('合并顶层疑问到信息缺口')
  }
  if (Array.isArray(out.units) && !out.units.length) {
    delete out.units
    changes.add('移除空的顶层子项')
  }
  if (role === 'a3' && object(out.overview)) {
    out.overview = [out.overview]
    changes.add('总览转数组')
  }
  for (const group of ['overview', 'excluded', 'items']) {
    if (!Array.isArray(out[group])) continue
    for (const item of out[group]) {
      if (!object(item)) continue
      arrayField(item, 'refs', changes)
      if (group !== 'items') continue
      if (role === 'a3') {
        normalizeScore(item, changes)
        continue
      }
      normalizeLabel(item, 'kind', modules, changes)
      const d = item.details
      if (!object(d)) continue
      if (item.kind === chapters[0]) normalizeLabel(d, '字段', profile, changes)
      if (item.kind === chapters[1]) normalizeLabel(d, '主题', topics, changes)
      if (item.kind === chapters[1] && technicalTopics.includes(d.主题?.trim?.()) && d.要点) {
        item.kind = chapters[2]
        changes.add('按明确技术主题归入分项服务技术细则')
      }
      if (item.kind === chapters[2] && typeof d.主题 === 'string') {
        const star = d.主题.includes('★') ? ' ★' : ''
        const cleanTopic = d.主题.replace(/[★▲]/g, '').trim()
        const generalTopic = topics.get(labelKey(cleanTopic))
        if (generalTopic) {
          item.kind = chapters[1]
          d.主题 = generalTopic
          changes.add('按整体服务主题归入项目整体服务需求')
        } else {
          const canonicalTopic = techTopicMap.get(labelKey(cleanTopic))
          if (canonicalTopic && canonicalTopic + star !== d.主题) {
            d.主题 = canonicalTopic + star
            changes.add('主题规范化')
          }
        }
      }
      if (item.kind === chapters[4])
        normalizeKeys(
          d,
          {
            '格式/份数': ['格式份数', '格式及份数', '格式／份数'],
            交付物名称: ['交付物'],
            提交节点: ['提交时间'],
            验收资料: ['验收材料'],
          },
          changes,
        )
    }
  }
  if (role === 'a2') {
    deduplicateTextAndSubitems(out.items, changes)
    if (Array.isArray(out.items) && out.items.some(emptyProfile)) {
      out.items = out.items.filter((item) => !emptyProfile(item))
      changes.add('移除无依据的未明确占位行')
    }
    linkTableEvidence(data, out.items, changes)
  }
  expandSections(data, out, changes)
  return out
}

// Only strip table context when actual rule rows remain. Unrecognized IDs
// must reach validation, even when the model omitted the text marker.
export function prepareScoreRows(data, raw, changes) {
  const headers = new Set()
  const index = scoreRows(data.blocks, headers)
  const overview = new Set(Array.isArray(raw?.overview) ? raw.overview.flatMap((o) => o?.refs || []) : [])
  for (const block of data.blocks) {
    if (
      overview.has(block.id) &&
      /^\|\d+\|+技术(?:部分|分|评分)?\|+\d+(?:\.\d+)?[%％]?\|$/.test(block.text.replace(/\s/g, ''))
    )
      headers.add(block.id)
  }
  if (!Array.isArray(raw?.items)) return index
  for (const item of raw.items) {
    if (!Array.isArray(item?.refs)) continue
    const refs = item.refs.filter((id) => !headers.has(id))
    if (!refs.length || !refs.every((id) => index.has(id)) || !refs.some((id) => index.get(id).rule)) continue
    if (refs.length !== item.refs.length) {
      item.refs = refs
      changes.add('评分表头引用')
    }
    if (item.text == null || item.text === '') {
      const table = readScore(index, item)
      const named = table.rows.filter((r) => r.name)
      if (table.complete && named.length === 1 && sameName(named[0].name, item.details?.评审因素)) {
        item.text = table.rule
        changes.add('按评分因素回填原文')
      }
    }
  }
  return index
}

// Only isolate row errors when both the row positions and their evidence are unambiguous.
export function rowRetry(input, raw, error, reason) {
  if (
    !error.issues?.length ||
    !Array.isArray(raw?.items) ||
    !error.issues.every(({ path }) => path[0] === 'items' && Number.isInteger(path[1]))
  )
    return
  const positions = [...new Set(error.issues.map(({ path }) => path[1]))]
  if (positions.length === raw.items.length) return
  const items = positions.map((i) => raw.items[i])
  const allowed = new Set(input.blocks.map((b) => b.id))
  if (
    !items.every(
      (row) => Array.isArray(row?.refs) && row.refs.length && row.refs.every((id) => allowed.has(id)),
    )
  )
    return
  const refs = new Set(items.flatMap((row) => row.refs))
  const blocks = input.blocks.filter((b) => refs.has(b.id))
  const sections = input.sections?.filter((s) => blocks.some((b) => b.section === s.id))
  const request = {
    role: input.role,
    lot: input.lot,
    scope: input.scope,
    reportSchema: input.reportSchema,
    blocks,
    sections,
    remaining: 0,
    repairItems: items,
    validationFeedback:
      '只修复 repairItems 中的条目，按原顺序返回 {"items":[...]}。保留每条的全部 refs，不增删、合并、调换条目，不重新生成报告。' +
      reason.slice(0, 700),
  }
  if (JSON.stringify(request).length > 159000) return
  return {
    request,
    positions,
    merge(patch) {
      check(Array.isArray(patch?.items) && patch.items.length === items.length, '局部修复条目数量不符')
      const merged = raw.items.slice()
      positions.forEach((position, i) => {
        const row = patch.items[i]
        check(JSON.stringify(row?.refs) === JSON.stringify(items[i].refs), '局部修复不得更换原文引用')
        merged[position] = row
      })
      return { ...raw, items: merged }
    },
  }
}
