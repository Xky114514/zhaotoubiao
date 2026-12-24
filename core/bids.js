import { z } from 'zod'
import { atomic, put, get, list, find, message, live } from './store.js'
import { project, context, view, run, createProject } from './workflow.js'
import { configSchema, modelDefault, availability, ids, configFor, prompts } from './model.js'
import { hash, uid, check } from './source.js'
import { assemble, coverage } from './document.js'
import { within, now, totals, interruptCalls } from './ledger.js'
import { inputFor } from './agents.js'
import { taskStatus, progressOf } from './trace.js'

const money = z.number().nonnegative()
const currency = z.enum(['CNY', 'USD'])
const rate = z.object({
  currency,
  input: money,
  output: money,
  cache: money.nullish(),
  write: money.nullish(),
})
const limit = (m) => z.number().int().min(0).max(m)
export const policySchema = z.object({
  parallel: limit(6).min(1),
  retries: limit(4),
  rounds: limit(4),
  maxCalls: limit(5000),
  budget: money,
  currency,
  minutes: limit(1440),
  rates: z.record(z.string(), rate),
})
export const policy = () =>
  policySchema.parse(
    find('settings', 'policy') || {
      parallel: 3,
      retries: 2,
      rounds: 2,
      maxCalls: 200,
      budget: 0,
      currency: 'CNY',
      minutes: 60,
      rates: {},
    },
  )
