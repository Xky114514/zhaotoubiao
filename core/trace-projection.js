import { buildRuns, describe, model, tokenCount } from './trace-data.js'

const stageNames = {
  analyze: '招标分析',
  outline: '目录生成',
  review: '目录评审',
}
const segment = (s) => String(s ?? '').slice(0, 160)
const stamp = (x) => Date.parse(x.started || x.updated)
const unique = (xs) => [...new Set(xs.filter(Boolean))]
const runKey = (id) => 'run-' + (id || 'legacy')
const duration = (start, end) =>
  Number.isFinite(start) && Number.isFinite(end) ? Math.max(0, end - start) : undefined

export function taskStatus(p, job) {
  if (job?.engine === 4) return job.status
  if (job && ['queued', 'running'].includes(job.status)) return job.status
  return !job || p.updated > job.updated ? p.status : job.status
}

// The same project-scoped projection serves navigation and detail. The allowlist
// in add() keeps model requests, prompts and document bodies off the poll path.
export function composeTrace({ p, job, attempts, calls, events, versions, ids }, target) {
  const id = p.id
  const owner = (v) => versions.get(v)?.attempt
  const byVersion = (vs) => unique(Object.values(vs || {}).map(owner))
  const runs = buildRuns({ attempts, calls, events, job }, p)
  const nodes = []
  const index = new Map()
  const status = taskStatus(p, job)
  const latest = runs[0]?.id
  const active = attempts.find((a) => a.id === p.attempt)
  const source = 'source-' + id
  let payload
  function add(node, data) {
    node.links = unique(node.links || [])
    if (node.error) node.error = segment(node.error)
    if (node.result) node.result = segment(node.result)
    nodes.push(node)
    index.set(node.id, node)
    if (node.id === target) payload = data || {}
  }
  const review = versions.get(p.active.review)?.output
  const problem =
    status === 'failed'
      ? p.error || job?.error
      : status === 'blocked'
        ? review?.issues?.[0]?.message || job?.error
        : undefined
  const live = ['running', 'queued'].includes(status)
  const first = Math.min(...runs.map((r) => r.start), stamp(p.parsing || { started: p.created }))
  const last = Math.max(...runs.map((r) => r.end), Date.parse(p.updated))
  const result = status === 'done' ? (p.engine === 4 ? '技术标目录已生成' : '目录评审通过') : undefined
  add(
    {
      id: 'task',
      kind: 'task',
      title: p.name,
      status,
      started: p.parsing?.started || p.created,
      ms: live ? undefined : duration(first, last),
      error: problem,
      result,
      links: byVersion(p.active),
      outlineCount: versions.get(p.active.outline)?.output?.nodes?.length,
      requirements: versions.get(p.active.analyze)?.output?.requirements?.length,
      revisions: events.filter(
        (e) => (e.type === '评审退回' && e.repair) || ['客户修订', '共享条款修订'].includes(e.type),
      ).length,
      manualChanges: attempts.filter(
        (a) => a.mode === 'manual' && (a.pending?.feedback || a.prior?.[a.stage]),
      ).length,
    },
    {
      input: { 文件: job?.filename || p.name, 章节数: p.sections.length },
      parsed: {
        当前版本: p.active,
        评审结果: review,
      },
    },
  )
  add(
    {
      id: source,
      kind: 'input',
      title: job ? '用户提交文件' : '项目原文',
      stage: 'parse',
      status: 'done',
      result: job?.filename || p.name,
      started: events.find((e) => e.type === '受理文件')?.updated,
      approx: true,
    },
    { input: p.markdown, parsed: { 文件: job?.filename || p.name } },
  )
  const parse = events.find((e) => e.type === '受理文件')?.id || 'parse-' + id
  if (p.parsing || parse !== 'parse-' + id)
    add(
      {
        id: parse,
        kind: 'program',
        stage: 'parse',
        title: '拆分招标文件',
        status: 'done',
        started: p.parsing?.started,
        ms: p.parsing?.ms,
        links: [source],
        result: p.sections.length + ' 段原文',
      },
      { input: p.markdown, parsed: { sections: p.sections } },
    )

  const repairs = new Map()
  for (const [i, r] of runs.entries()) {
    const root = runKey(r.id)
    const order = [...r.attempts].sort((a, b) => stamp(a) - stamp(b))
    const tail = order.at(-1)
    const lastVersion = versions.get(tail?.completed)
    const outcome =
      r.id === latest
        ? status
        : lastVersion?.output?.passed === false
          ? 'blocked'
          : tail?.completed
            ? tail.stage === 'review' || lastVersion?.output?.direct
              ? 'done'
              : 'paused'
            : tail?.errors?.length
              ? 'failed'
              : 'unknown'
    add(
      {
        id: root,
        run: r.id,
        kind: 'run',
        title: r.id === 'legacy' ? '历史记录' : '第 ' + (runs.length - i) + ' 次运行',
        status: outcome,
        started: Number.isFinite(r.start) ? new Date(r.start).toISOString() : undefined,
        ms: r.live ? undefined : r.ms,
        result:
          order[0]?.mode === 'manual' ? '工作台' : order[0]?.mode === 'production' ? '客户任务' : undefined,
      },
      {
        parsed: {
          执行步骤: order.map((a) => ({ 阶段: stageNames[a.stage], 版本: a.completed })),
          模型调用: r.models,
        },
      },
    )
    for (const [pos, a] of order.entries()) {
      const v = versions.get(a.completed)
      const previous =
        versions.get(a.prior?.[a.stage]) ||
        (v?.version > 1
          ? [...versions.values()].find(
              (x) => x.stage === a.stage && x.lot === a.lot && x.version === v.version - 1,
            )
          : undefined)
      const prior =
        v?.parents || Object.fromEntries(ids.slice(0, ids.indexOf(a.stage)).map((s) => [s, a.prior?.[s]]))
      const focus = a.id === p.attempt
      const state = a.superseded
        ? 'paused'
        : v
          ? v.output?.passed === false
            ? 'blocked'
            : 'done'
          : focus
            ? p.status
            : a.errors?.length
              ? 'failed'
              : 'unknown'
      const err =
        v?.output?.issues?.[0]?.message || (state === 'failed' && (a.errors?.at(-1)?.message || p.error))
      const spans = Object.values(a.spans || {})
      const repair = events.find(
        (e) =>
          e.type === '评审退回' &&
          e.run === r.id &&
          e.repair?.stage === a.stage &&
          e.version &&
          e.version === order[pos - 1]?.completed,
      )
      if (repair) repairs.set(repair.id, a.id)
      const linked = [
        ...byVersion(prior),
        a.stage === 'analyze' && (index.has(parse) ? parse : source),
        repair?.id,
      ]
      const title = [a.lot, stageNames[a.stage] || a.stage, ...(a.superseded ? ['旧版已归档'] : [])]
        .filter(Boolean)
        .join(' · ')
      add(
        {
          id: a.id,
          parentId: root,
          run: r.id,
          kind: 'agent',
          stage: a.stage,
          title,
          lot: a.lot,
          version: a.completed,
          number: v?.version,
          status: state,
          started: a.started,
          ms: duration(
            stamp(a),
            Date.parse(a.finished || v?.updated || (state === 'failed' ? a.errors?.at(-1)?.at : undefined)),
          ),
          error: err || undefined,
          result: v ? describe(v.output) : focus ? p.error : undefined,
          links: linked,
          previous: previous?.attempt,
          revised: !!repair || !!a.pending?.feedback || !!a.prior?.[a.stage],
          issueCount: v?.output?.issues?.length,
        },
        {
          input: v?.input,
          parsed: v?.output,
          feedback: a.pending?.feedback,
          previous: previous?.id,
          config: v?.config || a.pending?.config,
        },
      )
      for (const span of spans) {
        const { kind, title, status: raw, started, ms, label, error, reuse, sourceCall, size } = span
        const st = raw === 'running' && state !== 'running' ? 'unknown' : raw
        const members =
          target === span.id && kind === 'parallel' ? spans.filter((x) => x.parentId === span.id) : undefined
        add(
          {
            id: span.id,
            run: r.id,
            stage: a.stage,
            parentId: span.parentId || a.id,
            kind,
            title: segment(title),
            label,
            started,
            ms,
            status: st,
            error,
            result: reuse || segment(span.result),
            size,
            links: [sourceCall, ...(span.links || [])],
            reuse,
            version: a.completed,
          },
          {
            input: span.input ?? members?.map((s) => s.title),
            parsed: span.output ?? members?.map((s) => ({ title: s.title, status: s.status })),
            attributes: span.attributes,
            error,
          },
        )
      }
    }
    const retries = new Map()
    for (const c of r.rows) {
      if (c.stage === 'parse' || c.id === c.attempt) continue
      const parentId = c.parentId || c.attempt || root
      const correction = c.label === '评审退回' && !c.call
      const reviewVersion = correction && versions.get(c.version)
      const earlier = c.invocation && retries.get(c.invocation)
      if (earlier && c.status === 'done') for (const n of earlier) n.resolvedBy = c.id
      const node = {
        id: c.id,
        run: r.id,
        parentId: correction ? root : parentId,
        stage: c.stage,
        kind: correction ? 'decision' : c.kind,
        title: correction
          ? '评审退回'
          : c.retry
            ? '重试 ' + c.retry + ' · ' + segment(c.title)
            : segment(c.title),
        status: c.status,
        started: c.started,
        ms: c.ms,
        approx: c.approx,
        call: c.call,
        label: c.label,
        error: c.error,
        version: c.version,
        result: c.outText,
        summary: c.summary,
        requestId: c.requestId,
        ...(correction
          ? {
              reason: segment(reviewVersion?.output?.issues?.[0]?.message),
              action: c.parsed?.stage ? '退回' + stageNames[c.parsed.stage] : '停止自动修订',
            }
          : {}),
        links: correction ? [owner(c.version)] : earlier?.map((n) => n.id),
        retry: c.retry,
        resolvedBy: correction ? repairs.get(c.id) : undefined,
        ...(c.kind === 'model'
          ? { model: model(c), tokens: tokenCount(c), cost: c.cost, currency: c.currency }
          : {}),
      }
      if (c.invocation) retries.set(c.invocation, [...(earlier || []), node])
      add(
        node,
        correction ? { ...c, input: { ...c.input, issues: versions.get(c.version)?.output?.issues } } : c,
      )
    }
  }
  for (const e of events) {
    if (['受理文件', '评审退回'].includes(e.type)) continue
    const failed = e.type === '分析中断'
    add(
      {
        id: e.id,
        run: e.run,
        parentId: e.attempt || (e.run ? runKey(e.run) : undefined),
        stage: e.stage,
        kind: /客户|保留差异|选择采购包|生成技术标目录/.test(e.type) ? 'human' : 'revision',
        title: e.type === 'restore' ? '恢复历史版本' : e.type,
        started: e.waitMs != null ? new Date(Date.parse(e.updated) - e.waitMs).toISOString() : e.updated,
        ms: e.waitMs,
        approx: e.waitMs == null,
        status: failed ? 'failed' : 'done',
        result: e.type === '断点恢复' && e.reused != null ? '已保存 ' + e.reused + ' 项进度' : undefined,
        error: e.error,
        links: byVersion(e.active),
      },
      { parsed: e, attributes: { waitMs: e.waitMs, decision: e.type, feedback: e.reason } },
    )
  }
  // A repair command alone does not establish that a review passed.
  for (const n of nodes) {
    if (n.kind === 'agent' && n.status === 'blocked') {
      const decision = nodes.find((x) => x.kind === 'decision' && x.links.includes(n.id))
      const verified = nodes.find(
        (x) =>
          x.kind === 'agent' &&
          x.stage === n.stage &&
          x.lot === n.lot &&
          x.status === 'done' &&
          x.number > n.number,
      )
      n.resolvedBy = decision?.resolvedBy || verified?.id
      n.verifiedBy = verified?.id
      if (decision) decision.verifiedBy = verified?.id
    }
    if (n.status === 'failed' && n.run && n.kind !== 'run') {
      const attempt = index.get(n.parentId)
      const done =
        attempt?.kind === 'agent'
          ? attempt
          : n.call
            ? index.get(calls.find((c) => c.id === n.id)?.attempt)
            : null
      if (done?.status === 'done') n.resolvedBy ??= done.id
    }
  }
  if (target) {
    if (!index.has(target)) throw Object.assign(Error('当前项目中没有该记录'), { status: 404 })
    return payload
  }
  const pipeline = ['parse', ...ids]
    .filter((stage) => p.engine !== 4 || stage !== 'review' || p.active.review)
    .map((stage) => {
      const actual =
        stage === 'parse'
          ? index.get(parse)
          : active?.stage === stage
            ? index.get(active.id)
            : index.get(owner(p.active[stage]))
      return { stage, id: actual?.id, status: actual?.status || 'planned' }
    })
  return {
    nodes,
    pipeline,
    latest,
    status,
    updated: p.updated,
    job: job && {
      status: job.status,
      error: job.error,
      run: job.run,
      engine: job.engine,
      currentResult:
        job.engine === 4
          ? job.packs.some((x) => x.result?.outline && x.result.outline === p.active.outline)
          : !!job.result && job.result.review === p.active.review,
    },
    events: events.map(({ repair, ...e }) => ({
      ...e,
      repair: repair && { stage: repair.stage },
    })),
  }
}
