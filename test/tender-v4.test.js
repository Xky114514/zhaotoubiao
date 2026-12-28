import test from 'node:test'
import assert from 'node:assert/strict'
Object.assign(process.env, {
  BID_DB: ':memory:',
  BID_IGNORE_ENV: '1',
  ANTHROPIC_AUTH_TOKEN: '',
  OPENAI_API_KEY: '',
  BID_ENABLE_LANGFUSE: 'false',
})
const { customerRequest, adminTender } = await import('../core/cloud-customer.js')
const { workspaceStep } = await import('../core/cloud-step.js')
const { list, get, scoped, put } = await import('../core/store.js')
const { checkOutline, validateRole } = await import('../core/roles.js')
const { calculate, intervals, rangeScore, countAwards, verify, collect } = await import('../core/verify.js')
const { evidenceIndex, scopedRows } = await import('../core/evidence.js')
const { split, uid } = await import('../core/source.js')
const { projectTrace } = await import('../core/trace.js')
const { activeRelease, newRelease, activate } = await import('../core/bids.js')
const { startEvaluation, advanceEvaluation } = await import('../core/eval.js')
const { replayCall } = await import('../core/agents.js')
const request = async (data, who = 'qa') => (await customerRequest(who, data)).value
const submit = async (markdown) =>
  (await request({ action: 'submit', key: uid(), filename: '样例.md', markdown })).id
const detail = (id, lot) => request({ action: 'analysis', id, lot })
const poll = async (id) => {
  for (let i = 0; i < 150; i++) {
    const state = await request({ action: 'status', advance: true, id })
    if (!['queued', 'running'].includes(state.status)) return state
  }
  throw Error('循环未结束')
}
const multi =
  '# 服务招标\n公共条款：按月验收。\n## A包\n### 采购需求\n设备运维服务 30 日交付。\n### 评分办法\n运维方案最高 25 分。\n## B包\n### 采购需求\n配送服务 30 日交付。\n### 评分办法\n配送方案最高 20 分。'
