import { buildReports, reportMarkdown } from './reports.js'
import { runCommercialAnalysis, extractAdmissionChecklist } from './commercial.js'
import { buildScoreStrategy } from './score-strategy.js'
import { extractBidComposition, buildComplianceSkeleton, enrichOutlineWithScoring } from './outline-pipeline.js'
import { chapters } from './report-fields.js'
import { reconcileScoreTables } from './score-table.js'
import {
  retrievalIndex,
  chooseChunks,
  retrieve,
  retrievalLimit,
  reportParts,
  reportInputs,
  reportInputsFromChunks,
} from './retrieval.js'
import {
  headingIndex,
  extractionBatches,
  sectionCatalog,
  reportSections,
  supplementSelectedChunks,
} from './heading-routing.js'
import { directoryBatches, mergePlans, uniqueByContent } from './tender-batches.js'
import { get, put, related, atomic, message } from './store.js'
import { check, uid, hash } from './source.js'
import { current, within, now } from './ledger.js'
import { evidenceIndex, scopedRows, requiredItems, uniq, modules } from './evidence.js'
import { roleCall, roleConfig, roleNames, rolePrompts, presentOutline, readRoleOutput } from './roles.js'
import { parseModelOutput } from './model.js'
import { verify, collect, finding, unresolved, consolidate } from './verify.js'

const controllers = new Map()
const active = (s) => ['running', 'queued'].includes(s)
const phases = {
  route: 'analyze',
  extract: 'analyze',
  associate: 'analyze',
  plan: 'outline',
  reports: 'analyze',
  audit: 'outline',
}
export const stageOf = (b) => phases[b.packs?.find((x) => x.state === 'running')?.phase] || 'analyze'
const stamp = () => new Date().toISOString()
const saveEvent = (b, type, extra = {}) => put('event', { project: b.id, run: b.run, type, ...extra }, true)
function requireState(test, error = '结果已更新，请刷新后核对') {
  if (!test) throw Object.assign(Error(error), { status: 409 })
}
export function newAnalysis(p, wholeDocument = true, analysisMode = 'tech') {
  put('project', { ...p, engine: 4 })
  const idx = evidenceIndex(p.markdown, p.sections)
  put('evidence', { id: p.id, wholeDocument: true, ...idx }, true)
  return { engine: 4, analysisMode, packs: [], phase: 'route', elapsed: 0 }
}
function statusOf(b) {
  if (b.phase === 'route' || b.packs.some((x) => x.state === 'running')) return 'running'
  if (b.packs.length && b.packs.every((x) => x.state === 'done')) return 'done'
  return (
    ['failed', 'blocked', 'pending', 'confirm'].find((s) => b.packs.some((x) => x.state === s)) || 'paused'
  )
}
const reportTypes = { a2: 'requirements', a3: 'scoring', commercial: 'commercial' }
function reportState(t) {
  const modes = t.modes || ['tech']
  const avail = new Set()
  const failed = new Set()
  if (t.draft) {
    avail.add('requirements')
    avail.add('scoring')
  }
  if (t.commercial) avail.add('commercial')
  if (t.commercialError) failed.add('commercial')
  const a = t.attempt && get('attempt', t.attempt)
  if (a) {
    for (const role of Object.keys(a.reportReady || {})) if (reportTypes[role]) avail.add(reportTypes[role])
    for (const role of Object.keys(a.reportErrors || {})) if (reportTypes[role]) failed.add(reportTypes[role])
  }
  return {
    modes,
    available: [...avail],
    failedReports: [...failed],
    ...(t.commercial?.verdict
      ? {
          commercialVerdict: {
            code: t.commercial.verdict.code,
            label: t.commercial.verdict.label,
            riskCount: t.commercial.metrics?.riskCount || 0,
          },
        }
      : {}),
  }
}
function reportData(t, rows, draft = t.draft) {
  if (draft) return { draft, reports: buildReports(draft, undefined, rows) }
  const { available } = reportState(t)
  const techAvailable = available.filter((x) => x === 'requirements' || x === 'scoring')
  if (!techAvailable.length && t.commercial) return { draft: null, reports: {} }
  check(techAvailable.length, '分析尚未完成')
  const a = get('attempt', t.attempt)
  const partial = prepare(rows, a, { a2: [], a3: [] })
  if (!a.reportReady?.a2) partial.requirements = []
  if (!a.reportReady?.a3) {
    partial.factors = []
    partial.overview = []
  }
  partial.lot = t.lot
  return { draft: partial, reports: buildReports(partial, techAvailable, rows) }
}
export function customerStatus(b) {
  const p = get('project', b.id)
  return {
    id: b.id,
    engine: 4,
    analysisMode: b.analysisMode || 'tech',
    filename: b.filename,
    ...(b.origin ? { origin: b.origin } : {}),
    status: b.status,
    paused: !!b.paused,
    stage: b.status === 'done' ? 'outline' : stageOf(b),
    seq: b.updated,
    offline: Object.keys(roleNames).some((k) => p.configs[k].provider === 'offline'),
    error:
      b.status === 'failed'
        ? /外部调用结果未知|连接失败/.test(b.error)
          ? '外部调用结果未知，请先核对网关记录再重试'
          : '执行中断，已保留进度，可重试或联系管理员。'
        : undefined,
    packs: b.packs.map((t) => ({
      lot: t.lot,
      state: t.state,
      phase: t.phase,
      revision: t.revision,
      confirmation: t.confirmation,
      progress: t.progress,
      previous: t.previous,
      ...reportState(t),
    })),
  }
}
function newAttempt(b, t, stage, role) {
  const p = get('project', b.id)
  const config = role ? roleConfig(role, p.configs) : { provider: 'program', model: 'heading-index' }
  const a = put(
    'attempt',
    {
      run: b.run,
      project: b.id,
      stage,
      lot: t.lot,
      mode: current().mode || 'production',
      started: now(),
      prior: t.active || {},
      pending: { stage, config, feedback: t.feedback },
      progress: [],
      cache: {},
      spans: {},
    },
    true,
  )
  t.attempt = a.id
  put('bid', b)
  put('project', { ...p, attempt: a.id, status: 'running', pid: process.pid, pending: { stage } })
  return a
}
function finish(b, t, a, output, input) {
  const { stage } = a
  const previous = t.active?.[stage]
  const version = put(
    'version',
    {
      run: b.run,
      project: b.id,
      stage,
      lot: t.lot,
      mode: 'workflow',
      attempt: a.id,
      started: a.started,
      config: a.pending.config,
      version:
        related('version', 'project', b.id).filter((x) => x.stage === stage && x.lot === t.lot).length + 1,
      parents: t.active || {},
      previous,
      calls: Object.values(a.cache).map((x) => x.call),
      input,
      output,
    },
    true,
  )
  put('attempt', { ...a, cache: {}, completed: version.id, finished: now() })
  t.active = { ...t.active, [stage]: version.id }
  t.attempt = null
  t.progress = null
  return version
}
const cacheValues = (a, role) =>
  Object.values(a.cache)
    .filter((x) => x.role === role && x.part >= 0)
    .sort((a, b) => a.part - b.part)
    .map((x) => x.output)
