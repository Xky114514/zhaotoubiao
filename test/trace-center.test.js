import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { traceTree, visibleTree, timeRange, ancestors } from '../web/trace-data.js'

Object.assign(process.env, {
  BID_IGNORE_ENV: '1',
  BID_DB: ':memory:',
  BID_ADMIN_KEY: 'trace-only',
  BID_ENABLE_LANGFUSE: 'false',
  ANTHROPIC_AUTH_TOKEN: '',
  OPENAI_API_KEY: '',
})
const { projectTrace } = await import('../core/trace.js')
const { createProject, run } = await import('../core/workflow.js')
const { put, get } = await import('../core/store.js')
const { offline } = await import('../core/agents.js')
const { submit } = await import('../core/bids.js')
const { app } = await import('../server/app.js')
const markdown = readFileSync('samples/maintenance.md', 'utf8')
const at = (ms) => new Date(1700000000000 + ms).toISOString()
const project = () => createProject({ name: '链路测试', markdown })
test('生产退回和并行分组能追到被采纳的交付版本，不重复统计复用章节', async (t) => {
  const write = offline.write
  t.after(() => {
    offline.write = write
  })
  let changed = false
  offline.write = (x) => {
    const v = write(x)
    if (!changed && x.node.id === 'N3') {
      changed = true
      v.body = v.body.replace('2 小时内到场', '4 小时内到场')
    }
    return v
  }
  const { id } = submit('qa', { key: 'trace-test-01', filename: '测试.md', markdown })
  for (let i = 0; i < 150 && ['queued', 'running'].includes(get('bid', id).status); i++) await sleep(20)
  const data = projectTrace(id)
  assert.equal(data.status, 'done')
  assert.equal(data.nodes.length, new Set(data.nodes.map((n) => n.id)).size)
  const { map, rows, task } = traceTree(data)
  const decision = rows.find((n) => n.kind === 'decision')
  assert.match(decision.action, /应急响应方案/)
  assert.match(decision.reason, /4小时/)
  const correction = map.get(decision.resolvedBy)
  assert.equal(correction.stage, 'write')
  assert.equal(correction.number, 2)
  assert.equal(map.get(decision.verifiedBy).status, 'done')
  assert.ok(correction.links.includes(decision.id))
  const batch = correction.children.find((n) => n.kind === 'parallel')
  assert.equal(batch.children.length, 3)
  assert.equal(batch.children.filter((n) => n.reuse).length, 2)
  const [first] = batch.children
  assert.ok(map.get(first.links[0]).call)
  assert.ok(projectTrace(id, first.id).input.sections.length)
  assert.equal(task.usage.models, 0)
  assert.equal(task.revisions, 1)
  assert.equal(rows.filter((n) => n.call).length, 9)
  assert.ok(map.get(task.delivery).links.includes(correction.id))
  assert.equal(projectTrace(id, task.delivery).body, undefined)
  assert.equal(data.pipeline.at(-1).status, 'done')
})
test('手动重写保留跨批次依赖，断点和历史版本可定位', async () => {
  const { id } = project()
  const slice = await run(id, {}, true)
  assert.equal(slice.status, 'checkpoint')
  assert.equal(projectTrace(id).pipeline.find((p) => p.stage === 'outline').status, 'checkpoint')
  await run(id, { resume: true })
  await run(id, { stage: 'write', node: 'N2', feedback: '补充应急说明' })
  const tree = traceTree(projectTrace(id))
  assert.equal(tree.runs.length, 2)
  assert.ok(tree.rows.some((n) => n.title === '断点恢复'))
  const latest = tree.runs[0]
  const step = latest.children.find((n) => n.stage === 'write')
  assert.ok(step.previous)
  assert.notEqual(tree.map.get(step.previous).run, step.run)
  assert.ok(step.links.some((k) => tree.map.get(k)?.run !== step.run))
  assert.equal(projectTrace(id, step.id).feedback, '补充应急说明')
  const visible = visibleTree(tree, { scope: latest.run, query: '应急响应', open: new Set() })
  assert.ok(visible.length >= 3)
  assert.ok(visible.every((r) => r.n.run === latest.run))
})
test('摘要不传请求正文，详情校验所属任务并按后台权限脱敏，旧接口仍可访问', async (t) => {
  const server = (await app()).listen(0, '127.0.0.1')
  t.after(() => server.close())
  await once(server, 'listening')
  const { id } = project(),
    other = project()
  const req = (path, auth = true) =>
    fetch('http://127.0.0.1:' + server.address().port + '/api/projects/' + path, {
      headers: auth ? { Authorization: 'Bearer trace-only' } : {},
    })
  const c = {
    project: id,
    stage: 'write',
    label: '模拟',
    run: 'qa',
    provider: 'openai',
    model: 'sample',
    started: at(20),
    ms: 25,
    invocation: 'r1',
    input: { sections: [{ raw: 'private-unique' }] },
    request: { model: 'sample', secret: 'trace-only' },
    rawResponse: 'private-unique',
    system: 'private-unique',
  }
  const a = put('call', { ...c, status: 'failed', error: '请求超时' }, true)
  const b = put(
    'call',
    { ...c, started: at(55), retry: 1, status: 'done', tokens: { total: 42 }, cost: 0.1, currency: 'CNY' },
    true,
  )
  const path = id + '/trace/summary'
  assert.equal((await req(path, false)).status, 401)
  const data = await (await req(path)).json()
  assert.doesNotMatch(JSON.stringify(data), /private-unique|rawResponse|"request"/)
  const tree = traceTree(data)
  assert.equal(tree.map.get(a.id).resolvedBy, b.id)
  assert.equal(tree.task.usage.tokens, 42)
  assert.equal(tree.task.usage.missing, 1)
  assert.equal(tree.task.usage.costs.CNY, 0.1)
  const suffix = '/trace/nodes/' + b.id
  assert.equal((await req(other.id + suffix)).status, 404)
  const detail = await (await req(id + suffix)).json()
  assert.equal(detail.rawResponse, 'private-unique')
  assert.equal(detail.request.secret, '[已隐藏]')
  assert.equal((await (await req(id + '/trace')).json()).calls.length, 2)
})
test('多 Agent 扩展保留父子、依赖和类型化详情，未接入时不显示', async () => {
  const { id } = project()
  await run(id, { through: 'analyze' })
  const a = projectTrace(id).nodes.find((n) => n.kind === 'agent')
  const attempt = get('attempt', a.id)
  assert.equal(attempt.spans, undefined)
  const attrs = {
    subagent: { caller: '分析', assignment: '检索' },
    mcp: { server: 'tool', tool: 'read', arguments: { key: 1 } },
    retrieval: { collection: '历史项目', query: '到场', matches: [{ score: 0.8 }] },
    human: { reason: '审核', feedback: '通过', waitMs: 50 },
    input: { instructions: '核对原文' },
  }
  const spans = Object.fromEntries(
    Object.entries(attrs).map(([kind, attributes]) => [
      kind,
      {
        id: kind,
        title: kind,
        kind,
        attributes,
        status: 'done',
        input: '样例',
        output: '结果',
        parentId: kind === 'subagent' ? a.id : 'subagent',
        links: kind === 'mcp' ? ['retrieval'] : [],
      },
    ]),
  )
  put('attempt', { ...attempt, spans })
  const summary = projectTrace(id)
  assert.doesNotMatch(JSON.stringify(summary), /历史项目/)
  const { map } = traceTree(summary)
  assert.deepEqual(ancestors(map.get('mcp'), map).slice(-2), [a.id, 'subagent'])
  assert.ok(map.get('retrieval').down.includes('mcp'))
  for (const [kind, v] of Object.entries(attrs)) assert.deepEqual(projectTrace(id, kind).attributes, v)
})
test('大批量时间线按真实跨度计算，异常筛选保留祖先节点', () => {
  const rows = Array.from({ length: 800 }, (_, i) => ({
    id: 'id' + i,
    kind: 'model',
    title: 'step ' + i,
    parentId: 'a',
    status: i === 405 ? 'failed' : 'done',
    started: at(i),
    ms: 200,
    tokens: 10,
    cost: 0,
  }))
  const tree = traceTree({
    nodes: [{ id: 'task', kind: 'task' }, { id: 'a', kind: 'agent', title: '正文' }, ...rows],
  })
  const all = visibleTree(tree, { open: new Set(['a']) })
  assert.equal(timeRange(all, Date.now()).span, 999)
  assert.equal(tree.task.usage.tokens, 8000)
  assert.deepEqual(
    visibleTree(tree, { errors: true, open: new Set() }).map((x) => x.n.id),
    ['a', 'id405'],
  )
})