test('分包原文和报告版本隔离，不允许跨包访问和旧版本覆盖', async () => {
  const id = await submit(multi)
  assert.equal((await poll(id)).status, 'select')
  await request({ action: 'selectPackages', id, lots: ['A包', 'B包'] })
  const state = await poll(id)
  const [a, b] = state.packs
  assert.equal(a.state, 'confirm')
  assert.equal(b.state, 'confirm')
  const current = await detail(id, a.lot)
  assert.ok(!current.nodes)
  assert.ok(!JSON.stringify(current).includes('配送服务'))
  await assert.rejects(request({ action: 'source', id, lot: a.lot, ref: 'B10' }), /原文不存在/)
  await assert.rejects(
    request({ action: 'confirm', id, lot: a.lot, revision: a.revision }, 'other'),
    /任务不存在/,
  )
  await assert.rejects(adminTender(id, { action: 'confirm', lot: a.lot, revision: a.revision }), /客户/)
  const confirm = { action: 'confirm', id, lot: a.lot, revision: a.revision }
  const key = (await request(confirm)).packs[0].confirmation
  assert.equal((await request(confirm)).packs[0].confirmation, key)
  assert.equal((await poll(id)).packs[0].state, 'done')
  const first = await detail(id, a.lot)
  assert.equal(first.confirmation, key)
  assert.equal(first.review, null)
  assert.ok(first.nodes.length)
  assert.deepEqual(
    (await request({ action: 'analysis', id, lot: a.lot, confirmation: key })).nodes,
    first.nodes,
  )
  const download = { action: 'export', id, lot: a.lot, confirmation: key, type: 'requirements' }
  const before = await request(download)
  assert.match(before.markdown, /30 日交付/)
  await assert.rejects(request({ ...download, lot: b.lot }), /确认记录无效/)
  await assert.rejects(request({ ...download }, 'other'), /任务不存在/)
  const edit = {
    action: 'revise',
    id,
    lot: b.lot,
    revision: b.revision,
    item: 'R2',
    changes: { text: '配送服务 45 日交付。' },
  }
  await request(edit)
  await assert.rejects(request(edit), /已更新/)
  const changed = await poll(id)
  assert.equal(changed.packs[0].confirmation, key)
  assert.ok((await detail(id, b.lot)).draft.issues.some((x) => x.level === '阻断'))
  assert.equal(changed.packs[1].state, 'confirm')
  assert.ok(
    (await request({ action: 'export', id, lot: b.lot, type: 'requirements' })).markdown.includes(
      '45 日交付',
    ),
  )
  const latest = await detail(id, a.lot)
  const shared = {
    action: 'revise',
    id,
    lot: a.lot,
    item: 'R1',
    changes: { text: '按月验收。' },
    revision: latest.revision,
    shared: latest.impact.R1,
  }
  assert.deepEqual(
    shared.shared.map((x) => x.lot),
    [b.lot],
  )
  await request(shared)
  const revised = await poll(id)
  assert.ok(!revised.packs[0].confirmation)
  for (const t of revised.packs)
    assert.equal((await detail(id, t.lot)).draft.requirements[0].text, '按月验收。')
  await assert.rejects(request(confirm), /已更新/)
  assert.deepEqual(await request(download), before)
  const old = await request({ action: 'analysis', id, lot: a.lot, confirmation: key })
  assert.ok(old.nodes.length)
  assert.ok(old.draft.requirements[0].text.startsWith('公共'))
})
test('跨页续表、原始数字保留、两份导出与同层目录', async () => {
  const md = [
    '# 招标文件信息',
    '项目编号：DEMO',
    '包号：B',
    '## 评标信息',
    '|1<br>应急方案|5|（一）评分内容：<br>1.物流配送应急预案；|',
    '<!-- 第 3 页 -->',
    '|||2.退货加急应急预案。（二）评分依据：每提供一项得12分，本小项累计最高得60分。|',
    '## 用户需求书',
    '|序号|实质性条款具体内容|',
    '|1|★提供交接|',
    '<!-- 第 4 页 -->',
    '||记录。|',
    '## 投标文件组成要求及格式',
    '**投标文件组成：**',
    '- （1）实质性条款响应情况表',
    '- （2）应急方案（格式自定）',
    '- （3）项目详细报价',
  ].join('\n')
  const id = await submit(md),
    lot = 'B包'
  assert.equal((await poll(id)).status, 'confirm')
  const d = await detail(id, lot)
  const f = d.draft.factors[0]
  assert.deepEqual(f.refs, ['B5', 'B7'])
  assert.equal(f.points, 12)
  assert.equal(f.cap, 60)
  assert.equal(f.weight, undefined)
  assert.deepEqual(d.draft.requirements.at(-1).refs, ['B10', 'B12'])
  assert.equal((await request({ action: 'source', id, lot, ref: 'B7' })).row.page, 3)
  assert.ok(d.draft.issues.some((i) => i.level === '待核'))
  assert.ok(!d.nodes)
  const before = await request({ action: 'export', id, lot, type: 'scoring' })
  assert.match(before.markdown, /技术评分点明细/)
  assert.match(before.markdown, /退货加急应急预案/)
  const cmd = { action: 'generateOutline', id, lot, revision: d.revision }
  await request(cmd)
  assert.equal((await poll(id)).status, 'done')
  const x = await detail(id, lot)
  assert.deepEqual(
    x.nodes.filter((x) => x.parent).map((n) => n.title),
    f.units,
  )
  assert.equal(x.nodes.at(-1).number, '（3）')
  assert.ok(x.nodes.filter((n) => n.parent).every((n) => n.parent === x.nodes[1].id))
  for (const type of ['scoring', 'requirements']) {
    const { markdown } = await request({ action: 'export', id, lot, confirmation: x.confirmation, type })
    assert.doesNotMatch(markdown, /待核|核对|保留理由/)
    if (type === 'scoring') assert.equal(markdown, before.markdown)
    else assert.match(markdown, /交付物与验收/)
  }
  const trace = projectTrace(id)
  assert.ok(trace.nodes.some((n) => n.kind === 'parallel'))
  assert.ok(trace.nodes.some((n) => n.kind === 'human' && n.title.includes('生成技术标目录')))
  const call = list('call').find((x) => x.project === id && x.role === 'a3')
  const replay = await replayCall(call.id, { provider: 'offline' })
  assert.deepEqual(replay.output, call.parsed)
  assert.equal((await detail(id, lot)).confirmation, x.confirmation)
})
test('分值、单位、范围、去重封顶与缺失附件', async () => {
  assert.equal(calculate({ weight: 25, base: 40 }), 10)
  assert.equal(calculate({ points: 50, earned: 40, contribution: 20 }), 16)
  assert.equal(calculate({ weight: 20 }), null)
  const ranges = [
    { min: 0, max: 5, left: true, right: false, score: 2 },
    { min: 5, max: 10, left: true, right: true, score: 4 },
  ]
  assert.deepEqual(
    [4, 5, 6, 11].map((n) => rangeScore(n, ranges)),
    [2, 4, 4, null],
  )
  ranges[1].left = false
  assert.deepEqual(intervals(ranges), ['区间空档'])
  ranges[1].left = ranges[0].right = true
  assert.deepEqual(intervals(ranges), ['区间重叠'])
  assert.equal(countAwards([{ id: 'a' }, { id: 'a' }, { id: 'b' }], { per: 3, distinctBy: 'id', cap: 5 }), 5)
  const id = await submit('# 采购需求\n要求 30 日交货。\n## 评分办法\n评分标准详见附件二。')
  assert.equal((await poll(id)).status, 'confirm')
  const { draft } = await detail(id, '全项目')
  assert.equal(draft.scoringStatus, '引用附件缺失')
  const issue = draft.issues.find((x) => x.level === '阻断')
  assert.ok(issue)
  assert.throws(
    () =>
      validateRole(
        'a2',
        { blocks: [{ id: 'B1' }] },
        { items: [{ kind: '分项要求', refs: ['B2'], text: '错误引用' }] },
      ),
    /证据/,
  )
  draft.requirements[0].text = '30 小时交货'
  assert.ok(verify(get('evidence', id).rows, draft).some((x) => x.message.includes('单位')))
})
test('更正仅作用于目标包，旧值和原评分条件仍可追溯', async () => {
  const md =
    '# 需求\n各包通用交付期 30 日。\n## A包\n服务内容甲。\n## B包\n服务内容乙。\n### 评分\n30 日以内得 5 分。\n## 更正\nB包交付期改为 45 日。'
  const idx = evidenceIndex(md, split(md))
  const a = scopedRows(idx, 'A包'),
    b = scopedRows(idx, 'B包')
  assert.ok(!a.some((x) => x.text.includes('45')))
  const out = validateRole(
    'a2',
    { blocks: b },
    {
      items: [
        { kind: '交付与验收', text: '交付期 30 日', refs: ['B2'] },
        { kind: '交付与验收', text: '交付期 45 日', refs: ['B10'], replaces: ['B2'] },
      ],
    },
  )
  const [prev] = collect(b, [out], 'R')
  assert.equal(prev.superseded, 'R2')
  assert.ok(b.some((x) => x.text === '30 日以内得 5 分。'))
  assert.ok(!idx.pages.length)
  const id = await submit(md)
  await poll(id)
  await request({ id, action: 'selectPackages', lots: ['A包', 'B包'] })
  await poll(id)
  const x = (await detail(id, 'A包')).draft,
    y = (await detail(id, 'B包')).draft
  assert.ok(!x.requirements[0].superseded)
  assert.ok(y.requirements[0].superseded)
  assert.ok(y.issues.some((i) => i.message.includes('原评分条件') && i.level === '待核'))
})
test('禁止错挂、越级、漏列和无依据引用', () => {
  const data = {
    required: [
      { title: '报价表', ref: 'B1' },
      { title: '应急方案', ref: 'B2' },
    ],
    evidence: [{ id: 'B1' }, { id: 'B2' }],
    requirements: [],
    factors: [{ id: 'F1', text: '应急预案', refs: ['B2'] }],
  }
  const nodes = [
    { id: '1', title: '报价表', refs: ['B1'], requirements: [], factors: [] },
    { id: '2', title: '应急方案', refs: ['B2'], requirements: [], factors: [] },
    { id: '2.1', title: '送货预案', parent: '2', refs: [], requirements: [], factors: ['F1'] },
  ]
  assert.deepEqual(checkOutline(data, nodes), [])
  for (const patch of [{ parent: '1' }, { parent: '3' }, { refs: ['B99'] }, { factors: ['F99'] }]) {
    const copy = structuredClone(nodes)
    Object.assign(copy[2], patch)
    assert.ok(checkOutline(data, copy).length)
  }
  assert.ok(checkOutline({ ...data, locked: true }, nodes).length)
  assert.ok(checkOutline(data, nodes.slice(1)).length)
})
test('两个云端窗口同时轮询只执行一次，其他任务的写入不会覆盖结果', async () => {
  let docs = {},
    rev = 1,
    count = 0
  const { id } = await scoped(docs, () =>
    request({ action: 'submit', filename: 'test.md', key: uid(), markdown: multi }),
  )
  const read = async () => ({ docs: structuredClone(docs), etag: rev })
  const save = async (data, etag) => {
    if (rev !== etag) throw Object.assign(Error('stale'), { name: 'BlobPreconditionFailedError' })
    docs = structuredClone(data)
    return { etag: ++rev }
  }
  const step = () =>
    workspaceStep({
      resource: 'customer',
      tenant: 'qa',
      body: { action: 'status', id, advance: true },
      read,
      save,
      execute: async (body) => {
        if (body.advance) {
          count++
          await new Promise((resolve) => setTimeout(resolve, 20))
          docs['note/1'] = { ok: true }
          rev++
        }
        return customerRequest('qa', body)
      },
    })
  const first = step()
  await new Promise((resolve) => setTimeout(resolve, 5))
  await step()
  await first
  assert.equal(count, 1)
  assert.ok(docs['note/1'].ok)
  assert.equal(docs['bid/' + id].status, 'select')
  assert.ok(!docs['lease/' + id])
})
test('云端测评逐步保存，在独立快照中模拟确认，报告校验新旧版本', async () => {
  let docs = {}
  const v = await scoped(docs, () => newRelease({ name: '按包测评', configs: activeRelease().configs }))
  let task = await scoped(docs, () => startEvaluation({ stage: 'e2e', release: v.id }))
  for (let i = 0; i < 30 && task.advance; i++) {
    docs = JSON.parse(JSON.stringify(docs))
    task = await scoped(docs, () => advanceEvaluation(get('task', task.id)))
  }
  assert.equal(task.status, 'done', task.error)
  await scoped(docs, () => {
    const report = get('report', task.resultId)
    assert.equal(report.engine, 4)
    assert.ok(!list('confirmation').length)
    assert.equal(list('call').filter((x) => x.mode === 'eval').length, 6)
    const fake = put('report', { ...report, id: uid(), engine: undefined })
    assert.throws(() => activate({ id: v.id, report: fake.id }), /端到端/)
    activate({ id: v.id, report: report.id })
  })
})
test('长文档分批生成目录，不复核或评审，冻结分包参考答案', async () => {
  const md = [
    '# 运维采购',
    '## 服务要求',
    ...Array.from({ length: 104 }, (_, i) => '运维服务区域 ' + (i + 1) + ' 需按月验收并交付运维记录。'),
    '## 评标办法',
    '运维服务最高 40 分。',
    '## 投标文件组成',
    '1. 运维服务方案',
  ].join('\n')
  await scoped({}, async () => {
    const id = await submit(md)
    const status = await poll(id)
    assert.equal(status.status, 'confirm')
    const { lot, revision } = status.packs[0]
    await request({ action: 'confirm', id, lot, revision })
    assert.equal((await poll(id)).status, 'done')
    const a = await detail(id, lot)
    assert.equal(a.draft.requirements.length, 104)
    assert.equal(a.nodes[0].requirements.length, 104)
    assert.equal(list('call').filter((c) => c.role === 'a1').length, 0)
    assert.equal(list('call').filter((c) => c.role === 'a3').length, 1)
    assert.ok(!list('call').some((c) => ['a4', 'audit'].includes(c.role)))
    for (const role of ['a2', 'plan']) {
      const calls = list('call').filter((c) => c.role === role)
      assert.ok(calls.length > 1, role)
      assert.ok(calls.every((c) => JSON.stringify(c.input).length < 160000))
    }
    const { candidate, publish } = await import('../core/eval.js')
    const c = candidate(id)
    const ds = await publish({ ...c, confirmed: true })
    assert.equal(ds.expected.packs[0].factors[0].points, 40)
    assert.equal(ds.expected.packs[0].requirements.length, 104)
  })
})
test('过期的云端执行权不能自动重发未知调用', async () => {
  let docs = {}
  const id = await scoped(docs, () => submit(multi))
  docs['lease/' + id] = { owner: 'lost', expires: 1 }
  const state = await workspaceStep({
    read: async () => ({ docs: structuredClone(docs), etag: 'start' }),
    save: async (d) => {
      docs = d
    },
    resource: 'customer',
    body: { action: 'status', id, advance: true },
    tenant: 'qa',
    execute: (body) => customerRequest('qa', body),
  })
  assert.equal(state.status, 'failed')
  assert.match(state.error, /结果未知/)
  assert.equal(Object.keys(docs).filter((k) => k.startsWith('call/')).length, 0)
})
test('合格制保留门槛，不设置评分时不补零，缺失附件保留诊断且不再要求核对', async () => {
  const id = await submit(
    '# 项目\n## A包\n### 采购要求\n每月提交报告。\n### 评审办法\n合格制，不设置评分。\n## B包\n### 服务要求\n每月配送。\n### 评审办法\n评分标准详见附件二。',
  )
  await poll(id)
  await request({ id, action: 'selectPackages', lots: ['A包', 'B包'] })
  const s = await poll(id)
  assert.equal(s.packs[0].state, 'confirm')
  assert.equal(s.packs[1].state, 'confirm')
  const a = (await detail(id, 'A包')).draft
  assert.ok(a.factors.every((x) => x.points == null && x.weight == null))
  assert.equal((await detail(id, 'B包')).draft.scoringStatus, '引用附件缺失')
})
test('保留指定二级编号与顺序，禁止在固定格式中补写标题', async () => {
  const md =
    '# 需求\n设备服务最高 20 分。\n运维服务项目名称为技术运维。\n## 投标文件组成\n1. 运维方案\n1.1 技术服务\n1.2 商务说明\n2. 报价表'
  const { requiredItems } = await import('../core/evidence.js')
  const required = requiredItems(evidenceIndex(md, split(md)).rows)
  assert.deepEqual(
    required.map((x) => x.number),
    ['1.', '1.1', '1.2', '2.'],
  )
  const nodes = required.map((x) => ({
    id: x.ref,
    title: x.title,
    parent: x.parent,
    refs: [x.ref],
    requirements: [],
    factors: [],
  }))
  const data = {
    required,
    locked: true,
    requirements: [],
    factors: [],
    evidence: required.map((x) => ({ id: x.ref })),
  }
  assert.deepEqual(checkOutline(data, nodes), [])
  assert.ok(checkOutline(data, [nodes[0], nodes[2], nodes[1], nodes[3]]).length)
})

