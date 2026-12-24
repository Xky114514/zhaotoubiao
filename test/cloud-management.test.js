import test from 'node:test'
import assert from 'node:assert/strict'
Object.assign(process.env, {
  BID_DB: ':memory:',
  BID_IGNORE_ENV: '1',
  BID_ENABLE_LANGFUSE: 'false',
  ANTHROPIC_AUTH_TOKEN: '',
  OPENAI_API_KEY: '',
})
const { route, initialize } = await import('../api/entry.js')
const { scoped, put } = await import('../core/store.js')
const read = (path) => route('GET', path)
const post = (path, data) => route('POST', path, data)

test('云端管理：隔离存储、设置、样本、测评报告与版本发布', async () => {
  const docs = {}
  await scoped(docs, async () => {
    await initialize()
    const { release, policy } = await read('settings')
    await assert.rejects(post('settings', { ...policy, parallel: 0 }))
    await post('settings', { ...policy, maxCalls: 30 })
    const candidate = await post('releases', { name: '回归测试', configs: release.configs })
    await assert.rejects(post('probe', { provider: 'offline' }), /网关模型/)
    const [{ id }] = await read('projects')
    const sample = await read('projects/' + id + '/candidate')
    await post('datasets', { ...sample, project: id, confirmed: true })
    assert.ok((await read('datasets')).length >= 2)
    const task = await post('evaluations', {
      stage: 'e2e',
      release: candidate.id,
      datasets: ['demo-campus', 'demo-maintenance'],
    })
    const report = await read('evaluations/' + task.resultId)
    assert.equal((await read('evaluations'))[0].count, 2)
    assert.ok((await read('runs/' + report.cases[0].run)).length)
    await post('activate', { id: candidate.id, report: report.id })
  })
  await scoped(JSON.parse(JSON.stringify(docs)), async () => {
    const { id } = await read('release')
    assert.notEqual(id, 'default')
    const { markdown } = await read('datasets/demo-campus')
    const p = await post('projects', { name: '新项目', markdown, release: id })
    assert.equal(p.release, id)
    assert.equal(p.policy.maxCalls, 30)
    assert.equal(p.configs.analyze.provider, 'offline')
    assert.ok((await read('overview')).usage.eval)
  })
})
test('云端问题库保留复核依据', () =>
  scoped({}, async () => {
    put('version', { stage: 'review', output: { issues: [{ title: '待补充' }] } }, true)
    const [{ id }] = await read('issues')
    const patch = { state: '已复核', owner: '测试', note: '' }
    await assert.rejects(post('issues/' + id, patch), /复核依据/)
    await post('issues/' + id, { ...patch, note: '已核对' })
    assert.equal((await read('issues'))[0].note, '已核对')
  }))
