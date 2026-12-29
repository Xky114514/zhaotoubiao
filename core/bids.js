import { roleIds, roleConfig } from './roles.js'
import { advanceAnalysis, customerStatus, newAnalysis, interruptAnalysis } from './analysis.js'
import { z } from 'zod'
import { atomic, put, get, list, find, message, live } from './store.js'
import { project, run, createProject } from './workflow.js'
import { configSchema, modelDefault, availability, ids, configFor, prompts } from './model.js'
import { hash, uid, check } from './source.js'
import { within, now, totals, interruptCalls } from './ledger.js'
import { taskStatus } from './trace.js'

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
          [...ids, ...roleIds].map((s) => [
            s,
            {
              provider: availability.anthropic ? 'anthropic' : availability.openai ? 'openai' : 'offline',
              model: modelDefault,
              prompt: '',
            },
          ]),
        ),
      }
}
export function newRelease(data) {
  const { a1: legacyRouter, a4: legacyLinks, audit: legacyAudit, ...modelConfigs } = data.configs
  const configs = fixed({
    configs: z.partialRecord(z.enum([...ids, ...roleIds]), configSchema).parse(modelConfigs),
  })
  for (const s of [...ids, ...roleIds]) check(availability[configs[s]?.provider], '对应模型未配置')
  return put(
    'release',
    {
      configs,
      name: z.string().trim().min(1).max(100).parse(data.name),
      engine: 4,
      parent: activeRelease().id,
      created: now(),
      prompts: [...ids, ...roleIds].map((s) =>
        roleIds.includes(s) ? roleConfig(s, configs).promptVersion : configFor(s, configs[s]).promptVersion,
      ),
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
      test.engine === r.engine &&
      test.release === id &&
      test.cases.length >= 2 &&
      !test.failures &&
      test.cases.every(
        (c) =>
          c.traceComplete &&
          (r.engine !== 4 ||
            ((!c.metrics['分包参考一致率'] || c.metrics['分包参考一致率'].score === 100) &&
              ['按包证据有效率', '确认与版本一致率', '目录顺序符合率'].every(
                (k) => c.metrics[k]?.score === 100,
              ))) &&
          c.metrics['全流程完成率']?.score === 100 &&
          (r.engine === 4
            ? c.results.at(-1)?.stage === 'outline'
            : c.metrics['评审通过率']?.score === 100 && c.results.at(-1)?.stage === 'review'),
      ),
    '请先通过该候选版本的端到端测评（至少两份样本，流程完整并满足测评要求）',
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
  check(
    ids.every((s) => release.configs[s]),
    '缺少流程配置',
  )
  return Object.fromEntries(
    [...ids, ...roleIds].map((s) => {
      if (roleIds.includes(s)) {
        const { system, promptVersion, engine, role, ...c } = roleConfig(s, release.configs)
        return [s, c]
      }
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
export function createTrial(body, enqueue = wake) {
  const release = body.release
    ? activeRelease()
    : { configs: Object.fromEntries(ids.map((id) => [id, configSchema.parse(body.config || {})])) }
  check(!body.release || release.id === body.release, '发布版本已变化')
  const name = z.string().trim().min(1).max(150).parse(body.name)
  const bid = submit(
    'admin:trial',
    { markdown: body.markdown, filename: name + '.md', key: uid(), scope: 'document' },
    enqueue,
    4,
    release,
  )
  return get('project', bid.id)
}
export function submit(tenant, body, enqueue = wake, engine = 4, trialRelease = null, profileSnapshot = null) {
  const { key, filename, origin, analysisMode } = z
    .object({
      key: z.string().min(8).max(160),
      filename: z.string().min(4).max(180).regex(/\.md$/i),
      markdown: z.string().trim().min(1).max(1000000),
      origin: z.record(z.string().max(40), z.string().max(500)).optional(),
      analysisMode: z.enum(['tech', 'commercial', 'both']).optional(),
    })
    .parse(body)
  const mode = analysisMode || 'tech'
  check(!/[\u0000\ufffd]/.test(body.markdown) && body.markdown.length <= 1000000, '需要有效的 UTF-8 Markdown')
  const digest = hash(body.markdown)
  const b = atomic(() => {
    const keyId = hash([tenant, key])
    const saved = find('receipt', keyId)
    if (saved) {
      if (saved.digest !== digest) throw Object.assign(Error('请求键已用于另一份文件'), { status: 409 })
      return get('bid', saved.bid)
    }
    const release = trialRelease || activeRelease(),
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
        ...(engine === 4 ? newAnalysis(p, true, mode) : {}),
        run: uid(),
        tenant,
        filename,
        ...(origin ? { origin } : {}),
        ...(profileSnapshot ? { profileSnapshot } : {}),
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
  if (b.engine === 4) return customerStatus(b)
  const p = project(b.id),
    a = p.attempt ? get('attempt', p.attempt) : null
  const summary = {
    id: b.id,
    filename: b.filename,
    offline: p.config.provider === 'offline',
    seq: Math.max(...[b.updated, a?.updated, p.updated].filter(Boolean).map(Date.parse)),
  }
  if (b.status === 'done') {
    // Keep the approved snapshot stable while an operator revises the project.
    const { analyze, outline, review } = b.result
    return {
      ...summary,
      status: 'done',
      stage: 'review',
      completed: ids.length,
      total: ids.length,
      result: {
        requirements: get('version', analyze).output.requirements,
        nodes: get('version', outline).output.nodes,
        review: get('version', review).output,
      },
    }
  }
  return {
    ...summary,
    status: b.status,
    stage: p.pending?.stage || Object.keys(p.active).at(-1) || 'queued',
    completed: ids.filter((s) => p.active[s]).length,
    total: ids.length,
    ...(b.status === 'failed'
      ? { error: '分析中断，请使用原任务重试或联系管理员。' }
      : b.status === 'blocked'
        ? { error: '目录评审发现需要人工确认的问题，已转交内部处理。' }
        : {}),
  }
}
export function retry(id, internal = false, enqueue = wake) {
  const b = atomic(() => {
    const b = get('bid', id)
    check(b.engine !== 4, '请在客户页面按包确认或重试')
    check(project(id).status !== 'running', '项目正在运行')
    check(b.status !== 'done' || b.result?.review !== project(id).active.review, '当前目录评审结果已同步')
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
function nextFix(p, b, stage) {
  const out = get('version', p.active[stage]).output
  const issues = out.issues
  const sig = hash(issues.map((i) => [i.target, i.node, i.source, i.message]).sort())
  if ((b.rounds[stage] || 0) >= p.policy.rounds || b.seen.includes(sig)) return
  const target = ids.find((s) => issues.some((i) => i.target === s))
  if (!target) return
  return {
    seen: [...b.seen, sig],
    rounds: { ...b.rounds, [stage]: (b.rounds[stage] || 0) + 1 },
    command: { stage: target, feedback: JSON.stringify(issues).slice(0, 6000) },
  }
}
async function processBid(b, slice = false) {
  if (b.engine === 4) return advanceAnalysis(b, slice)
  const id = b.id,
    p0 = project(id)
  await within(
    { mode: 'production', project: id, run: b.run, policy: p0.policy, started: b.started },
    async () => {
      let p = p0
      for (;;) {
        if ((p.status === 'failed' && p.pending) || p.status === 'checkpoint')
          p = await run(id, { resume: true }, slice)
        else if (b.command || !['blocked', 'done'].includes(p.status))
          p = await run(id, b.command || {}, slice)
        if (p.status === 'checkpoint') return
        if (p.status === 'done')
          return save(b, { status: 'done', finished: now(), result: p.active, command: null })
        const stage = 'review'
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
    log(latest, '分析中断', { error: message(e) })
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
          log(latest, '分析中断', { error: message(e) })
          save(latest, { status: 'failed', error: message(e), finished: now() })
        }
      }
    } finally {
      draining = false
    }
  })
}
export function recover() {
  const interrupted = new Set(
    list('call')
      .filter((c) => c.status === 'running' && c.provider !== 'offline' && !live(c.pid))
      .map((c) => c.project),
  )
  interruptCalls()
  for (const b of list('bid'))
    if (b.status === 'running' && !live(b.pid)) {
      if (b.engine === 4 && interrupted.has(b.id)) {
        interruptAnalysis(b)
        continue
      }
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
    const reviewId = p.active.review
    const issue =
      state === 'blocked' && reviewId ? find('version', reviewId)?.output.issues?.[0]?.message : null
    const running = rows.filter((c) => c.status === 'running' && c.attempt === a?.id)
    return {
      id: p.id,
      name: p.name,
      tenant: p.tenant || '内部',
      release: p.release,
      status: state,
      stage: p.pending?.stage || Object.keys(p.active).at(-1),
      current:
        b?.engine === 4 && !running.length
          ? b.packs
              .map(
                (x) =>
                  x.lot +
                  ' · ' +
                  ({
                    confirm: '报告已生成',
                    pending: '报告已生成',
                    unselected: '待选择',
                    done: '已完成',
                    running: '处理中',
                    blocked: '评审未通过',
                    failed: '已中断',
                  }[x.state] || x.state),
              )
              .join('、')
          : running
              .map((c) => c.label)
              .join('、')
              .slice(0, 120),
      completed: Object.keys(p.active),
      production: !!b && b.tenant !== 'admin:trial',
      created: p.created,
      updated: [b?.updated, p.updated, a?.updated].filter(Boolean).sort().at(-1),
      ms: Date.parse(ended) - Date.parse(started),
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