const submitDocument = async (markdown) =>
  (await request({ action: 'submit', scope: 'document', key: uid(), filename: '客户上传.md', markdown })).id

test('整份分析后可直接生成目录，含包标题的文件也不要求核对', async () => {
  const id = await submitDocument(multi)
  const state = await poll(id)
  assert.equal(state.status, 'confirm')
  assert.deepEqual(
    state.packs.map((p) => p.lot),
    ['全项目'],
  )
  const [{ lot, revision }] = state.packs
  const { draft, nodes } = await detail(id, lot)
  assert.ok(!nodes)
  const text = draft.requirements.map((r) => r.text).join(' ')
  assert.match(text, /运维服务/)
  assert.match(text, /配送服务/)
  assert.deepEqual(
    draft.factors.map((f) => f.points),
    [25, 20],
  )
  await request({ action: 'confirm', id, lot, revision })
  assert.equal((await poll(id)).status, 'done')
  const result = await detail(id, lot)
  assert.equal(result.history.length, 1)
  assert.ok(result.nodes.some((n) => n.scope === '技术'))
  assert.deepEqual(new Set(result.nodes.flatMap((n) => n.factors)), new Set(draft.factors.map((f) => f.id)))
})

test('两表一起保存只核验一次，目录采用客户修改后确认的内容', async () => {
  const { readFileSync } = await import('node:fs')
  const id = await submitDocument(readFileSync(new URL('../samples/delivery.md', import.meta.url), 'utf8'))
  const state = await poll(id)
  assert.equal(state.status, 'confirm')
  const [{ lot, revision }] = state.packs
  const original = await detail(id, lot)
  const { requirements, factors } = original.draft
  assert.equal(factors[0].details.评审因素, '配送服务方案')
  assert.equal(factors[0].points, 100)
  assert.equal(factors[0].weight, 20)
  assert.equal(factors[0].text, '根据供货计划、路线安排和配送时效综合评审。')
  const row = { item: requirements[3].id, changes: { text: requirements[3].text + '按清单交接。' } }
  const factor = {
    item: factors[3].id,
    changes: {
      text: factors[3].text + '核验人员分工。',
      details: { ...factors[3].details, 评审因素: '配送人员分工' },
    },
  }
  const save = { action: 'revise', id, lot, revision }
  await assert.rejects(request({ ...save, edits: [row, row] }), /重复/)
  await assert.rejects(
    request({ ...save, edits: [row, { item: factor.item, changes: { quote: '改写原文' } }] }),
    /不能修改/,
  )
  assert.deepEqual((await detail(id, lot)).draft, original.draft)
  await request({ ...save, edits: [row, factor] })
  const latest = await poll(id)
  assert.equal(latest.status, 'confirm')
  assert.equal(list('revision').filter((v) => v.project === id).length, 1)
  const checked = await detail(id, lot)
  assert.notEqual(checked.revision, revision)
  assert.equal(checked.draft.requirements[3].text, row.changes.text)
  assert.equal(checked.draft.factors[3].text, factor.changes.text)
  assert.ok(!checked.nodes)
  await assert.rejects(request({ action: 'confirm', id, lot, revision }), /已更新/)
  await request({ action: 'confirm', id, lot, revision: checked.revision })
  assert.equal((await poll(id)).status, 'done')
  const result = await detail(id, lot)
  const node = result.nodes.find((n) => n.title === '配送人员分工')
  assert.ok(node?.factors.includes(factor.item))
  assert.equal(result.nodes.find((n) => n.id === node.parent)?.title, '配送人员与车辆配置')
  const input = get('version', get('bid', id).packs[0].active.outline).input
  assert.equal(input.requirements[3].text, row.changes.text)
  assert.equal(input.factors[3].text, factor.changes.text)
  assert.equal(input.confirmation, result.confirmation)
})
test('云端中断保留当前已返回的批次并停止后续推进', async () => {
  let docs = {},
    rev = 1
  const id = await scoped(docs, () => submit('# 采购需求\n提供服务\n## 评分办法\n最高20分'))
  const read = async () => ({ docs: structuredClone(docs), etag: rev })
  const save = async (data, etag) => {
    if (rev !== etag) throw Object.assign(Error('stale'), { name: 'BlobPreconditionFailedError' })
    docs = structuredClone(data)
    return { etag: ++rev }
  }
  const step = (action, hook) =>
    workspaceStep({
      resource: 'customer',
      tenant: 'qa',
      body: { action, id, advance: true },
      read,
      save,
      execute: async (body) => {
        await hook?.()
        return customerRequest('qa', body)
      },
    })
  await step('status')
  const result = await step('status', async () => {
    assert.equal((await step('pause')).status, 'paused')
    await assert.rejects(step('resume'), /正在保存/)
  })
  assert.equal(result.status, 'paused')
  assert.equal((await step('status')).status, 'paused')
  assert.equal((await step('resume')).packs[0].phase, 'reports')
  assert.equal(Object.keys(docs).filter((k) => k.startsWith('call/')).length, 2)
})

