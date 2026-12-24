import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { once } from 'node:events'
process.env.BID_DB = ':memory:'
process.env.BID_IGNORE_ENV = '1'
process.env.ANTHROPIC_AUTH_TOKEN = 'test-only'
process.env.BID_ADMIN_KEY = 'test-admin'
for (const k of ['LANGFUSE_PUBLIC_KEY', 'LANGFUSE_SECRET_KEY', 'LANGFUSE_BASE_URL']) delete process.env[k]
const { createProject, run, view, history, restore, exportDraft, standalone } =
  await import('../core/workflow.js')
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
  const input = structuredClone(d.fixtures.write)
  input.nodes[0].title = '已更改'
  await assert.rejects(() => execute('write', input), /评审版本/)
  input.requirements[0].quote = '不存在的事实'
  await assert.rejects(() => execute('outline', input), /原文/)
})
test('目录漏项暂停，手动重生成后才进入写作', async (t) => {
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
  assert.equal(view(p.id).active.write, undefined)
  await assert.rejects(run(p.id, { resume: true }), /评审未通过/)
  offline.outline = original
  assert.equal((await run(p.id, { stage: 'outline', feedback: review.issues[0].message })).status, 'done')
  assert.equal(history(p.id).filter((v) => v.stage === 'analyze').length, 1)
})
test('章节重写沿用其他章节，版本恢复后可续跑', async () => {
  const { id } = createProject({ markdown: sample })
  await run(id)
  const a = view(id),
    prev = a.results.write.chapters
  assert.ok(exportDraft(id).includes('待补充'))
  await run(id, { stage: 'write', node: 'N2', feedback: '补充材料' })
  const next = view(id)
  assert.equal(next.active.review, a.active.review)
  assert.notEqual(next.active.write, a.active.write)
  assert.deepEqual(
    next.results.write.chapters.filter((c) => c.node !== 'N2'),
    prev.filter((c) => c.node !== 'N2'),
  )
  assert.deepEqual(
    get('version', next.active.write).calls.map((c) => c.label),
    ['N2'],
  )
  restore(id, a.active.write)
  assert.equal(view(id).active.assess, undefined)
  await run(id, { resume: true })
  assert.equal(view(id).active.write, a.active.write)
  await assert.rejects(run(id, { stage: 'outline', basedOn: 'older' }), /版本/)
})
test('模拟第三章请求失败，断点续跑跳过完成章节，网关失败不切换模板', async (t) => {
  const original = globalThis.fetch,
    called = []
  t.after(() => {
    globalThis.fetch = original
  })
  globalThis.fetch = async (url, options) => {
    const n = JSON.parse(JSON.parse(options.body).messages[0].content).node.id
    called.push(n)
    if (called.length === 3) return new Response('error', { status: 503 })
    return Response.json({ content: [{ type: 'text', text: JSON.stringify({ body: '返回正文 ' + n }) }] })
  }
  const { id } = createProject({ markdown: sample })
  await assert.rejects(run(id, { configs: { write: { provider: 'anthropic' } } }), /503/)
  assert.deepEqual(view(id).progress, ['N1', 'N2'])
  assert.equal(view(id).active.write, undefined)
  await run(id, { resume: true })
  assert.deepEqual(called, ['N1', 'N2', 'N3', 'N3', 'N4', 'N5'])
  assert.equal(view(id).results.write.chapters[0].body, '返回正文 N1')
  assert.equal(view(id).status, 'blocked')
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
  await assert.rejects(evaluate({ stage: 'write', baseline: first.id }), /相同/)
})
test('六套测评都有固定输入和明细，评审与评估含故障注入', async () => {
  for (const stage of [...Object.keys(d.fixtures), 'e2e']) {
    const r = await evaluate({ stage })
    assert.equal(r.failures, 0)
    assert.equal(r.cases.length, 2)
    if (['assess', 'review'].includes(stage)) {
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
  assert.equal(advances, 8)
  assert.equal((await invoke(() => route('GET', 'projects/' + p.id))).status, 'done')
})
test('本地 HTTP API 支持任务轮询、独立调用、导出，拒绝不同源页面', async (t) => {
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
  assert.match(
    await fetch(base + 'projects/' + p.id + '/draft.md', {
      headers: { Authorization: 'Bearer test-admin' },
    }).then((r) => r.text()),
    /应急保障方案/,
  )
})