// An explicit retry or resume can reuse a complete response for this exact extraction.
function recoverResponse(a, role, data) {
  if (!data.blocks || !a.retryReports?.includes(role)) return
  a.retryReports = a.retryReports.filter((r) => r !== role)
  const attempts = related('call', 'run', a.run, { compact: true })
    .filter(
      (c) =>
        c.attempt === a.id &&
        c.role === role &&
        c.input?.part === data.part &&
        c.error?.startsWith('角色输出校验失败') &&
        c.input.reportSchema === 1,
    )
    .sort((x, y) => x.started.localeCompare(y.started))
  // An earlier response can be complete even if a subsequent repair regressed.
  for (const previous of attempts) {
    if (previous.invocation !== attempts.at(-1).invocation) continue
    const call = get('call', previous.id)
    const { role: priorRole, reportSchema, outputRules, validationFeedback, ...source } = call.input
    if (priorRole !== role || hash(source) !== hash(data) || !call.rawResponse || call.partialRetry) continue
    try {
      const { output } = parseModelOutput(JSON.parse(call.rawResponse), call.provider)
      const changes = new Set()
      const result = readRoleOutput(role, { ...data, reportSchema }, output, changes)
      return { output: result, call: { id: call.id, label: roleNames[role] }, repairs: [...changes] }
    } catch {
      // A truncated or still invalid response cannot substitute for a new call.
    }
  }
}
async function callPart(b, t, a, role, data, part, total, parentId) {
  const cfg = get('project', b.id).configs
  const selecting = part === -1 || data.task === 'selectSections'
  const key = hash([4, b.id, role, part, t.lot || '', data, roleConfig(role, cfg, selecting)])
  if (a.cache[key]) {
    saveEvent(b, '复用已成功的提取结果', { lot: t.lot, role, part, call: a.cache[key].call.id })
    return a.cache[key]
  }
  const start = Date.now()
  const span = {
    kind: 'agent',
    id: uid(),
    parentId,
    title:
      roleNames[role] +
      (selecting
        ? ' · AI 目录选章'
        : (data.round === 2 ? ' · 补充检索' : '') + (total > 1 ? ' · ' + (part + 1) + '/' + total : '')),
    started: stamp(),
    status: 'running',
    attributes: {
      包: t.lot,
      ...(selecting
        ? { 目录分片数: data.catalog?.length }
        : {
            批次: part + 1,
            ...(data.blocks ? { 章节数: data.sections?.length, 正文块: data.blocks.length } : {}),
          }),
    },
  }
  a.spans[span.id] = span
  put('attempt', a)
  try {
    const recovered = !selecting && recoverResponse(a, role, data)
    if (recovered) {
      span.kind = 'program'
      span.title += ' · 本地修复已保存响应'
      span.output = { 修复: recovered.repairs, 来源调用: recovered.call.id }
    }
    const res =
      recovered ||
      (await within({ attempt: a.id, span }, () =>
        roleCall(
          role,
          data,
          cfg,
          [t.lot, selecting ? 'AI 目录选章' : data.round === 2 ? '补充检索' : part + 1 + '/' + total]
            .filter(Boolean)
            .join(' · '),
        ),
      ))
    a.cache[key] = { role, part, output: res.output, call: res.call }
    if (
      !selecting &&
      reportTypes[role] &&
      part + 1 === total &&
      !(data.round === 1 && cacheValues(a, role).some((x) => x.moreSections.length))
    ) {
      a.reportReady ||= {}
      a.reportReady[role] = true
    }
    span.status = 'done'
    a.progress.push(span.title)
    return a.cache[key]
  } catch (e) {
    if (reportTypes[role] && !current().signal?.aborted) {
      a.reportErrors ||= {}
      a.reportErrors[role] = message(e)
    }
    span.status = 'failed'
    span.error = message(e)
    throw e
  } finally {
    span.ms = Date.now() - start
    put('attempt', a)
  }
}
function projectNumber(rows, req) {
  if (!req.some((x) => x.reportSchema) || req.some((x) => x.items.some((i) => i.details.字段 === '项目编号')))
    return req
  const found = new Map()
  for (const row of rows) {
    const code = row.text
      .replace(/<\/?u>/gi, '')
      .trim()
      .match(/^项目编号[：:]\s*([a-zA-Z0-9_-]{4,80})$/)?.[1]
    if (code && /\d/.test(code) && !found.has(code)) found.set(code, row)
  }
  if (found.size !== 1) return req
  const [[text, row]] = found
  const item = { kind: chapters[0], details: { 字段: '项目编号' }, text, refs: [row.id] }
  const result = readRoleOutput(
    'a2',
    { reportSchema: 1, blocks: [row] },
    {
      category: '未明确',
      industry: '未明确',
      items: [item],
      excluded: [],
      moreSections: [],
      gaps: [],
    },
  )
  return [...req, result]
}
function prepare(rows, a, batches) {
  const req = projectNumber(rows, cacheValues(a, 'a2')),
    rating = reconcileScoreTables(rows, cacheValues(a, 'a3'))
  const field = (cs, k) => uniq(cs.map((x) => x[k]).filter((x) => x && x !== '未明确')).join('、') || '未明确'
  const requirements = collect(rows, req, 'R'),
    factors = collect(rows, rating, 'F')
  const order = (item) => (item.refs.length ? Number(item.refs[0].slice(1)) : Infinity)
  factors.sort((a, b) => order(a) - order(b))
  const omitted = []
  for (const [role, cs] of [
    ['A2', req],
    ['A3', rating],
  ]) {
    const accounted = new Set(
      cs.flatMap((x) => [
        ...x.items.flatMap((y) => y.refs),
        ...(x.overview || []).flatMap((y) => y.refs),
        ...x.excluded.map((y) => y.id),
      ]),
    )
    const context = new Set(rows.filter((r) => r.title || r.table?.isHeader).map((r) => r.id))
    for (const batch of batches[role.toLowerCase()]) {
      const missing = batch.filter((r) => !accounted.has(r.id) && !r.reason && !context.has(r.id))
      if (missing.length)
        omitted.push(
          finding(
            '待核',
            role + ' 未说明 ' + missing.length + ' 个正文块去向',
            missing.map((r) => r.id),
          ),
        )
    }
  }
  return {
    requirements,
    factors,
    reportSchema: [...req, ...rating].some((x) => x.reportSchema === 1) ? 1 : undefined,
    overview: rating.flatMap((x) => x.overview || []),
    excludedNotes: uniq(rating.flatMap((x) => x.excludedNotes || [])),
    method: field(rating, 'method'),
    category: field(req, 'category'),
    industry: field(req, 'industry'),
    omitted,
    excluded: [req, rating].flatMap((chunks, i) =>
      chunks.flatMap((x) => x.excluded.map((e) => ({ ...e, role: i ? 'a3' : 'a2' }))),
    ),
  }
}
const summaryEvidence = (rows) => rows.map(({ id, text, path }) => ({ id, text, path }))
function directoryInput(rows, d, confirm) {
  const requirements = d.requirements.filter((x) => !x.superseded),
    factors = d.factors.filter((x) => !x.superseded)
  const required = requiredItems(rows)
  const refs = new Set(
    [...requirements, ...factors].flatMap((x) => x.refs).concat(required.map((x) => x.ref)),
  )
  return {
    lot: d.lot,
    classification: { category: d.category, industry: d.industry, method: d.method },
    confirmation: confirm,
    goal: '根据已生成的采购要求和评分标准编制技术标目录，保留招标文件指定的组成和顺序，仅细化技术响应章节，标注各章节的技术或其他属性。',
    requirements,
    factors,
    required,
    locked: rows.some((x) =>
      /不得.{0,6}(增加|新增|扩充|增设).{0,5}(标题|章节|目录)|不得更改目录/.test(x.text),
    ),
    links: [],
    issues: [],
    evidence: summaryEvidence(rows.filter((r) => refs.has(r.id))),
  }
}
function completeOutline(t) {
  t.active = { analyze: t.active.analyze, outline: t.active.outline }
  t.result = { ...t.active }
  t.phase = 'done'
  t.state = 'done'
  t.count = 0
  t.attempt = null
  t.part = 0
  t.progress = null
  delete t.feedback
  delete t.outlineLinks
}
async function oneStep(b) {
  const index = get('evidence', b.id)
  const t = b.phase === 'route' ? b : b.packs.find((x) => x.state === 'running')
  if (!t) return
  // Resume a legacy review checkpoint using the already generated outline.
  if (t.phase === 'audit') {
    if (t.attempt) put('attempt', { ...get('attempt', t.attempt), finished: now(), superseded: true })
    if (t.active.outline && get('version', t.active.outline).output.confirmation === t.confirmation)
      return completeOutline(t)
    t.attempt = null
    t.part = 0
    t.phase = 'plan'
  }
  const phase = t.phase
  const rows = (phase === 'route' ? index.rows : scopedRows(index, t.lot)).filter((r) => !r.reason)
  const a = t.attempt
    ? get('attempt', t.attempt)
    : newAttempt(b, t, phases[phase], phase === 'plan' ? 'plan' : phase === 'extract' ? 'a2' : null)
  const part = t.part || 0
  if (phase === 'route') {
    check(rows.length, '未找到可分析的正文')
    const start = Date.now(),
      id = uid()
    index.sections = headingIndex(rows, get('project', b.id).sections)
    const chunks = retrievalIndex(rows, index.sections)
    index.wholeDocument = true
    index.lots = ['全项目']
    a.spans[id] = {
      id,
      kind: 'program',
      title: 'A1 文档识别 · 完整目录索引',
      status: 'done',
      started: new Date(start).toISOString(),
      ms: Date.now() - start,
      output: { sections: index.sections.length, 索引块数: chunks.length },
    }
    // 记录并行的资格准入与投标组成骨架提取（不阻塞后续分析，无企业画像时供客户自查）
    const admStart = Date.now()
    const admission = extractAdmissionChecklist(rows)
    const composition = extractBidComposition(rows, requiredItems(rows))
    const admSpanId = uid()
    a.spans[admSpanId] = {
      id: admSpanId,
      kind: 'program',
      title: '并行前置 · 资格准入清单与投标组成骨架',
      status: 'done',
      started: new Date(admStart).toISOString(),
      ms: Date.now() - admStart,
      output: {
        准入条款数: admission.stats.total,
        实证证书类: admission.stats.certificateCount,
        承诺函类: admission.stats.commitmentCount,
        禁止红线: admission.stats.prohibitionCount,
        招标文件组成项: composition.items.length,
      },
    }
    t.part = 0
    put('evidence', index)
    b.phase = 'packages'
    const mode = b.analysisMode || 'tech'
    const packModes = mode === 'both' ? ['tech', 'commercial'] : [mode]
    b.packs = [
      {
        lot: '全项目',
        modes: [...packModes],
        state: 'running',
        phase: 'extract',
        revision: uid(),
        active: {},
      },
    ]
    const routing = finish(
      b,
      t,
      a,
      {
        lots: index.lots,
        sections: index.sections,
        chunks,
        pages: index.pages,
        coverage: index.rows.map((r) => ({
          id: r.id,
          lot: r.lot,
          tags: r.tags,
          reason: r.reason || r.routingReason,
        })),
      },
      { version: index.version },
    )
    b.routing = routing.id
    b.active = {}

    return
  }
  if (phase === 'extract') {
    const proj = get('project', b.id)
    const configs = proj.configs
    const packModes = t.modes || ['tech']
    const wantTech = packModes.includes('tech') && !t.draft
    const wantCommercial = packModes.includes('commercial') && !t.commercial && !a.reportErrors?.commercial
    a.reportReady ||= {}
    a.reportErrors ||= {}

    const runCommercialBranch = async (parentId = null) => {
      const span = {
        id: uid(),
        ...(parentId ? { parentId } : {}),
        kind: 'agent',
        title: `商务标分析（MCP 客户比对） · ${t.lot}`,
        started: stamp(),
        status: 'running',
        attributes: { 包: t.lot, 刷新MCP: !!t.refreshMcp },
      }
      a.spans[span.id] = span
      put('attempt', a)
      try {
        const res = await within({ attempt: a.id, span }, () =>
          runCommercialAnalysis({
            rows,
            sections: index.sections || proj.sections || [],
            lot: t.lot,
            tenant: b.tenant || 'default',
            profileSnapshot: b.profileSnapshot,
            configs,
            refreshMcp: !!t.refreshMcp,
            filename: b.origin?.file || b.filename,
          }),
        )
        t.commercial = res
        t.commercialError = null
        t.refreshMcp = false
        a.reportReady.commercial = true
        delete a.reportErrors.commercial
        span.status = 'done'
        span.output = {
          结论: res.verdict?.label,
          风险数: res.metrics?.riskCount,
          MCP状态: res.mcpStatus,
        }
        a.progress.push(span.title)
        return res
      } catch (e) {
        const msg = message(e)
        t.commercialError = msg
        a.reportErrors.commercial = msg
        span.status = 'failed'
        span.error = msg
        throw e
      } finally {
        span.ms = Date.now() - Date.parse(span.started)
        put('attempt', a)
      }
    }

    // 单独运行商务标分析（或对已完成技术标的项目增量补充/刷新商务标），完全不触碰 A2/A3 与技术标目录
    if (!wantTech && wantCommercial) {
      await runCommercialBranch()
      t.revision = uid()
      t.phase = t.result?.outline ? 'done' : 'check'
      t.state = t.result?.outline ? 'done' : 'confirm'
      t.waitingSince ||= stamp()
      put('attempt', { ...a, completed: t.active?.analyze || uid(), finished: now() })
      t.attempt = null
      t.progress = null
      return
    }
    if (!wantTech && !wantCommercial) {
      if (t.commercialError) throw Error(t.commercialError)
      t.phase = t.result?.outline ? 'done' : 'check'
      t.state = t.result?.outline ? 'done' : 'confirm'
      t.attempt = null
      return
    }

    const branches = ['a2', 'a3']
    const chunks = index.sections && retrievalIndex(rows, index.sections)
    const catalog =
      chunks &&
      sectionCatalog(rows, chunks).map((entry, i) => ({
        ...entry,
        chars: chunks[i].size,
        ...(chunks[i].link ? { group: chunks[i].link } : {}),
      }))
    const selectionEntries = Object.fromEntries(
      Object.values(a.cache)
        .filter((x) => x.part === -1)
        .map((x) => [x.role, x]),
    )
    const needSelect = chunks
      ? branches.filter(
          (role) =>
            configs[role].provider !== 'offline' &&
            !a.reportErrors[role] &&
            !a.reportReady[role] &&
            !selectionEntries[role],
        )
      : []
    if (needSelect.length) {
      const parent = uid()
      const limited = current().policy?.budget
      const parallel = !limited && needSelect.length > 1
      const span = (a.spans[parent] = {
        id: parent,
        kind: parallel ? 'parallel' : 'program',
        title: (parallel ? 'AI 并行目录选章' : 'AI 目录选章') + ' · ' + t.lot,
        status: 'running',
        started: stamp(),
      })
      const selectJobs = needSelect.map((role) => async () => {
        const selectData = {
          task: 'selectSections',
          sourceVersion: index.version,
          lot: t.lot || '项目',
          catalog,
        }
        const entry = await callPart(b, t, a, role, selectData, -1, 1, parent)
        const rawSelected = entry.output.selected || []
        const resolved = supplementSelectedChunks(rows, chunks, index.sections, role, rawSelected)
        entry.output = {
          ...entry.output,
          rawSelected,
          selected: resolved.ids,
          supplemented: resolved.supplemented,
          directSelection: true,
        }
        put('attempt', a)
      })
      const out = limited ? await sequential(selectJobs) : await Promise.allSettled(selectJobs.map((fn) => fn()))
      const failed = out.find((x) => x.status === 'rejected')
      span.status = failed ? 'failed' : 'done'
      span.ms = Date.now() - Date.parse(span.started)
      put('attempt', a)
      if (failed) throw failed.reason
      t.progress = '目录选章完成，开始并行提取'
      return
    }
    const choices = Object.fromEntries(
      Object.values(a.cache)
        .filter((x) => x.part === -1)
        .map((x) => [x.role, x.output.selected]),
    )
    const directSelected = Object.fromEntries(
      Object.values(a.cache)
        .filter((x) => x.part === -1 && x.output.directSelection)
        .map((x) => [x.role, true]),
    )
    const batches = {},
      retrieved = {},
      direct = {},
      warnings = []
    for (const role of branches) {
      if (a.reportErrors[role] && !choices[role]) {
        batches[role] = []
        continue
      }
      // Option 2: AI catalog selection -> deterministic chunk retrieval (no 25-chunk cap).
      // Also handles legacy attempts whose part -1 selection was empty.
      if (chunks && configs[role].provider !== 'offline' && (directSelected[role] || !choices[role]?.length)) {
        const selectedChunks = choices[role]?.length
          ? choices[role]
          : supplementSelectedChunks(rows, chunks, index.sections, role, []).ids
        const parts = reportInputsFromChunks(rows, chunks, selectedChunks)
        direct[role] =
          a.splitReports?.[role] && parts.length === 1 ? reportParts(role, parts[0], chunks) : parts
        choices[role] = direct[role].flatMap((p) => p.included)
        batches[role] = direct[role].map((p) => p.blocks)
        if (!cacheValues(a, role).length) delete a.reportReady[role]
        continue
      }
      if (!choices[role]) {
        if (chunks && configs[role].provider === 'offline') {
          const preferred = chunks.filter((c) => c.roles.includes(role)).map((c) => c.id)
          const selected = chooseChunks(chunks, preferred)
          choices[role] = selected.ids
          const keep = new Set(chunks.filter((c) => selected.ids.includes(c.id)).flatMap((c) => c.refs))
          batches[role] = extractionBatches(
            rows.filter((r) => keep.has(r.id)),
            index.sections,
            role,
          )
          if (selected.skipped.length)
            warnings.push(
              finding(
                '待核',
                role.toUpperCase() + ' 离线规则超过25块额度，部分索引未读',
                selected.skipped.map((c) => c.refs[0]),
              ),
            )
        } else batches[role] = extractionBatches(rows, index.sections, role)
        continue
      }
      const initial = chooseChunks(chunks, choices[role])
      const first = retrieve(rows, chunks, initial.ids)
      // Persist the layout choice. A pre-upgrade cache may contain an entire
      // round in one entry and must not be interpreted as a single small batch.
      const parts = (result) =>
        a.batched?.[role] ? reportParts(role, result, chunks) : result.blocks.length ? [result] : []
      const primary = parts(first)
      const done = cacheValues(a, role)
      const requested =
        done.length >= primary.length
          ? uniq(done.slice(0, primary.length).flatMap((x) => x.moreSections || []))
          : []
      const extra = chooseChunks(chunks, requested, first.included)
      const second = retrieve(
        rows,
        chunks,
        extra.ids.filter((id) => !first.included.includes(id)),
      )
      retrieved[role] = { firstCount: primary.length, parts: [...primary, ...parts(second)] }
      choices[role] = [...first.included, ...second.included]
      batches[role] = retrieved[role].parts.map((p) => p.blocks)
      for (const c of [...initial.skipped, ...extra.skipped, ...first.skipped, ...second.skipped])
        warnings.push(
          finding('待核', role.toUpperCase() + ' 本轮容量或累计25块额度不足，未读取完整索引 ' + c.id, c.refs),
        )
    }
    // A validated sibling can finish its own second round even if this branch failed.
    const nextPart = (role) => cacheValues(a, role).length
    const roles = branches.filter((role) => !a.reportErrors[role] && batches[role][nextPart(role)])
    for (const role of branches)
      if (!a.reportErrors[role] && !roles.includes(role)) a.reportReady[role] = true
    const total = Math.max(1, batches.a2.length, batches.a3.length)
    const parent = uid()
    const limited = current().policy?.budget
    const parallel = !limited && (roles.length + (wantCommercial ? 1 : 0)) > 1
    const span = (a.spans[parent] = {
      id: parent,
      kind: parallel ? 'parallel' : 'program',
      title: (parallel ? '并行提取' : roles.length > 1 ? '预算限制，顺序提取' : '按章节提取') + ' · ' + t.lot,
      status: 'running',
      started: stamp(),
    })
    const jobs = [
      ...roles.map((role) => () => {
      const part = nextPart(role)
      const groups = batches[role]
      const data = {
        sourceVersion: index.version,
        scope: '整份文件统一分析，保留适用范围原文，不拆分采购包。',
        lot: t.lot || '全项目',
        blocks: groups[part],
        part: part + 1,
        total: groups.length,
      }
      if (direct[role]) {
        data.singlePass = true
        const included = new Set(direct[role][part].included)
        data.sections = catalog
          .filter((c) => included.has(c.id))
          .map(({ id, headings }) => ({ id, headings }))
      } else if (retrieved[role]) {
        const { parts, firstCount } = retrieved[role]
        const current = parts[part]
        const used = new Set(choices[role])
        data.round = part < firstCount ? 1 : 2
        data.remaining = retrievalLimit - used.size
        data.sections = catalog.filter((c) => current.included.includes(c.id))
        if (a.batched?.[role] && parts.length > 1) {
          const prior = cacheValues(a, role).flatMap((x) => x.items)
          const context = {
            otherHeadings: uniq(
              catalog
                .filter((c) => used.has(c.id) && !current.included.includes(c.id))
                .map((c) => c.headings.at(-1)?.slice(0, 100)),
            ),
            extracted: uniq(
              prior
                .map(({ details: d }) => d.评审因素 || d.字段 || d.交付物名称 || d.主题 || d.要点)
                .filter(Boolean),
            )
              .slice(0, 60)
              .map((s) => String(s).slice(0, 70)),
          }
          if (JSON.stringify([data, context]).length < 157000) data.batchContext = context
        }
        if (data.round === 1 && data.remaining > 0) {
          data.available = catalog
            .filter((c) => !used.has(c.id))
            .map(({ id, headings, group }) => ({ id, headings, group }))
        }
        if (data.round === 2) {
          data.gaps = uniq(
            cacheValues(a, role)
              .slice(0, firstCount)
              .flatMap((x) => x.gaps || []),
          )
          data.remaining = 0
        }
        if (JSON.stringify(data).length > 158000 && data.available) {
          data.available = data.available.map(({ id, headings }) => [id, headings.at(-1)])
          if (JSON.stringify(data).length > 158000) {
            delete data.available
            data.remaining = 0
            data.notice = '目录和正文合计超出请求上限，请在 gaps 保留未解决问题。'
          }
        }
      } else if (index.sections) {
        const ids = new Set(data.blocks.map((r) => r.section))
        data.sections = index.sections
          .filter((s) => ids.has(s.id))
          .map(({ id, headings }) => ({ id, headings }))
      } else
        data.neighbors = [...(groups[part - 1]?.slice(-1) || []), ...(groups[part + 1]?.slice(0, 1) || [])]
      if (part && data.blocks.some((x) => x.tags?.includes('更正') || /改为|调整为|变更为/.test(x.text))) {
        const candidates = groups
          .slice(0, part)
          .flat()
          .filter((x) => /交付期|服务期|交货期|最高限价|预算/.test(x.text))
        if (JSON.stringify([data, candidates]).length < 158000) data.correctionContext = candidates
        else data.correctionContextMissing = true
      }

      return callPart(b, t, a, role, data, part, groups.length, parent).catch((error) => {
        // A full response exceeded the output budget. Never resend the same
        // request. Retain the other role and resume with smaller inputs.
        if (
          data.singlePass &&
          groups.length === 1 &&
          !a.splitReports?.[role] &&
          /模型输出达到长度上限/.test(error.message) &&
          reportParts(role, direct[role][0], chunks).length > 1
        ) {
          a.splitReports ||= {}
          a.splitReports[role] = true
          delete a.reportErrors[role]
          saveEvent(b, '模型输出超限，按章节分批提取', { lot: t.lot, role })
          return
        }
        throw error
      })
    }),
      ...(wantCommercial ? [() => runCommercialBranch(parent)] : []),
    ]
    const out = limited ? await sequential(jobs) : await Promise.allSettled(jobs.map((fn) => fn()))
    const failed = out.find((x) => x.status === 'rejected')
    span.status = failed ? 'failed' : 'done'
    span.ms = Date.now() - Date.parse(span.started)
    put('attempt', a)
    const techDone = branches.every((role) => a.reportReady[role] && !a.reportErrors[role])
    const needsMore = branches.some((role) => !a.reportErrors[role] && !a.reportReady[role])
    if (needsMore && !current().signal?.aborted) {
      t.progress = total > 1 || Object.keys(a.splitReports || {}).length ? '继续分批提取' : '补充检索'
      return
    }
    if (techDone && a.reportErrors.commercial && !a.reportErrors.a2 && !a.reportErrors.a3) {
      // 技术标已成功而商务标失败：先保存技术标成果，允许用户查看技术标并单独重试商务标
      t.draft = { ...prepare(rows, a, batches), selectedSections: choices, lot: t.lot }
    }
    if (failed) throw failed.reason
    if (Object.keys(a.reportErrors).length) throw Error(Object.values(a.reportErrors)[0])
    t.part = 0
    t.draft = { ...prepare(rows, a, batches), selectedSections: choices, lot: t.lot }
    for (const role of branches) {
      const outputs = cacheValues(a, role)
      const count = retrieved[role]?.firstCount ?? outputs.length
      const finalRound = outputs.length > count ? outputs.slice(count) : outputs
      const gaps = uniq(finalRound.flatMap((x) => x.gaps || []))
      if (gaps.length || outputs.some((x) => x.moreSections?.some((id) => !choices[role]?.includes(id))))
        warnings.push(
          finding(
            '待核',
            role.toUpperCase() + ' 仍有信息缺口：' + (gaps.join('、') || '未取得补充材料'),
            finalRound.flatMap((x) => x.items.flatMap((i) => i.refs)).slice(0, 3),
          ),
        )
    }
    t.draft.omitted.push(...warnings)
    t.phase = 'reports'
    return
  }
  // 'associate' only exists on checkpoints from older versions.
  if (phase === 'reports' || phase === 'associate') {
    const d = t.draft
    if (d.reportSchema) {
      d.checks = []
      d.scoringStatus = d.factors.length
        ? '已识别'
        : /不设.*评分/.test(d.method)
          ? '明确不设置'
          : '原文未找到'
    } else if (!part) {
      const start = Date.now()
      d.checks = [...d.omitted, ...verify(rows, d)]
      const id = uid()
      a.spans[id] = {
        id,
        kind: 'program',
        title: '原文、金额与计分核验',
        started: new Date(start).toISOString(),
        ms: Date.now() - start,
        status: 'done',
        output: d.checks,
      }
      put('attempt', a)
    }
    d.links = []
    delete d.deferLinks
    d.issues = consolidate(d.checks || [], d.issues)
    if (d.recheck) {
      d.resolved = uniqueByContent([
        ...(d.resolved || []),
        ...d.recheck.filter((x) => !d.issues.some((i) => i.id === x.id) && x.level !== '提示'),
      ])
      delete d.recheck
    }
    delete d.checks
    t.part = 0
    t.phase = 'check'
    t.revision = uid()
    // Keep the historical wire state for older clients. Diagnostics never gate a report.
    t.count = 0
    t.state = 'confirm'
    t.waitingSince = stamp()
    finish(b, t, a, d, { lot: t.lot, routing: b.routing, version: index.version })
    return
  }
  const snapshot = get('confirmation', t.confirmation)
  const payload = directoryInput(rows, snapshot.draft, t.confirmation)
  const parts = directoryBatches(payload)
  await callPart(b, t, a, 'plan', parts[part], part, parts.length)
  if (part + 1 < parts.length) {
    t.part = part + 1
    t.progress = t.part + '/' + parts.length
    return
  }
  const output = mergePlans(cacheValues(a, 'plan'))
  presentOutline(payload, output.nodes)

  // 强串行步骤 ①：先按招标文件《投标文件组成》锁死一级主大纲骨架与材料落点
  const s1Start = Date.now()
  const admission = extractAdmissionChecklist(rows)
  const composition = extractBidComposition(rows, payload.required)
  const skeleton = buildComplianceSkeleton({
    composition,
    admissionChecklist: admission.items,
    locked: payload.locked,
  })
  const s1Id = uid()
  a.spans[s1Id] = {
    id: s1Id,
    kind: 'program',
    title: '串行步骤① · 搭建合规标书主大纲与材料落点骨架',
    started: new Date(s1Start).toISOString(),
    ms: Date.now() - s1Start,
    status: 'done',
    output: {
      骨架来源: composition.source === 'tender_composition' ? '招标文件原版组成' : '标准投标组成',
      一级模块数: skeleton.roots.length,
      原文件锁定数: skeleton.lockedRootCount,
    },
  }

  // 强串行步骤 ②：在焊死的一级骨架下，对照全量评分表 + 采购需求逐项点对点拆解与应标要点挂载
  const s2Start = Date.now()
  const scoreStrategy = buildScoreStrategy({
    rows,
    factors: snapshot.draft.factors,
    overview: snapshot.draft.overview,
    requirements: snapshot.draft.requirements,
  })
  const complianceOutline = enrichOutlineWithScoring({
    skeleton,
    modelNodes: output.nodes,
    factors: snapshot.draft.factors,
    requirements: snapshot.draft.requirements,
    scoreStrategy,
  })
  const s2Id = uid()
  a.spans[s2Id] = {
    id: s2Id,
    parentId: s1Id,
    kind: 'program',
    title: '串行步骤② · 对照评分表点对点拆解与应标要点挂载',
    started: new Date(s2Start).toISOString(),
    ms: Date.now() - s2Start,
    status: 'done',
    output: {
      节点总数: complianceOutline.nodes.length,
      评分项覆盖: `${complianceOutline.coverageSummary.coveredFactors}/${complianceOutline.coverageSummary.totalFactors}`,
      漏项数: complianceOutline.coverageSummary.missingFactors.length,
    },
  }
  put('attempt', a)

  finish(
    b,
    t,
    a,
    { ...output, complianceOutline, confirmation: t.confirmation, direct: true },
    payload,
  )
  completeOutline(t)
}
async function sequential(jobs) {
  const result = []
  for (const fn of jobs) {
    try {
      result.push({ status: 'fulfilled', value: await fn() })
    } catch (reason) {
      result.push({ status: 'rejected', reason })
      break
    }
  }
  return result
}

