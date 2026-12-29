import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import test from 'node:test'
import { readFileSync } from 'node:fs'

Object.assign(process.env, {
  BID_IGNORE_ENV: '1',
  BID_DB: ':memory:',
  BID_FEED_URL: '',
  BID_FEED_FILE: '',
  BID_MCP_URL: '',
  BID_MCP_PROFILE_FILE: '',
  BID_ENABLE_LANGFUSE: '',
  OPENAI_API_KEY: '',
  ANTHROPIC_AUTH_TOKEN: '',
  ANTHROPIC_FALLBACK_TOKEN: '',
  OPENAI_FALLBACK_API_KEY: '',
})
const { collect, portfolioRequest, portfolioTenant } = await import('../core/recommendations.js')
const { assess, parseNotice, presets } = await import('../core/tender-fit.js')
const { extractCommercialDeterministic, extractAdmissionChecklist } = await import('../core/commercial.js')
const { env } = await import('../core/model.js')
const { get, list, scoped } = await import('../core/store.js')
const { customerRequest } = await import('../core/cloud-customer.js')
const { advanceBid } = await import('../core/bids.js')

const call = (company, action = 'board', extra = {}, tenant = 'alpha') =>
  portfolioRequest(tenant, { company, action, ...extra }, null)
const target = (x) => ({ id: x.id, ref: x.ref })
const example = readFileSync('samples/delivery.md', 'utf8')

test('同一来源只拆一次，三套画像分别匹配。证据与深度核查使用同一份快照', async () => {
  await collect()
  const states = ['pass', 'pending', 'fail']
  const names = ['粤鲜供应链', '禾丰农配', '晨禾商贸']
  for (const [i, company] of ['yue', 'he', 'chen'].entries()) {
    const { items, awards, profile } = await call(company)
    assert.equal(profile.companyName, names[i])
    assert.equal(awards.length, 1)
    assert.equal(items[0].fit.state, states[i])
    assert.ok(items[0].facts.scoring.includes('配送服务方案'))
    assert.equal(items[0].facts.arrival, '06:30')
    assert.match(items[0].facts.proof.arrival, /每日 06:30/)
    const start = () => call(company, 'startBid', target(items[0]))
    const { bid } = await start()
    assert.equal((await start()).bid, bid)
    let b = get('bid', bid)
    assert.equal(b.analysisMode, 'both')
    assert.equal(b.tenant, portfolioTenant('alpha', company))
    assert.equal(b.profileSnapshot.profile.companyName, names[i])
    if (company === 'he') {
      const fixed = await call('he', 'saveProfile', { profile: { temperatureLog: true } })
      assert.equal(fixed.items[0].fit.state, 'pass')
      assert.equal(
        (await call('he', 'saveProfile', { profile: { contact: '配送经理' } })).profile.temperatureLog,
        true,
      )
      assert.equal((await call('he', 'board', {}, 'beta')).items[0].fit.state, 'pending')
    }
    for (let j = 0; j < 25 && ['queued', 'running'].includes(b.status); j++) b = await advanceBid(b)
    assert.equal(b.status, 'confirm')
    const pack = b.packs[0]
    const { value } = await customerRequest(b.tenant, { action: 'analysis', id: bid, lot: pack.lot })
    assert.equal(value.commercial.customerName, names[i])
    assert.equal(value.commercial.verdict.code, ['eligible', 'conditional', 'ineligible'][i])
    assert.ok(value.reports.scoring.length && value.reports.requirements.length)
    await assert.rejects(
      customerRequest(portfolioTenant('alpha', company === 'he' ? 'chen' : 'he'), {
        action: 'status',
        id: bid,
      }),
      /任务不存在/,
    )
  }
  assert.equal(list('notice').length, 6)
  assert.equal((await call('he')).tasks.length, 1)
  assert.equal((await call('he', 'board', {}, 'beta')).tasks.length, 0)
  assert.throws(() => portfolioTenant('alpha', '__proto__'))
})

test('公告可推荐但缺正文不会触发做标，补传仅对当前企业生效', async () => {
  await collect()
  const entry = (await call('yue')).items.find((x) => x.partial)
  assert.match(entry.fit.reason, /公告摘要/)
  assert.equal(entry.fit.state, 'pending')
  await assert.rejects(call('yue', 'startBid', target(entry)), /完整招标文件/)
  await call('yue', 'star', { id: entry.id, star: true })
  assert.equal((await call('he')).items.find((x) => x.id === entry.id).star, false)
  assert.equal((await call('yue', 'board', {}, 'beta')).items.find((x) => x.id === entry.id).star, false)
  await assert.rejects(
    call('yue', 'uploadNotice', { id: entry.id, filename: '其他.md', markdown: example }),
    /不一致/,
  )
  const result = await call('yue', 'uploadNotice', {
    id: entry.id,
    filename: '补充.md',
    markdown: example.replace('云溪实验学校食材配送服务', entry.facts.title),
  })
  assert.equal(result.selected, entry.id)
  assert.equal(result.items[0].partial, false)
  assert.equal(result.items[0].star, true)
  assert.equal(result.items[0].fit.state, 'pass')
  assert.equal((await call('he')).items.find((x) => x.id === entry.id).partial, true)
  const uploaded = await call('chen', 'uploadNotice', { filename: '采购文件.md', markdown: example })
  assert.equal(uploaded.items[0].fit.state, 'fail')
  assert.equal(uploaded.items[0].source, 'upload')
  assert.ok(!(await call('yue')).items.some((x) => x.id === uploaded.selected))
})

