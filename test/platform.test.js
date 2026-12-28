import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
Object.assign(process.env, {
  BID_DB: ':memory:',
  BID_IGNORE_ENV: '1',
  BID_ADMIN_KEY: 'admin-fixture',
  BID_STAFF: '{"reviewer":"reviewer-test"}',
  BID_CLIENTS: '{"alpha":"user-a-test","beta":"user-b-test"}',
  ANTHROPIC_AUTH_TOKEN: '',
  OPENAI_API_KEY: '',
})
const { app } = await import('../server/app.js')
const { get, put, list } = await import('../core/store.js')
const { view, run, trace, createProject } = await import('../core/workflow.js')
const { recover, status, submit, policy, activate, newRelease, retry, activeRelease } =
  await import('../core/bids.js')
const { offline, replayCall } = await import('../core/agents.js')
const { totals, within, recordCall, interruptCalls } = await import('../core/ledger.js')
const { evaluate, seed } = await import('../core/eval.js')
const markdown = readFileSync('samples/maintenance.md', 'utf8')
const input = { action: 'submit', filename: '运维招标.md', key: 'example-idempotency', markdown }
async function finish(id) {
  for (let i = 0; i < 400; i++) {
    const b = get('bid', id)
    if (!['queued', 'running'].includes(b.status)) return b
    await wait(15)
  }
  throw Error('未完成')
}
test('U01 U02 U06 U12 客户只提交一次，校验身份、幂等、断线查询、分析结果及权限边界', async (t) => {
  const server = (await app()).listen(0, '127.0.0.1')
  t.after(() => server.close())
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  const post = (body, key = 'user-a-test') =>
    fetch(base + '/v1/bids', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  assert.equal((await post(input, 'bad')).status, 401)
  assert.equal((await post({ ...input, markdown: '  ' })).status, 400)
  assert.equal((await post({ ...input, markdown: '# 无正文' })).status, 400)
  const res = await post(input)
  assert.equal(res.status, 202)
  const { id } = await res.json()
  assert.equal((await (await post(input)).json()).id, id)
  assert.equal((await post({ ...input, markdown: markdown + 'x' })).status, 409)
  const pending = await finish(id)
  assert.equal(pending.status, 'confirm')
  const { lot, revision } = pending.packs[0]
  assert.equal(pending.packs[0].active.outline, undefined)
  assert.ok((await post({ action: 'confirm', id, lot, revision })).ok)
  const job = await finish(id)
  assert.equal(job.status, 'done', job.error)
  for (const action of ['status', 'retry'])
    assert.equal((await post({ action, id }, 'user-b-test')).status, 404)
  const result = await (await post({ action: 'status', id })).json()
  assert.equal(result.status, 'done')
  const detailResult = await (await post({ action: 'analysis', id, lot })).json()
  assert.equal(detailResult.review, null)
  assert.equal(result.stage, 'outline')
  assert.doesNotMatch(JSON.stringify(detailResult), /model|prompt|config|secret|api\/|usage/i)
  assert.doesNotMatch(JSON.stringify(result), /model|prompt|config|secret|api\/|usage/i)
  assert.equal((await post({ action: 'download', id })).status, 400)
  assert.deepEqual(
    detailResult.nodes.map((n) => n.title),
    ['报价表', '设备运维方案', '应急响应方案'],
  )
  assert.ok(detailResult.draft.requirements.every((r) => markdown.includes(r.quote)))
  for (const path of [
    '/api/projects',
    '/api/projects/' + id + '/trace',
    '/api/versions/' + job.packs[0].result.outline,
  ]) {
    assert.equal((await fetch(base + path, { headers: { Authorization: 'Bearer user-a-test' } })).status, 401)
  }
  const readOnly = { Authorization: 'Bearer reviewer-test' }
  assert.equal((await fetch(base + '/api/overview', { headers: readOnly })).status, 200)
  assert.equal((await fetch(base + '/api/runs/test', { headers: readOnly })).status, 403)
  assert.equal(
    (
      await fetch(base + '/api/settings', {
        method: 'POST',
        headers: { ...readOnly, 'Content-Type': 'application/json' },
        body: '{}',
      })
    ).status,
    403,
  )
  const detail = await fetch(base + '/api/projects/' + id + '/trace', {
    headers: { Authorization: 'Bearer admin-fixture' },
  })
  assert.equal(detail.status, 200)
  assert.equal((await detail.json()).calls.length, 3)
  assert.ok(list('audit').some((a) => !a.allowed))
  assert.throws(() => retry(id, true), /按包/)
  await assert.rejects(run(id, { stage: 'outline', feedback: '校对' }), /客户页面/)
  assert.equal(status(get('bid', id)).packs[0].confirmation, detailResult.confirmation)
})
test('U05 目录缺项仅修订目录并重新评审，保留问题、证据和调用记录', async (t) => {
  const plan = offline.outline
  offline.outline = (x) => {
    const v = plan(x)
    if (!x.feedback) v.nodes.pop()
    return v
  }
  t.after(() => (offline.outline = plan))
  const { id } = submit('repair', input, undefined, 1)
  const b = await finish(id)
  assert.equal(b.status, 'done', b.error)
  assert.equal(b.rounds.review, 1)
  const p = view(id)
  const reviews = p.history.filter((v) => v.stage === 'review')
  assert.equal(reviews.length, 2)
  assert.ok(p.results.review.passed)
  const [issue] = get('version', reviews[1].id).output.issues
  assert.equal(issue.target, 'outline')
  assert.ok(p.sections.some((s) => s.id === issue.source))
  assert.match(issue.message, /应急响应方案/)
  assert.deepEqual(
    trace(id).calls.map((c) => c.stage),
    ['analyze', 'outline', 'review', 'outline', 'review'],
  )
  const original = trace(id).calls.find((c) => c.stage === 'outline')
  const replay = await replayCall(original.id, { provider: 'offline' })
  assert.equal(replay.usage.count, 1)
  assert.deepEqual(replay.input, original.input)
  assert.equal(trace(id).calls.length, 5)
  assert.deepEqual(view(id).active, p.active)
})
test('U04 重复目录问题停止修复，保留待处理状态', async (t) => {
  const outline = offline.outline
  offline.outline = (x) => ({ nodes: outline(x).nodes.slice(1) })
  t.after(() => (offline.outline = outline))
  const { id } = submit('broken', { ...input }, undefined, 1)
  const b = await finish(id)
  assert.equal(b.status, 'blocked')
  assert.equal(status(b).result, undefined)
  assert.equal(b.rounds.review, 1)
})
test('U07 评审中断恢复保留分析和目录，重复恢复不多跑', async (t) => {
  const review = offline.review
  offline.review = () => {
    throw Error('模拟中断')
  }
  t.after(() => (offline.review = review))
  const { id } = submit('resume', input, undefined, 1)
  const b = await finish(id)
  assert.equal(b.status, 'failed')
  offline.review = review
  put('bid', { ...b, status: 'running', pid: -1 })
  recover()
  const after = await finish(id)
  assert.equal(after.status, 'done', after.error)
  recover()
  assert.deepEqual(
    trace(id).calls.map((c) => c.stage),
    ['analyze', 'outline', 'review', 'review'],
  )
  assert.equal(status(after).result.review.passed, true)
})
test('U08 U09 失败重试保留快照和用量，恢复不重复计费，凭据隐藏', async () => {
  const run = 'price-test',
    c = { provider: 'anthropic', model: 'sample' }
  let attempt = 0
  await within(
    {
      run,
      mode: 'production',
      policy: { retries: 1, rates: { sample: { currency: 'CNY', input: 10, output: 20, cache: 5 } } },
    },
    () =>
      recordCall('analyze', 'S001', c, {}, async (update) => {
        update({
          rawResponse: 'Bearer longmocktoken000000',
          usage: { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 30 },
        })
        if (!attempt++) throw Error('HTTP 503')
        return { output: { ok: true } }
      }),
  )
  const rows = list('call').filter((r) => r.run === run)
  const u = totals([...rows, ...rows])
  assert.equal(u.count, 2)
  assert.equal(u.failed, 1)
  assert.equal(u.tokens, 360)
  assert.equal(u.costs.CNY, 0.0043)
  assert.doesNotMatch(JSON.stringify(rows), /longmocktoken/)
  const bad = put(
    'call',
    { run, status: 'running', mode: 'production', pid: -1, provider: 'anthropic' },
    true,
  )
  interruptCalls()
  interruptCalls()
  assert.equal(get('call', bad.id).status, 'failed')
  assert.equal(totals(list('call').filter((r) => r.run === run)).missing, 1)
})
test('U10 U11 本地候选版本、发布门槛、冻结配置与独立报告', async () => {
  await seed()
  const initial = activeRelease()
  const r = newRelease({ name: '离线回归', configs: initial.configs })
  const wrong = await evaluate({ stage: 'analyze', release: r.id })
  assert.throws(() => activate({ id: r.id, report: wrong.id }), /端到端/)
  const good = await evaluate({ stage: 'e2e', release: r.id })
  assert.equal(
    good.cases.every(
      (c) =>
        c.metrics['全流程完成率'].score === 100 && c.results.at(-1)?.stage === 'outline' && c.traceComplete,
    ),
    true,
  )
  activate({ id: r.id, report: good.id })
  assert.equal(activeRelease().id, r.id)
  const { id } = submit('release', input)
  await finish(id)
  assert.equal(view(id).release, r.id)
  assert.equal(
    trace(id).calls.every((c) => c.mode === 'production'),
    true,
  )
})
