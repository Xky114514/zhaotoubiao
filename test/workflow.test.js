import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { once } from 'node:events'
process.env.BID_DB = ':memory:'
process.env.BID_IGNORE_ENV = '1'
process.env.ANTHROPIC_AUTH_TOKEN = 'test-only'
process.env.BID_ADMIN_KEY = 'test-admin'
for (const k of ['LANGFUSE_PUBLIC_KEY', 'LANGFUSE_SECRET_KEY', 'LANGFUSE_BASE_URL']) delete process.env[k]
const { createProject, run, view, history, restore, standalone } = await import('../core/workflow.js')
const { split, classify } = await import('../core/source.js')
const { execute, offline } = await import('../core/agents.js')
const { get, scoped } = await import('../core/store.js')
const { publish, evaluate, candidate, seed } = await import('../core/eval.js')
const { initialize, route } = await import('../api/entry.js')
const { app } = await import('../server/app.js')
const sample = readFileSync(new URL('../samples/campus.md', import.meta.url), 'utf8')
await seed()
const d = get('dataset', 'demo-campus')
test('标题优先，正文兜底，冲突保留，原文无重复，代码块不切分', () => {
  const md =
    '说明\n\n# 评分办法\n须提供证明材料\n~~~\n# 子标题\n~~~\n## 条件\n服务范围为半径三公里\n\n附录\n===\n未明确\n'
  const ss = split(md)
  assert.equal(ss.map((s) => s.raw).join(''), md)
  assert.deepEqual(
    ss.map((s) => s.tag),
    ['待分类', '评分办法', '采购需求', '待分类'],
  )
  assert.equal(classify('其他', '服务范围、付款方式').via, '匹配冲突')
  assert.equal(new Set(ss.map((s) => s.id)).size, 4)
  assert.deepEqual(ss[2].path, ['评分办法', '条件'])
  assert.throws(() => split('  '))
})
test('单个 Agent 能独立复跑并检测篡改的输入', async () => {
  for (const stage of Object.keys(d.fixtures)) {
    const version = await standalone(stage, d.fixtures[stage])
    assert.equal(version.mode, 'standalone')
    assert.ok(version.output)
  }
  const input = structuredClone(d.fixtures.review)
  input.nodes[0].title = '已更改'
  assert.equal((await execute('review', input)).output.passed, false)
  input.requirements[0].quote = '不存在的事实'
  await assert.rejects(() => execute('outline', input), /原文/)
})
test('目录漏项暂停，手动修正后重新评审', async (t) => {
  const p = createProject({ markdown: sample })
  const original = offline.outline
  t.after(() => {
    offline.outline = original
  })
  offline.outline = (x) => ({ nodes: original(x).nodes.slice(1) })
  assert.equal((await run(p.id)).status, 'blocked')
  const review = view(p.id).results.review
  assert.equal(review.passed, false)
  assert.ok(review.issues.some((i) => i.target === 'outline'))
  assert.equal(view(p.id).status, 'blocked')
  await assert.rejects(run(p.id, { resume: true }), /评审未通过/)
  offline.outline = original
  assert.equal((await run(p.id, { stage: 'outline', feedback: review.issues[0].message })).status, 'done')
  assert.equal(history(p.id).filter((v) => v.stage === 'analyze').length, 1)
})
test('流程终止于目录评审，修订和恢复保留上游版本', async () => {
  const { id } = createProject({ markdown: sample })
  const a = await run(id)
  assert.equal(a.status, 'done')
  assert.deepEqual(Object.keys(a.active), ['analyze', 'outline', 'review'])
  assert.deepEqual(Object.keys(d.fixtures), Object.keys(a.active))
  for (const stage of ['write', 'assess']) {
    await assert.rejects(run(id, { stage }))
    await assert.rejects(run(id, { stage: 'analyze', through: stage }))
    await assert.rejects(standalone(stage, {}))
    await assert.rejects(evaluate({ stage }))
  }
  await assert.rejects(run(id, { stage: 'review', node: 'N2' }))
  const next = await run(id, { stage: 'outline', feedback: '核对材料清单' })
  assert.equal(next.active.analyze, a.active.analyze)
  assert.notEqual(next.active.review, a.active.review)
  assert.equal(restore(id, a.active.outline).status, 'paused')
  assert.equal(view(id).active.review, undefined)
  assert.equal((await run(id, { resume: true })).status, 'done')
  assert.equal(restore(id, a.active.review).status, 'done')
  assert.deepEqual(view(id).active, a.active)
  await assert.rejects(run(id, { stage: 'outline', basedOn: 'older' }), /版本/)
})
test('模拟分析第二批失败，断点续跑跳过完成批次，网关失败不切换模板', async (t) => {
  const original = globalThis.fetch,
    called = []
  t.after(() => {
    globalThis.fetch = original
  })
  globalThis.fetch = async (url, options) => {
    const { sections } = JSON.parse(JSON.parse(options.body).messages[0].content)
    const section = sections[0]
    called.push(section.id)
    if (called.length === 2) return new Response('error', { status: 503 })
    const quote = section.raw.slice(-20).trim()
    const requirements = [{ source: section.id, kind: section.tag, text: quote, quote }]
    return Response.json({ content: [{ type: 'text', text: JSON.stringify({ requirements }) }] })
  }
  const { id } = createProject({
    markdown: '# 采购需求\n' + '材料'.repeat(3000) + '\n## 商务条款\n' + '期限'.repeat(3000),
  })
  await assert.rejects(run(id, { configs: { analyze: { provider: 'anthropic' } } }), /503/)
  assert.deepEqual(view(id).progress, ['S001'])
  assert.equal(view(id).active.analyze, undefined)
  await run(id, { resume: true })
  assert.deepEqual(called, ['S001', 'S002', 'S002'])
  assert.equal(view(id).results.analyze.requirements.length, 2)
  assert.equal(view(id).status, 'done')
})
test('冻结样本前需人工核对，重复发布不会覆盖历史', async () => {
  const { id } = createProject({ markdown: sample })
  await run(id)
  const c = candidate(id)
  await assert.rejects(publish(c), /人工核对/)
  const a = await publish({ ...c, confirmed: true })
  const b = await publish({ ...c, confirmed: true })
  assert.equal(a.id, b.id)
  const first = await evaluate({ stage: 'outline', datasets: [a.id] })
  const second = await evaluate({ stage: 'outline', datasets: [a.id], baseline: first.id })
  assert.equal(second.delta, 0)
  await assert.rejects(evaluate({ stage: 'review', baseline: first.id }), /相同/)
})
test('四套测评都有固定输入和明细，评审含故障注入', async () => {
  for (const stage of [...Object.keys(d.fixtures), 'e2e']) {
    const r = await evaluate({ stage })
    assert.equal(r.failures, 0)
    assert.equal(r.cases.length, 2)
    if (stage === 'review') {
      assert.equal(r.cases[0].results.length, 2)
      assert.equal(r.cases[0].metrics['已知缺陷检出率'].score, 100)
    }
  }
})
test('Vercel 分段运行跨多次请求保留进度，局部断点可继续', async () => {
  let docs = {}
  const invoke = (fn) => scoped(docs, fn)
  await invoke(initialize)
  const [p] = await invoke(() => route('GET', 'projects'))
  let t = await invoke(() => route('POST', 'projects/' + p.id + '/run', { stage: 'analyze' }))
  let advances = 0
  while (t.advance && advances < 15) {
    docs = JSON.parse(JSON.stringify(docs))
    t = await invoke(() => route('POST', 'tasks/' + t.id + '/advance'))
    advances++
  }
  assert.equal(t.status, 'done')
  assert.equal(advances, 2)
  for (const suffix of ['draft.md', 'draft.docx'])
    await assert.rejects(
      invoke(() => route('GET', 'projects/' + p.id + '/' + suffix)),
      /无效/,
    )
  assert.equal((await invoke(() => route('GET', 'projects/' + p.id))).status, 'done')
})
test('本地 HTTP API 支持任务轮询和独立调用，拒绝跨站与旧导出请求', async (t) => {
  const server = (await app()).listen(0, '127.0.0.1')
  t.after(() => server.close())
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port + '/api/'
  const post = (path, data) =>
    fetch(base + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-admin' },
      body: JSON.stringify(data),
    }).then((r) => r.json())
  const read = (path) =>
    fetch(base + path, { headers: { Authorization: 'Bearer test-admin' } }).then((r) => r.json())
  assert.equal((await fetch(base + 'projects', { headers: { origin: 'http://bad.invalid' } })).status, 403)
  assert.ok(!JSON.stringify(await read('meta')).includes('test-only'))
  const p = await post('projects', { markdown: sample })
  for (const [url, data] of [
    ['projects/' + p.id + '/run', {}],
    ['agents/review', { input: d.fixtures.review }],
  ]) {
    let t = await post(url, data)
    for (let i = 0; i < 20 && t.status === 'running'; i++) t = await read('tasks/' + t.id)
    assert.equal(t.status, 'done')
  }
  assert.deepEqual(Object.keys((await read('meta')).prompts), ['analyze', 'outline', 'review'])
  for (const stage of ['write', 'assess'])
    assert.equal((await post('agents/' + stage, { input: {} })).error, '无效的 Agent')
  for (const path of [
    'projects/' + p.id + '/draft.md',
    'projects/' + p.id + '/draft.docx',
    'delivery/example',
  ]) {
    const removed = await fetch(base + path, { headers: { Authorization: 'Bearer test-admin' } })
    assert.equal(removed.status, 404)
  }
  assert.equal((await post('projects/' + p.id + '/deliver', {})).error, '接口不存在')
})