test('不凭空增加许可证、社保要求，未知与明确失效分开，评分项不当作否决项', () => {
  const noRequirement =
    '项目名称：园区食材供应\n采购品类：蔬菜\n## 评分标准\n| 1 | 冷链配送 | 至少 10 辆冷藏车得 5 分 |'
  const facts = parseNotice(noRequirement)
  assert.equal(assess(facts, presets.chen).state, 'pass')
  const text = '投标人须具备有效的食品经营许可证。'
  const rows = [{ id: 'B1', text }]
  const partial = { qualifications: [] }
  assert.equal(assess(parseNotice(text), partial).state, 'pending')
  assert.equal(
    assess(parseNotice(text), {
      qualifications: [{ name: '食品经营许可证', valid: true, expiryDate: '2021-08-08' }],
    }).state,
    'fail',
  )
  assert.equal(assess(parseNotice('至少 3 辆冷藏车'), partial).state, 'pending')
  assert.equal(assess(parseNotice('至少 3 辆冷藏车'), presets.chen, true).state, 'fail')
  const report = extractCommercialDeterministic(rows, partial, { source: '模拟' })
  assert.equal(report.qualifications[0].status, 'pending')
  assert.equal(report.verdict.code, 'conditional')
  const optional = [{ id: 'B1', text: '无需提供食品经营许可证。' }]
  assert.equal(extractCommercialDeterministic(optional, partial, {}).qualifications.length, 0)
  assert.equal(
    extractAdmissionChecklist(optional).items.some((x) => x.category.includes('食品经营许可')),
    false,
  )
})

test('HTTP 来源采集、更新、断开和进程重建后，读取推荐不触发外部请求', async (t) => {
  let requests = 0
  let rows = [{ id: '1', title: '市区食堂', summary: '采购品类：蔬菜、水果。项目地点：深圳市' }]
  const server = createServer((req, res) => {
    requests++
    res.end(JSON.stringify(rows))
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  env.BID_FEED_URL = 'http://127.0.0.1:' + server.address().port
  t.after(() => {
    server.close()
    env.BID_FEED_URL = ''
  })
  const docs = {}
  await scoped(docs, async () => {
    await collect()
    const entry = (await call('yue')).items[0]
    assert.equal(entry.fit.state, 'pending')
    assert.equal((await call('yue')).awards.length, 0)
    await call('yue', 'star', { id: entry.id, star: true })
    assert.equal(requests, 1)
    rows = [{ id: '1', title: '市区食堂', markdown: example }]
    await collect()
    const current = (await call('yue')).items[0]
    assert.equal(current.partial, false)
    assert.equal(current.star, true)
    assert.equal(current.fit.state, 'pass')
    await assert.rejects(call('yue', 'startBid', target(entry)), /已更新/)
    rows = []
    await assert.rejects(collect())
    assert.equal(requests, 3)
    server.close()
    await assert.rejects(collect())
  })
  await scoped(JSON.parse(JSON.stringify(docs)), async () => {
    const cached = await call('yue')
    assert.ok(cached.failed && cached.at)
    assert.equal(cached.items[0].star, true)
    assert.equal(cached.items[0].fit.state, 'pass')
    assert.equal(requests, 3)
  })
})

test('本地客户 API 支持上传、补正文、跨企业权限校验与中标结果分离', async (t) => {
  const { app } = await import('../server/app.js')
  const server = (await app()).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  let cookie
  async function request(action, payload = {}, status = 200) {
    const res = await fetch('http://127.0.0.1:' + server.address().port + '/v1/bids', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: JSON.stringify({ action, company: 'yue', ...payload }),
    })
    cookie ||= res.headers.get('set-cookie')?.split(';')[0]
    const result = await res.json()
    assert.equal(res.status, status, result.error)
    return result
  }
  const initial = await request('board')
  const item = initial.items.find((x) => x.partial)
  const input = {
    filename: '配送.md',
    markdown: example.replace('云溪实验学校食材配送服务', item.facts.title),
  }
  const filled = await request('uploadNotice', { id: item.id, ...input })
  assert.equal(filled.items[0].partial, false)
  assert.equal((await request('noticeText', target(filled.items[0]))).markdown, input.markdown.trim())
  const { bid } = await request('startBid', target(filled.items[0]))
  await request('status', { id: bid, company: 'chen' }, 404)
  const state = await request('status', { id: bid })
  assert.equal(state.origin.company, '粤鲜供应链')
  assert.deepEqual((await request('board')).awards, initial.awards)
  const uploaded = await request('uploadNotice', { filename: '配送.md', markdown: example })
  assert.equal(uploaded.items[0].source, 'upload')
  await request('noticeText', { company: 'he', ...target(uploaded.items[0]) }, 400)
})