function persist(b, t, enqueue = false) {
  b.status = b.paused ? 'paused' : statusOf(b)
  if (enqueue && b.status === 'running') b.status = 'queued'
  const p = get('project', b.id)
  const working = b.packs.find((x) => x.state === 'running')
  const latest = t && t !== b ? t : working
  const pending = active(b.status) ? { stage: stageOf(b) } : null
  put('project', {
    ...p,
    engine: 4,
    active: latest?.active || p.active || {},
    attempt: working?.attempt || b.attempt || null,
    pending,
    pid: process.pid,
    status: b.status === 'running' ? 'checkpoint' : b.status,
    error: b.error || null,
  })
  return put('bid', b)
}
export async function advanceAnalysis(b, slice = true) {
  if (b.paused) return b
  const controller = new AbortController()
  controllers.set(b.id, controller)
  try {
    return await within({ signal: controller.signal }, () => runSteps(b, slice, controller.signal))
  } finally {
    if (controllers.get(b.id) === controller) controllers.delete(b.id)
  }
}
async function runSteps(b, slice, signal) {
  do {
    const start = Date.now(),
      p = get('project', b.id)
    const t = b.phase === 'route' ? b : b.packs.find((x) => x.state === 'running')
    if (!t) break
    try {
      await within(
        {
          run: b.run,
          mode: current().mode === 'eval' ? 'eval' : b.tenant === 'admin:trial' ? 'manual' : 'production',
          project: b.id,
          policy: p.policy,
          started: new Date(start - b.elapsed).toISOString(),
        },
        () => oneStep(b),
      )
      t.error = null
      t.resume = null
    } catch (e) {
      if (signal.aborted) {
        b.elapsed += Date.now() - start
        b.paused = true
        return persist(b, t)
      }
      const reason = message(e)
      t.error = reason
      if (t.attempt) {
        const a = get('attempt', t.attempt)
        put('attempt', { ...a, errors: [...(a.errors || []), { at: now(), message: reason }] })
      }
      saveEvent(b, '分析中断', { lot: t.lot, error: reason })
      if (t === b) {
        b.elapsed += Date.now() - start
        b.status = 'failed'
        put('project', {
          ...p,
          status: 'failed',
          error: reason,
          attempt: b.attempt,
          pending: { stage: 'analyze' },
        })
        return put('bid', b)
      }
      t.resume = t.phase
      t.state = 'failed'
    }
    b.elapsed += Date.now() - start
    b.error = b.packs.find((x) => x.state === 'failed')?.error || null
    // Merge independent package edits that completed while a model was in flight.
    const fresh = get('bid', b.id)
    if ((signal.aborted || fresh.paused) && statusOf(b) === 'running') b.paused = true
    if (t !== b) b.packs = b.packs.map((x) => (x === t ? x : fresh.packs.find((y) => y.lot === x.lot) || x))
    b = atomic(() => persist(b, t))
  } while (!slice && b.status === 'running')
  return b
}
const fieldSet = new Set([
  'kind',
  'text',
  'points',
  'weight',
  'base',
  'cap',
  'details',
  'units',
  'refs',
  'ranges',
])
function editItem(d, body, rows) {
  const item = [...d.requirements, ...d.factors].find((x) => x.id === body.item)
  check(item, '记录不存在')
  const { changes } = body
  if (item.id.startsWith('R') && changes?.kind)
    check(chapters.includes(changes.kind) || modules.includes(changes.kind), '无效采购模块')
  check(changes && typeof changes === 'object', '缺少修改')
  for (const [k, v] of Object.entries(changes)) {
    check(fieldSet.has(k), '不能修改原文或编号')
    if (['kind', 'text'].includes(k))
      check(typeof v === 'string' && v.trim() && v.length <= 5000, '请填写有效内容')
    else if (['points', 'weight', 'base', 'cap'].includes(k))
      check(v === null || Number.isFinite(v), '分值无效')
    else if (k === 'details')
      check(
        v &&
          !Array.isArray(v) &&
          typeof v === 'object' &&
          Object.values(v).every((x) => typeof x === 'string' && x.length < 4001),
        '明细无效',
      )
    else if (k === 'ranges')
      check(
        Array.isArray(v) &&
          v.every(
            (r) =>
              [r.min, r.max].every((n) => Number.isFinite(n) || n === null) &&
              Number.isFinite(r.score) &&
              typeof r.left === 'boolean' &&
              typeof r.right === 'boolean',
          ),
        '区间无效',
      )
    else check(Array.isArray(v) && v.every((x) => typeof x === 'string' && x.length < 5001), '字段无效')
    if (k === 'refs') {
      check(new Set(v).size === v.length, '依据重复')
      check(v.length && v.every((id) => rows.some((r) => r.id === id)), '证据无效')
      const first = rows.find((r) => r.id === v[0])
      item.quote = first.raw
      item.source = first.source
    }
    item[k] = v
  }
  item.edited = true
}
function affectedBy(b, t, item, index) {
  if (!item.refs.every((id) => index.rows.some((x) => x.id === id && !x.lot.length))) return []
  const family = item.id.startsWith('F') ? 'factors' : 'requirements'
  const targets = []
  for (const pack of b.packs) {
    if (!pack.draft || pack.lot === t.lot) continue
    const same = pack.draft[family].filter(
      (r) => r.kind === item.kind && r.refs.join() === item.refs.join() && r.text === item.text,
    )
    if (same.length === 1) targets.push({ lot: pack.lot, item: same[0].id, revision: pack.revision })
  }
  return targets
}
function revise(b, t, body, index) {
  const { lot, revision } = t
  const before = structuredClone(t.draft)
  if (body.classification) {
    const { category, industry, method } = body.classification
    for (const value of [category, industry, method])
      check(typeof value === 'string' && value.trim() && value.length <= 120, '分类无效')
    Object.assign(t.draft, { category, industry, method })
  } else if (body.edits !== undefined) {
    check(
      !body.shared &&
        !body.item &&
        Array.isArray(body.edits) &&
        body.edits.length > 0 &&
        body.edits.length <= before.requirements.length + before.factors.length,
      '请选择要保存的条款',
    )
    const seen = new Set()
    const rows = scopedRows(index, lot)
    for (const edit of body.edits) {
      check(
        edit?.item && !seen.has(edit.item) && edit.changes && Object.keys(edit.changes).length,
        '条款无效或重复',
      )
      seen.add(edit.item)
      editItem(t.draft, edit, rows)
    }
  } else editItem(t.draft, body, scopedRows(index, lot))
  put(
    'revision',
    {
      project: b.id,
      lot,
      who: b.tenant,
      revision,
      before,
      item: body.item,
      changes: body.edits || body.changes || body.classification,
    },
    true,
  )
  t.previous = t.confirmation || t.previous
  t.confirmation = null
  t.feedback = null
  t.rounds = 0
  t.phase = 'reports'
  t.state = 'running'
  t.part = 0
  t.attempt = null
  t.draft.reviewIssues = []
  t.draft.recheck = before.issues
  t.draft.issues = []
  t.revision = uid()
  t.active = { analyze: t.active.analyze }
}
// Only an unfinished extraction using the old built-in prompts is eligible.
// Keep original attempts and their frozen requests as historical evidence.
function upgradeOldExtraction(b, index) {
  if (b.release !== 'default' || b.packs.length !== 1) return
  const t = b.packs[0]
  if (t.phase !== 'extract' || t.draft || t.confirmation || !t.attempt) return
  const project = get('project', b.id)
  const { configs } = project
  if (
    configs.a2.provider === 'offline' ||
    configs.a3.provider === 'offline' ||
    !(
      (configs.a2.template?.startsWith('按 sections 的多级标题理解') &&
        configs.a3.template?.startsWith('按 sections 的多级标题理解')) ||
      (configs.a2.template?.startsWith('【采购要求 · 食材配送行业提取指标】') &&
        configs.a3.template?.startsWith('【评分标准 · 食材配送行业技术评分指标】'))
    )
  )
    return
  const prior = get('attempt', t.attempt)
  put('attempt', { ...prior, finished: now(), superseded: true })
  for (const role of ['a2', 'a3']) configs[role].template = rolePrompts[role]
  put('project', { ...project, configs, attempt: null })
  index.sections = headingIndex(
    index.rows.filter((r) => !r.reason),
    project.sections,
  )
  put('evidence', index)
  saveEvent(b, '旧版提取已归档，按完整目录重新选章', { attempt: t.attempt, lot: t.lot })
  t.attempt = null
  t.progress = null
  t.part = 0
}
export function customerAction(b, body) {
  const { action, lot, revision } = body
  const who = b.tenant
  const index = get('evidence', b.id)
  const t = b.packs.find((t) => t.lot === lot)
  const rows = t ? scopedRows(index, lot) : []
  const respond = (value) => ({ value, changed: false })
  if (action === 'pause' || action === 'resume') {
    const pause = action === 'pause'
    if (pause && b.paused) return respond(customerStatus(b))
    requireState(pause ? active(b.status) : b.paused && !controllers.has(b.id))
    if (!pause) {
      upgradeOldExtraction(b, index)
      for (const pack of b.packs) {
        if (pack.state !== 'running' || pack.phase !== 'extract' || !pack.attempt) continue
        const a = get('attempt', pack.attempt)
        a.retryReports = Object.keys(reportTypes).filter((role) => !a.reportReady?.[role])
        put('attempt', a)
      }
    }
    b.paused = pause
    if (pause) controllers.get(b.id)?.abort(Error('客户已中断运行'))
    const next = persist(b, null, !pause)
    put('audit', { who, action, target: b.id, allowed: true }, true)
    saveEvent(b, pause ? '客户中断运行' : '客户继续运行', { who })
    return { value: customerStatus(next), changed: true }
  }
  if (action === 'selectPackages') {
    return respond(customerStatus(b))
  } else if (!t) {
    check(action === 'retry' && b.phase === 'route' && b.status === 'failed', '请选择采购包')
    b.error = null
  } else if (action === 'analysis') {
    const snapshot = body.confirmation && get('confirmation', body.confirmation)
    if (snapshot) check(snapshot.project === b.id && snapshot.lot === lot, '确认版本不属于该包')
    const { draft: title, reports } = reportData(t, rows, snapshot?.draft || t.draft)
    const prior = snapshot
      ? related('version', 'project', b.id).filter(
          (v) => v.lot === lot && v.output.confirmation === snapshot.id,
        )
      : []
    const direct = prior.find((v) => v.stage === 'outline' && (v.output.direct || v.id === t.result?.outline))
    const review = snapshot
      ? !direct && prior.find((v) => v.stage === 'review')
      : t.active.review && get('version', t.active.review)
    const result = snapshot
      ? direct?.output ||
        (review?.output.passed && prior.find((v) => v.id === review.parents.outline)?.output)
      : t.result && get('version', t.result.outline).output
    const impact =
      !title || snapshot || b.packs.length === 1
        ? {}
        : Object.fromEntries(
            [...title.requirements, ...title.factors].map((x) => [x.id, affectedBy(b, t, x, index)]),
          )
    const admission = extractAdmissionChecklist(rows)
    const composition = extractBidComposition(rows, requiredItems(rows))
    const scoreStrategy = buildScoreStrategy({
      rows,
      factors: title?.factors || [],
      overview: title?.overview || [],
      requirements: title?.requirements || [],
    })
    const activeOutline = result && result.confirmation === (snapshot?.id || t.confirmation) ? result : null
    // 兼容历史已生成的目录版本：若旧版本尚未持久化 complianceOutline，实时串行补算一份（不改原 nodes）
    const complianceOutline =
      activeOutline?.complianceOutline ||
      (activeOutline && title
        ? enrichOutlineWithScoring({
            skeleton: buildComplianceSkeleton({
              composition,
              admissionChecklist: admission.items,
              locked: false,
            }),
            modelNodes: activeOutline.nodes || [],
            factors: title.factors || [],
            requirements: title.requirements || [],
            scoreStrategy,
          })
        : null)
    return respond({
      draft: title,
      reports,
      modes: t.modes || ['tech'],
      commercial: t.commercial || null,
      commercialError: t.commercialError || null,
      admission,
      composition,
      scoreStrategy,
      impact,
      revision: t.revision,
      confirmation: snapshot?.id || t.confirmation,
      nodes: activeOutline ? activeOutline.nodes : null,
      complianceOutline,
      history: related('confirmation', 'project', b.id)
        .filter((r) => r.lot === lot)
        .map(({ id, updated }) => ({ id, updated })),
      review: review?.output || null,
      coverage: { blocks: rows.length, pages: index.pages.length },
    })
  } else if (action === 'source') {
    const r = rows.find((x) => x.id === body.ref)
    check(r, '原文不存在')
    return respond({ row: r, context: rows.filter((x) => Math.abs(x.line - r.line) <= 2) })
  } else if (action === 'export') {
    check(['requirements', 'scoring'].includes(body.type), '导出格式不支持')
    const record = body.confirmation && get('confirmation', body.confirmation)
    if (record)
      check(record.project === b.id && record.lot === lot && record.version === index.version, '确认记录无效')
    const doc = reportData(t, rows, record?.draft || t.draft).reports[body.type]
    check(doc, '报告尚未生成')
    return respond({ markdown: reportMarkdown(doc), confirmation: record?.id || t.confirmation })
  } else {
    const generate = action === 'generateOutline' || action === 'confirm'
    if (generate && t.confirmation && get('confirmation', t.confirmation).revision === revision)
      return respond(customerStatus(b))
    requireState(!active(t.state) && revision === t.revision)
    if (action === 'runCommercial') {
      requireState(!active(t.state))
      t.modes = uniq([...(t.modes || ['tech']), 'commercial'])
      t.commercial = null
      t.commercialError = null
      t.refreshMcp = !!body.refreshMcp
      t.phase = 'extract'
      t.state = 'running'
      t.attempt = null
      t.error = null
    } else if (action === 'runTechnical') {
      requireState(!active(t.state) && !t.draft)
      t.modes = uniq([...(t.modes || ['commercial']), 'tech'])
      t.phase = 'extract'
      t.state = 'running'
      t.attempt = null
      t.error = null
    } else if (action === 'retry') {
      check(t.state === 'failed' || t.state === 'blocked', '当前状态不能重试')
      upgradeOldExtraction(b, index)
      t.phase = t.state === 'blocked' ? 'audit' : t.resume || t.phase
      if (body.type === 'commercial') {
        t.commercial = null
        t.commercialError = null
        t.phase = 'extract'
        if (t.attempt) {
          const a = get('attempt', t.attempt)
          delete a.reportErrors?.commercial
          delete a.reportReady?.commercial
          put('attempt', a)
        }
      } else if (t.phase === 'extract' && t.attempt) {
        const a = get('attempt', t.attempt)
        const retryRole = Object.keys(reportTypes).find((role) => reportTypes[role] === body.type)
        if (body.type) check(retryRole && a.reportErrors?.[retryRole], '该报告未失败')
        a.retryReports = retryRole ? [retryRole] : Object.keys(a.reportErrors || {})
        for (const role of a.retryReports) {
          if (role !== 'commercial' && !cacheValues(a, role).length && /超时|Timeout|长度上限/.test(a.reportErrors[role])) {
            a.batched ||= {}
            a.batched[role] = true
          }
        }
        if (retryRole) delete a.reportErrors[retryRole]
        else a.reportErrors = {}
        if (!retryRole || retryRole === 'commercial') t.commercialError = null
        for (const role of Object.keys(a.reportReady || {}))
          saveEvent(b, '复用已成功的提取结果', { lot, role })
        put('attempt', a)
      }
      t.resume = null
      t.state = 'running'
      t.error = null
    } else {
      check(t.draft && ['pending', 'confirm', 'done', 'blocked'].includes(t.state), '无法编辑此任务')
      if (action === 'resolve') {
        requireState(t.state === 'pending')
        const issue = t.draft.issues.find((x) => x.id === body.issue)
        check(
          !issue?.retained &&
            issue?.level === '待核' &&
            typeof body.reason === 'string' &&
            body.reason.trim() &&
            body.reason.length <= 1200,
          '只有待核差异可填写保留理由',
        )
        issue.retained = body.reason.trim()
        t.revision = uid()
        t.count = t.draft.issues.filter((i) => i.level !== '提示' && !i.retained).length
        t.state = unresolved(t.draft) ? 'pending' : 'confirm'
      } else if (action === 'revise') {
        if (body.edits !== undefined)
          check(!body.classification && !body.shared && !body.item && !body.changes, '请单独提交批量修改')
        if (body.shared) {
          const item = [...t.draft.requirements, ...t.draft.factors].find((x) => x.id === body.item)
          check(item && !body.classification, '请指定共享条款')
          const targets = affectedBy(b, t, item, index)
          requireState(targets.length && hash(targets) === hash(body.shared), '关联包发生变化，请刷新')
          for (const target of targets) {
            const other = b.packs.find((x) => x.lot === target.lot)
            requireState(
              ['pending', 'confirm', 'done', 'blocked'].includes(other.state),
              '其他包处理中，请稍后再试',
            )
            revise(b, other, { ...body, item: target.item }, index)
            saveEvent(b, '共享条款修订', { lot: target.lot, who, revision: target.revision, from: lot })
          }
        }
        revise(b, t, body, index)
      } else if (action === 'saveOutline') {
        check(Array.isArray(body.nodes) && body.nodes.length > 0 && body.nodes.length <= 500, '目录不能为空')
        check(t.result?.outline && t.confirmation, '请先生成技术标目录')
        const prev = get('version', t.result.outline)
        const seen = new Set()
        const nodes = body.nodes.map((n, i) => {
          const title = String(n?.title ?? '').trim()
          check(title && title.length <= 200, '章节标题不能为空且不超过 200 字')
          let id = String(n?.id ?? '').trim() || 'N' + (i + 1)
          while (seen.has(id)) id += '_'
          seen.add(id)
          const parent = n?.parent && seen.has(String(n.parent)) ? String(n.parent) : null
          const number = String(n?.number ?? '').trim() || undefined
          const scope = n?.scope === '其他' ? '其他' : '技术'
          return {
            id,
            title,
            ...(number ? { number } : {}),
            parent,
            scope,
            ...(n?.rootRole ? { rootRole: String(n.rootRole) } : {}),
            ...(n?.originLocked ? { originLocked: true } : {}),
            ...(n?.fromTender ? { fromTender: true } : {}),
            ...(n?.guidance && typeof n.guidance === 'object' ? { guidance: n.guidance } : {}),
            requirements: Array.isArray(n?.requirements) ? n.requirements : [],
            factors: Array.isArray(n?.factors) ? n.factors : [],
            refs: Array.isArray(n?.refs) ? n.refs : [],
          }
        })
        const prevCo = prev.output?.complianceOutline
        const saved = put(
          'version',
          {
            run: b.run,
            project: b.id,
            stage: 'outline',
            lot,
            mode: 'workflow',
            attempt: prev.attempt,
            started: now(),
            config: { provider: 'user', model: 'manual-edit' },
            version:
              related('version', 'project', b.id).filter((x) => x.stage === 'outline' && x.lot === lot).length + 1,
            parents: prev.parents || {},
            previous: prev.id,
            calls: [],
            input: prev.input,
            output: {
              nodes,
              ...(prevCo ? { complianceOutline: { ...prevCo, nodes } } : {}),
              confirmation: t.confirmation,
              direct: true,
              edited: true,
            },
          },
          true,
        )
        t.active = { ...t.active, outline: saved.id }
        t.result = { ...t.result, outline: saved.id }
        t.revision = uid()
      } else if (generate) {
        check(['confirm', 'pending'].includes(t.state), '报告尚未生成')
        const confirmation = uid()
        put(
          'confirmation',
          {
            id: confirmation,
            confirmation,
            project: b.id,
            version: index.version,
            lot,
            revision,
            draft: t.draft,
            who,
            analysis: t.active.analyze,
          },
          true,
        )
        t.waitMs = t.waitingSince ? Date.now() - Date.parse(t.waitingSince) : undefined
        t.confirmation = confirmation
        delete t.outlineLinks
        t.phase = 'plan'
        t.state = 'running'
        t.attempt = null
        t.feedback = null
        t.rounds = 0
        t.part = 0
      } else check(false, '无效的任务请求')
    }
  }
  put('audit', { who, action, target: b.id, lot, allowed: true }, true)
  const event = {
    selectPackages: '选择采购包',
    resolve: '保留差异',
    revise: '客户修订',
    confirm: '生成技术标目录',
    generateOutline: '生成技术标目录',
    saveOutline: '修改技术标目录',
    runCommercial: '发起/刷新商务标分析',
    runTechnical: '补充技术标分析',
    retry: '断点恢复',
  }[action]
  saveEvent(b, event, {
    lot,
    who,
    waitMs: ['confirm', 'generateOutline'].includes(action) ? t.waitMs : undefined,
    revision,
    confirmation: t?.confirmation,
    issue: body.issue,
    reason: body.reason,
    lots: body.lots,
    active: t?.active,
  })
  const next = persist(b, t, !active(b.status))
  return { value: customerStatus(next), changed: true }
}
export function interruptAnalysis(b) {
  const t = b.phase === 'route' ? b : b.packs.find((t) => t.state === 'running')
  if (!t) return
  const error = '外部调用结果未知，请先核对网关记录再重试'
  b.error = error
  t.error = error
  saveEvent(b, '分析中断', { error, lot: t.lot })
  if (t === b) {
    put('project', { ...get('project', b.id), status: 'failed', error })
    put('bid', { ...b, status: 'failed' })
  } else {
    t.resume = t.phase
    t.state = 'failed'
    persist(b, t)
  }
}
