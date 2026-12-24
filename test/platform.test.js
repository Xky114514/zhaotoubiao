import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { unzipSync, strFromU8 } from 'fflate'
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
test('U01 U02 U06 U12 客户只提交一次，校验身份、幂等、断线查询、交付及权限边界', async (t) => {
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
  const job = await finish(id)
  assert.equal(job.status, 'done', job.error)
  for (const action of ['status', 'download', 'retry'])
    assert.equal((await post({ action, id }, 'user-b-test')).status, 404)
  const result = await (await post({ action: 'status', id })).json()
  assert.equal(result.status, 'pending')
  assert.ok(result.pending.some((s) => s.includes('报价')))
  assert.doesNotMatch(JSON.stringify(result), /model|prompt|config|secret|api\/|usage/i)
  const fetchFile = async () => Buffer.from(await (await post({ action: 'download', id })).arrayBuffer())
  const bytes = await fetchFile()
  assert.deepEqual(bytes, await fetchFile())
  const xml = strFromU8(unzipSync(bytes)['word/document.xml'])
  assert.match(xml, /投标文件初稿/)
  assert.match(xml, /待补充/)
  assert.doesNotMatch(xml, /我公司已取得|投标报价为 36|user-a-test|Prompt/)
  const delivery = get('delivery', job.delivery)
  assert.equal(delivery.records.length, 13)
  for (const path of [
    '/api/projects',
    '/api/projects/' + id + '/trace',
    '/api/delivery/' + delivery.id,
    '/api/versions/' + delivery.active.write,
  ]) {
    assert.equal((await fetch(base + path, { headers: { Authorization: 'Bearer user-a-test' } })).status, 401)
  }
  const readOnly = { Authorization: 'Bearer reviewer-test' }
  assert.equal((await fetch(base + '/api/overview', { headers: readOnly })).status, 200)
  assert.equal((await fetch(base + '/api/delivery/' + delivery.id, { headers: readOnly })).status, 403)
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
  assert.equal((await detail.json()).calls.length, 7)
  assert.ok(list('audit').some((a) => !a.allowed))
  assert.throws(() => retry(id, true), /已交付/)
  await run(id, { stage: 'write', node: 'N3', feedback: '校对' })
  retry(id, true)
  const newer = await finish(id)
  assert.equal(newer.version, 2)
  assert.notEqual(newer.delivery, job.delivery)
  assert.equal(get('delivery', job.delivery).body, bytes.toString('base64'))
})
test('U05 误写 4 小时只重跑应急章节，保留初始问题及证据', async (t) => {
  const write = offline.write
  let first = true
  offline.write = (x) => {
    const v = write(x)
    if (x.node.id === 'N3' && first) {
      first = false
      v.body = v.body.replace('2 小时内到场', '4 小时内到场')
    }
    return v
  }
  t.after(() => (offline.write = write))
  const { id } = submit('repair', { ...input })
  const b = await finish(id)
  assert.equal(b.status, 'done', b.error)
  assert.equal(b.rounds.assess, 1)
  const p = view(id),
    w = p.history.filter((v) => v.stage === 'write')
  assert.equal(w.length, 2)
  assert.deepEqual(
    get('version', w[0].id).calls.map((c) => c.label),
    ['N3'],
  )
  assert.equal(p.results.assess.passed, true)
  const issue = get('version', p.history.filter((v) => v.stage === 'assess')[1].id).output.issues.find(
    (i) => i.severity === 'critical',
  )
  assert.equal(issue.source, 'S002')
  assert.match(issue.paragraph, /N3/)
  assert.match(p.results.write.chapters[2].body, /2 小时内到场/)
  assert.equal(trace(id).calls.length, 9)
  const original = trace(id).calls.find((c) => c.label === 'N3')
  const replay = await replayCall(original.id, { provider: 'offline' })
  assert.equal(replay.usage.count, 1)
  assert.deepEqual(replay.input, original.input)
  assert.equal(trace(id).calls.length, 9)
  assert.deepEqual(view(id).active, p.active)
})
test('U04 重复目录问题停止修复，不交付残稿', async (t) => {
  const outline = offline.outline
  offline.outline = (x) => ({ nodes: outline(x).nodes.slice(1) })
  t.after(() => (offline.outline = outline))
  const { id } = submit('broken', { ...input })
  const b = await finish(id)
  assert.equal(b.status, 'blocked')
  assert.equal(b.delivery, undefined)
  assert.equal(
    trace(id).calls.some((c) => c.stage === 'write'),
    false,
  )
})
test('U07 独立章节并发，中断恢复保留有效章节，重复恢复只交付一次', async (t) => {
  const write = offline.write
  offline.write = (x) => {
    if (x.node.id === 'N2') throw Error('模拟中断')
    return write(x)
  }
  t.after(() => (offline.write = write))
  const { id } = submit('resume', input)
  const b = await finish(id)
  assert.equal(b.status, 'failed')
  offline.write = write
  put('bid', { ...b, status: 'running', pid: -1 })
  recover()
  const after = await finish(id)
  assert.equal(after.status, 'done', after.error)
  recover()
  assert.equal(list('delivery').filter((d) => d.project === id).length, 1)
  assert.deepEqual(
    trace(id)
      .calls.filter((c) => c.stage === 'write')
      .map((c) => c.label)
      .sort(),
    ['N1', 'N2', 'N2', 'N3'],
  )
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
    good.cases.every((c) => c.metrics['文件交付率'].score === 100 && c.traceComplete),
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