test('食材配送按用途分流，商务车辆和报价不进技术评分，排除资格、符合性并保留技术约束', async () => {
  const id = await submit(
    [
      '# 项目概况',
      '项目名称：学校食材配送',
      '最高限价 30 万元。',
      '## 资格审查',
      '须有食品经营许可证。',
      '## 符合性审查',
      '暗标不得出现单位名称。',
      '## 采购需求',
      '冷链配送须全程测温。',
      '禁止负偏离，否则投标无效。',
      '付款按月结算。',
      '## 评分标准',
      '|类别|评审因素|评分标准|分值|',
      '|---|---|---|---|',
      '|技术|冷链配送|每辆冷藏车得2分|6|',
      '|商务|车辆资产|每辆得1分|5|',
      '|价格|投标报价|按公式计算|30|',
    ].join('\n'),
  )
  const state = await poll(id)
  const { draft } = await detail(id, state.packs[0].lot)
  assert.deepEqual(
    [...new Set(draft.requirements.map((x) => x.kind))],
    ['项目画像', '技术及服务要求', '实质性条款'],
  )
  assert.doesNotMatch(draft.requirements.map((x) => x.text).join(''), /付款|结算|车辆资产|报价/)
  assert.deepEqual(
    draft.factors.map((x) => [x.details.评审因素, x.points]),
    [['冷链配送', 6]],
  )
})