export function activeRelease() {
  const item = find('settings', 'active')
  return item && item.release !== 'default'
    ? get('release', item.release)
    : {
        id: 'default',
        configs: Object.fromEntries(
          ids.map((s) => [
            s,
            { provider: availability.anthropic ? 'anthropic' : 'offline', model: modelDefault, prompt: '' },
          ]),
        ),
      }
}
export function newRelease(data) {
  const configs = fixed({ configs: z.record(z.enum(ids), configSchema).parse(data.configs) })
  for (const s of ids) check(availability[configs[s].provider], '对应模型未配置')
  return put(
    'release',
    {
      configs,
      name: z.string().trim().min(1).max(100).parse(data.name),
      parent: activeRelease().id,
      created: now(),
      prompts: ids.map((s) => configFor(s, configs[s]).promptVersion),
    },
    true,
  )
}
export function activate({ id, report }) {
  if (id === 'default') return promote(id, null)
  const r = get('release', id),
    test = get('report', report)
  check(
    test.stage === 'e2e' &&
      test.release === id &&
      test.cases.length >= 2 &&
      !test.failures &&
      test.cases.every(
        (c) =>
          c.traceComplete &&
          c.metrics['事实风险抽查通过率']?.score === 100 &&
          c.metrics['文件交付率']?.score === 100 &&
          !c.results.some((v) =>
            v.output.issues?.some((i) => i.severity === 'critical' || /未经证实|虚构/.test(i.message)),
          ),
      ),
    '请先通过该候选版本的端到端测评（至少两份样本，无严重问题）',
  )
  return promote(r.id, report)
}
function promote(release, report) {
  return atomic(() => {
    put('promotion', { release, report, prior: activeRelease().id, actor: 'admin' }, true)
    return put('settings', { id: 'active', release, report })
  })
}
function fixed(release) {
  return Object.fromEntries(
    ids.map((s) => {
      const c = release.configs[s]
      return [s, { ...c, template: c.template || prompts[s] }]
    }),
  )
}
function log(b, type, info = {}) {
  put('event', { project: b.id, run: b.run, type, ...info }, true)
}
function save(b, changes) {
  return put('bid', { ...b, ...changes })
}
export function submit(tenant, body, enqueue = wake) {
  const { key, filename } = z
    .object({
      key: z.string().min(8).max(160),
      filename: z.string().min(4).max(180).regex(/\.md$/i),
      markdown: z.string().trim().min(1).max(1000000),
    })
    .parse(body)
  check(!/[\u0000\ufffd]/.test(body.markdown) && body.markdown.length <= 1000000, '需要有效的 UTF-8 Markdown')
  const digest = hash(body.markdown)
  const b = atomic(() => {
    const keyId = hash([tenant, key])
    const saved = find('receipt', keyId)
    if (saved) {
      if (saved.digest !== digest) throw Object.assign(Error('请求键已用于另一份文件'), { status: 409 })
      return get('bid', saved.bid)
    }
    const release = activeRelease(),
      configs = fixed(release),
      limits = policy()
    const p = createProject({
      name: filename.slice(0, -3),
      markdown: body.markdown,
      config: configs.analyze,
      configs,
      tenant,
      release: release.id,
      policy: limits,
    })
    check(
      p.sections.some((s) => s.body.trim()),
      '文件缺少有效正文',
    )
    const b = put(
      'bid',
      {
        id: p.id,
        run: uid(),
        tenant,
        filename,
        created: now(),
        seq: 1,
        status: 'queued',
        rounds: {},
        seen: [],
        release: release.id,
      },
      true,
    )
    put('receipt', { id: keyId, digest, bid: b.id }, true)
    log(b, '受理文件', { digest, sections: p.sections.length, release: release.id })
    return b
  })
  enqueue?.()
  return b
}
export function status(b) {
  const p = project(b.id),
    a = p.attempt ? get('attempt', p.attempt) : null
  const summary = {
    id: b.id,
    filename: b.filename,
    offline: p.config.provider === 'offline',
    seq: Math.max(...[b.updated, a?.updated, p.updated].filter(Boolean).map(Date.parse)),
  }
  if (b.status === 'done') {
    const d = get('delivery', b.delivery)
    return {
      ...summary,
      status: d.pending.length ? 'pending' : 'done',
      stage: 'delivery',
      completed: d.chapters.length,
      total: d.chapters.length,
      version: d.version,
      pending: d.pending,
    }
  }
  return {
    ...summary,
    status: b.status,
    stage: p.pending?.stage || Object.keys(p.active).at(-1) || 'queued',
    completed: p.active.write
      ? get('version', p.active.write).output.chapters.length
      : p.pending?.stage === 'write'
        ? a.progress.length
        : 0,
    total: p.active.outline
      ? get('version', p.active.outline).output.nodes.reduce(
          (sum, n) => sum + (p.pending?.stage === 'write' && n.units ? n.units.length : 1),
          0,
        )
      : 0,
    ...(b.status === 'failed'
      ? { error: '生成中断，请使用原任务重试或联系管理员。' }
      : b.status === 'blocked'
        ? { error: '复核发现需要人工确认的问题，已转交内部处理。' }
        : {}),
  }
}
export function retry(id, internal = false, enqueue = wake) {
  const b = atomic(() => {
    const b = get('bid', id)
    check(project(id).status !== 'running', '项目正在运行')
    check(
      !b.delivery ||
        hash(project(id).active) !== hash(get('delivery', b.delivery).active) ||
        b.status === 'failed',
      '该版本已交付，请先修订',
    )
    check(b.status === 'failed' || (internal && ['blocked', 'done'].includes(b.status)), '当前任务不能重试')
    const restart = b.status !== 'failed'
    const next = save(b, {
      status: 'queued',
      error: null,
      seq: b.seq + 1,
      ...(restart ? { run: uid(), finished: null, started: null, seen: [], rounds: {}, command: null } : {}),
    })
    log(next, '重新排队')
    return next
  })
  enqueue?.()
  return b
}
export async function render(id) {
  const p = project(id),
    ctx = context(p)
  check(
    p.status === 'done' && p.active.assess && inputFor('write', ctx).approval.passed,
    '必须先通过当前版本的评审',
  )
  return assemble(p.name, { ...ctx, ...get('version', p.active.assess).output })
}
async function deliver(b) {
  const p = view(b.id)
  const started = now(),
    clock = performance.now()
  const file = await render(p.id)
  const ms = Math.round(performance.now() - clock)
  atomic(() => {
    check(hash(project(p.id).active) === hash(p.active), '组装期间版本变化')
    const version = (b.version || 0) + 1
    const d = put(
      'delivery',
      {
        version,
        project: p.id,
        run: b.run,
        started,
        ms,
        active: p.active,
        checksum: file.checksum,
        pending: file.pending,
        body: file.bytes.toString('base64'),
        records: coverage(p),
        chapters: p.results.write.chapters.map((c) => ({
          node: c.node,
          callId: c.callId,
          digest: hash(c.body),
        })),
      },
      true,
    )
    save(b, { status: 'done', finished: now(), delivery: d.id, version, command: null })
    log(b, '交付初稿', { version, checksum: d.checksum, delivery: d.id })
  })
}
function nextFix(p, b, stage) {
  const out = get('version', p.active[stage]).output
  const issues = out.issues
  const sig = hash(issues.map((i) => [i.target, i.node, i.source, i.message]).sort())
  if ((b.rounds[stage] || 0) >= p.policy.rounds || b.seen.includes(sig)) return
  const target = ids.find((s) => issues.some((i) => i.target === s))
  if (!target) return
  const nodes =
    target === 'write' && issues.every((i) => i.node)
      ? [
          ...new Set([
            ...issues.map((i) => i.node),
            ...context(p)
              .nodes.filter((n) => /汇总|总览/.test(n.title))
              .map((n) => n.id),
          ]),
        ]
      : undefined
  return {
    seen: [...b.seen, sig],
    rounds: { ...b.rounds, [stage]: (b.rounds[stage] || 0) + 1 },
    command: { stage: target, nodes, feedback: JSON.stringify(issues).slice(0, 6000) },
  }
}
async function processBid(b, slice = false) {
  const id = b.id,
    p0 = project(id)
  await within(
    { mode: 'production', project: id, run: b.run, policy: p0.policy, started: b.started },
    async () => {
      let p = p0
      if (p.status === 'done' && b.delivery && hash(p.active) === hash(get('delivery', b.delivery).active))
        return save(b, { status: 'done', finished: now() })
      for (;;) {
        if ((p.status === 'failed' && p.pending) || p.status === 'checkpoint')
          p = await run(id, { resume: true }, slice)
        else if (b.command || !['blocked', 'done'].includes(p.status))
          p = await run(id, b.command || {}, slice)
        if (p.status === 'checkpoint') return
        if (p.status === 'done') return deliver(b)
        const stage = p.active.assess ? 'assess' : 'review'
        const fix = nextFix(p, b, stage)
        log(b, '评审退回', { stage, version: p.active[stage], repair: fix?.command })
        if (!fix)
          return save(b, {
            status: 'blocked',
            finished: now(),
            command: null,
            error: '达到修订上限或问题重复',
          })
        b = save(b, fix)
        if (slice) return
      }
    },
  )
}
// Serverless requests persist one checkpoint at a time in the private workspace.
export async function advanceBid(b) {
  if (!['queued', 'running'].includes(b.status)) return b
  if (b.status === 'queued') b = save(b, { status: 'running', started: b.started || now() })
  try {
    await processBid(b, true)
  } catch (e) {
    const latest = get('bid', b.id)
    log(latest, '生成中断', { error: message(e) })
    save(latest, { status: 'failed', error: message(e), finished: now() })
  }
  return get('bid', b.id)
}
let draining = false
export function wake() {
  if (draining) return
  draining = true
  setImmediate(async () => {
    try {
      for (;;) {
        const b = atomic(() => {
          const item = list('bid')
            .reverse()
            .find((x) => x.status === 'queued')
          if (item) return save(item, { status: 'running', pid: process.pid, started: item.started || now() })
        })
        if (!b) break
        try {
          await processBid(b)
        } catch (e) {
          const latest = get('bid', b.id)
          log(latest, '生成中断', { error: message(e) })
          save(latest, { status: 'failed', error: message(e), finished: now() })
        }
      }
    } finally {
      draining = false
    }
  })
}
export function recover() {
  interruptCalls()
  for (const b of list('bid'))
    if (b.status === 'running' && !live(b.pid)) {
      const p = project(b.id)
      save(b, { status: 'queued', command: p.status === 'blocked' || p.status === 'done' ? null : b.command })
    }
  wake()
}
export function overview(calls = list('call')) {
  const bids = list('bid'),
    attempts = list('attempt')
  return list('project').map((p) => {
    const b = bids.find((b) => b.id === p.id),
      rows = calls.filter((c) => c.project === p.id)
    const a = attempts.find((x) => x.id === p.attempt && x.project === p.id)
    const state = taskStatus(p, b)
    const started = p.parsing?.started || p.created,
      ended = ['running', 'queued'].includes(state)
        ? now()
        : [p.updated, b?.updated].filter(Boolean).sort().at(-1)
    const reviewId = p.active.assess || p.active.review
    const issue =
      state === 'blocked' && reviewId ? find('version', reviewId)?.output.issues?.[0]?.message : null
    const running = rows.filter((c) => c.status === 'running' && c.attempt === a?.id)
    const delivered = b?.delivery && find('delivery', b.delivery)?.active?.assess === p.active.assess
    return {
      id: p.id,
      name: p.name,
      tenant: p.tenant || '内部',
      release: p.release,
      status: state,
      stage: p.pending?.stage || (delivered ? 'deliver' : Object.keys(p.active).at(-1)),
      progress: progressOf(
        p,
        a,
        a?.stage === 'write' && p.active.outline ? get('version', p.active.outline).output.nodes : undefined,
      ),
      current: running
        .map((c) => c.input?.node?.title || c.label)
        .join('、')
        .slice(0, 120),
      completed: Object.keys(p.active),
      production: !!b,
      created: p.created,
      updated: [b?.updated, p.updated, a?.updated].filter(Boolean).sort().at(-1),
      ms: Date.parse(ended) - Date.parse(started),
      delivery: b?.version,
      error: ['blocked', 'failed'].includes(state) ? issue || p.error || b?.error : undefined,
      rounds: attempts.filter((x) => x.project === p.id && (x.pending?.feedback || x.prior?.[x.stage]))
        .length,
      models: [...new Set(rows.map((c) => c.model))],
      prompts: [...new Set(rows.map((c) => c.promptVersion))],
      steps: attempts.filter((a) => a.project === p.id).length,
      usage: totals(rows),
      agents: [...new Set(rows.map((c) => c.stage))],
    }
  })
}