test('目录选择去重并拒绝范围外ID，价格表不误报技术解析失败', async () => {
  const input = { task: 'selectSections', catalog: [{ id: 'S001' }] }
  assert.throws(() => validateRole('a2', input, { selected: ['S002'] }), /目录编号/)
  assert.deepEqual(validateRole('a3', input, { selected: ['S001', 'S001'] }), { selected: ['S001'] })
  const id = await submit('# 采购需求\n每日配送。\n## 价格评分\n|评审因素|分值|\n|---|---|\n|报价|30|')
  const s = await poll(id)
  const { draft } = await detail(id, s.packs[0].lot)
  assert.deepEqual(draft.factors, [])
  assert.equal(draft.scoringStatus, '未涉及技术评分')
})

test('旧任务在独立评审处中断，重试直接取回原目录，不再调用任何模型', async () => {
  await scoped({}, async () => {
    const id = await submit('# 采购需求\n每日配送食材。\n## 评分办法\n配送服务方案最高20分。')
    const { lot, revision } = (await poll(id)).packs[0]
    await request({ action: 'generateOutline', id, lot, revision })
    assert.equal((await poll(id)).status, 'done')
    const before = await detail(id, lot)
    const b = get('bid', id)
    const count = list('call').length
    Object.assign(b.packs[0], { state: 'failed', phase: 'audit', resume: 'audit', result: null })
    put('bid', { ...b, status: 'failed' })
    await request({ action: 'retry', id, lot, revision })
    assert.equal((await poll(id)).status, 'done')
    assert.deepEqual((await detail(id, lot)).nodes, before.nodes)
    assert.equal(list('call').length, count)
    const trace = projectTrace(id)
    assert.ok(trace.job.currentResult)
    assert.deepEqual(
      trace.pipeline.map((x) => x.stage),
      ['parse', 'analyze', 'outline'],
    )
    const editedNodes = [
      { id: 'N2', number: '1', title: '应急保障方案（已调整）', parent: null, scope: '技术' },
      { id: 'N2.1', number: '1.1', title: '极端天气配送预案', parent: 'N2', scope: '技术' },
      { id: 'N1', number: '2', title: '配送服务方案', parent: null, scope: '技术' },
    ]
    const saved = await request({
      action: 'saveOutline',
      id,
      lot,
      revision: (await detail(id, lot)).revision,
      nodes: editedNodes,
    })
    assert.equal(saved.status, 'done')
    const afterSave = await detail(id, lot)
    assert.deepEqual(
      afterSave.nodes.map((n) => [n.number, n.title]),
      [
        ['1', '应急保障方案（已调整）'],
        ['1.1', '极端天气配送预案'],
        ['2', '配送服务方案'],
      ],
    )
  })
})
