import test from 'node:test'
import assert from 'node:assert/strict'
Object.assign(process.env, {
  BID_DB: ':memory:',
  BID_IGNORE_ENV: '1',
  ANTHROPIC_AUTH_TOKEN: '',
  OPENAI_API_KEY: 'test-gateway-placeholder',
  BID_ENABLE_LANGFUSE: 'false',
})
const { customerRequest } = await import('../core/cloud-customer.js')
const { get, list, scoped, put } = await import('../core/store.js')
const { roleConfig } = await import('../core/roles.js')
const { policy, activeRelease, newRelease } = await import('../core/bids.js')
const { replayCall } = await import('../core/agents.js')
const { projectTrace } = await import('../core/trace.js')
const { uid } = await import('../core/source.js')
const baseReport = (role) => ({
  gaps: [],
  moreSections: [],
  excluded: [],
  items: [],
  ...(role === 'a2' ? { category: '服务', industry: '食材配送' } : { method: '直接赋分', overview: [] }),
})
const reqItem = (id, text) => ({
  kind: '分项服务技术细则',
  text,
  refs: [id],
  details: { 主题: '服务保障', 要点: '服务内容' },
})
const scoreItem = {
  kind: '技术',
  text: '应急方案',
  points: 20,
  weight: null,
  refs: ['B6'],
  details: {
    原编号: '1',
    评审因素: '应急方案',
    评审维度: '应急服务',
    是否暗标: '未明确',
    是否强制: '未明确',
  },
}
test('模型路径处理清晰表格，A3 失败仅重跑 A3，不改写已确认版本', async (t) => {
  const old = global.fetch
  t.after(() => (global.fetch = old))
  const selections = []
  const calls = []
  let first = true,
    concurrent = 0,
    max = 0
  global.fetch = async (_, req) => {
    const messages = JSON.parse(req.body).messages
    const input = JSON.parse(messages.at(-1).content)
    const { role, blocks } = input
    if (input.task === 'selectSections') {
      selections.push(input)
      const selected = input.catalog
        .filter((_, i) => (role === 'a2' ? i !== 1 : i === 1 || i === 2))
        .map((x) => x.id)
      return Response.json({ choices: [{ message: { content: JSON.stringify({ selected }) } }] })
    }
    calls.push(input)
    max = Math.max(++concurrent, max)
    await new Promise((resolve) => setTimeout(resolve, 5))
    concurrent--
    if (role === 'a3' && first) {
      first = false
      throw Error('连接中断')
    }
    const exclude = (id) =>
      blocks.filter((r) => r.id !== id).map((r) => ({ id: r.id, reason: '非该分支内容' }))
    let out
    if (role === 'a2')
      out = {
        ...baseReport(role),
        items: [reqItem('B2', '供应商提供应急服务')],
        excluded: exclude('B2'),
      }
    if (role === 'a3')
      out = {
        method: '直接赋分',
        ...baseReport(role),
        items: [scoreItem],
        excluded: exclude('B6'),
      }
    if (role === 'plan')
      out = { nodes: [{ title: '自定义名称', requirements: 'R1', factors: ['F1'], scope: '技术标' }] }
    return Response.json({
      id: uid(),
      choices: [{ message: { content: JSON.stringify(out) } }],
      usage: { prompt_tokens: 12, completion_tokens: 10, total_tokens: 22 },
    })
  }
  let docs = {}
  const call = async (data) => {
    const { value } = await scoped(docs, () => customerRequest('qa', data))
    docs = JSON.parse(JSON.stringify(docs))
    return value
  }
  await scoped(docs, () => {
    const c = activeRelease().configs
    const a2 = roleConfig('a2', c).promptVersion
    c.a3.prompt = '测试自定义规则'
    const release = newRelease({ name: 'mock', configs: c })
    assert.equal(roleConfig('a2', release.configs).promptVersion, a2)
    put('settings', { id: 'active', release: release.id })
    put('settings', { id: 'policy', ...policy(), minutes: 1 })
  })
  const markdown = [
    '# 招标文件信息',
    '供应商提供应急服务。',
    '## 评标信息',
    '|评分内容|分值|',
    '|---|---|',
    '|应急方案|20|',
    '## 投标文件组成要求及格式',
    '投标文件组成：',
    '- （1）应急方案',
  ].join('\n')
  const { id } = await call({ action: 'submit', key: uid(), filename: '清晰表格.md', markdown })
  const poll = async () => {
    for (let i = 0; i < 20; i++) {
      const x = await call({ action: 'status', id, advance: true })
      if (!['queued', 'running'].includes(x.status)) return x
    }
    throw Error('任务未结束')
  }
  let s = await poll()
  assert.equal(s.status, 'failed')
  assert.equal(max, 2)
  assert.equal(selections.length, 2)
  assert.deepEqual(
    calls.map((x) => x.role),
    ['a2', 'a3'],
  )
  assert.deepEqual(
    calls[0].blocks.map((r) => r.id),
    ['B1', 'B2', 'B7', 'B8', 'B9'],
  )
  assert.deepEqual(
    calls[1].blocks.map((r) => r.id),
    ['B3', 'B4', 'B6', 'B7', 'B8', 'B9'],
  )
  assert.deepEqual(calls[1].sections[0].headings, ['招标文件信息', '评标信息'])
  const lot = s.packs[0].lot
  await call({ action: 'retry', id, lot, revision: s.packs[0].revision })
  s = await poll()
  assert.equal(s.status, 'confirm', docs['bid/' + id].error)
  assert.deepEqual(
    calls.map((x) => x.role),
    ['a2', 'a3', 'a3'],
  )
  await poll()
  assert.equal(calls.length, 3)
  assert.equal(selections.length, 2)
  const { revision: rev } = s.packs[0]
  await call({ action: 'confirm', id, lot, revision: rev })
  s = await poll()
  assert.equal(s.status, 'done', docs['bid/' + id].error)
  assert.deepEqual(
    calls.slice(3).map((x) => x.role),
    ['plan'],
  )
  assert.equal(calls[3].confirmation, s.packs[0].confirmation)
  const detail = await call({ action: 'analysis', id, lot })
  assert.equal(detail.review, null)
  assert.equal(detail.nodes.length, 1)
  assert.equal(detail.nodes[0].title, '自定义名称')
  assert.deepEqual(detail.nodes[0].requirements, ['R1'])
  assert.deepEqual(detail.nodes[0].factors, ['F1'])
  assert.equal(detail.nodes[0].scope, '技术')
  assert.ok(detail.nodes[0].refs.includes('B6'))
  await scoped(docs, async () => {
    const row = list('call').find((c) => c.role === 'a3' && !c.input.task && c.status === 'done')
    const before = get('bid', id).packs[0]
    const replay = await replayCall(row.id)
    assert.equal(replay.config.prompt, '测试自定义规则')
    assert.deepEqual(replay.output, row.parsed)
    assert.deepEqual(get('bid', id).packs[0], before)
    assert.equal(list('call').filter((c) => c.project === id).length, 6)
    assert.ok(projectTrace(id).nodes.some((n) => n.title.includes('复用')))
  })
})
test('客户中断进行中的网关请求，只有所属客户可恢复，复用已完成的分支', async (t) => {
  const docs = {}
  const call = (body, who = 'qa') => scoped(docs, async () => (await customerRequest(who, body)).value)
  const old = global.fetch
  t.after(() => {
    global.fetch = old
  })
  const calls = []
  let aborted = false
  global.fetch = async (_, req) => {
    const input = JSON.parse(JSON.parse(req.body).messages.at(-1).content)
    if (input.task === 'selectSections')
      return Response.json({
        choices: [{ message: { content: JSON.stringify({ selected: input.catalog.map((x) => x.id) }) } }],
      })
    calls.push(input.role)
    if (input.role === 'a3' && !aborted) {
      return new Promise((_, reject) =>
        req.signal.addEventListener(
          'abort',
          () => {
            aborted = true
            reject(req.signal.reason)
          },
          { once: true },
        ),
      )
    }
    return Response.json({
      choices: [
        {
          message: {
            content: JSON.stringify({
              ...baseReport(input.role),
              excluded: input.blocks.map((r) => ({ id: r.id, reason: '测试' })),
            }),
          },
        },
      ],
    })
  }
  const { id } = await call({
    action: 'submit',
    filename: 'pause.md',
    key: uid(),
    markdown: '# 采购需求\n提供服务\n## 评分办法\n最高20分',
  })
  const step = () => call({ action: 'status', id, advance: true })
  await assert.rejects(call({ action: 'pause', id }, 'guest'), /任务不存在/)
  assert.equal((await call({ action: 'pause', id })).status, 'paused')
  assert.equal((await step()).paused, true)
  assert.equal(calls.length, 0)
  await call({ action: 'resume', id })
  await step()
  await step()
  const working = step()
  await new Promise((r) => setTimeout(r, 30))
  assert.deepEqual(calls, ['a2', 'a3'])
  assert.equal((await call({ action: 'pause', id })).status, 'paused')
  assert.equal((await working).status, 'paused')
  assert.ok(aborted)
  assert.equal((await step()).status, 'paused')
  await assert.rejects(call({ action: 'resume', id }, 'guest'), /任务不存在/)
  await call({ action: 'resume', id })
  assert.equal((await step()).packs[0].phase, 'reports')
  assert.deepEqual(calls, ['a2', 'a3', 'a3'])
})

test('旧版选章回放与提取使用独立模板，直引和合并排除在本地展开，复核不再按48条切分', async () => {
  const { validateRole, rolePrompts, selectionPrompts } = await import('../core/roles.js')
  const { checkBatches } = await import('../core/tender-batches.js')
  const blocks = Array.from({ length: 410 }, (_, i) => ({
    id: 'B' + i,
    section: 'S1',
    text: '配送第' + i + '批食材。',
  }))
  const input = { blocks, sections: [{ id: 'S1', headings: ['采购需求'] }] }
  for (const role of ['a2', 'a3']) {
    assert.equal(roleConfig(role, {}, true).template, selectionPrompts[role])
    assert.equal(roleConfig(role, {}).template, rolePrompts[role])
    assert.match(rolePrompts[role], /食材配送行业/)
  }
  const { items, excluded } = validateRole('a2', input, {
    direct: { 技术及服务要求: blocks.slice(0, 400).map((x) => x.id) },
    items: [],
    excluded: [{ reason: '上下文', refs: blocks.slice(400).map((x) => x.id) }],
  })
  assert.equal(items.length, 400)
  assert.equal(items[0].text, blocks[0].text)
  assert.equal(excluded.length, 10)
  assert.throws(() => validateRole('a2', input, { direct: { 资格性要求: ['B411'] } }), /证据/)
  const draft = {
    requirements: items.map((r, i) => ({ ...r, id: 'R' + i, quote: r.text })),
    factors: [],
    checks: [],
  }
  const payloads = checkBatches(draft, blocks, true)
  assert.equal(payloads.length, 1)
  assert.equal(payloads[0].evidence.length, 400)
  assert.equal(payloads[0].requirements[0].quote, undefined)
  const long = checkBatches(
    draft,
    blocks.map((x) => ({ ...x, text: x.text.repeat(100) })),
    true,
  )
  assert.ok(long.length > 1)
  assert.ok(long.every((x) => JSON.stringify(x).length < 160000))
  assert.deepEqual(
    long.flatMap((x) => x.requirements.map((r) => r.id)),
    draft.requirements.map((r) => r.id),
  )
})

test('AI 目录选章超过25个章节时仍各一次选章一次提取，忽略模型追加的补查请求', async (t) => {
  const original = global.fetch
  t.after(() => {
    global.fetch = original
  })
  const seen = []
  global.fetch = async (_, req) => {
    const input = JSON.parse(JSON.parse(req.body).messages.at(-1).content)
    seen.push(input)
    const { role, blocks, catalog } = input
    let output
    if (catalog) output = { selected: catalog.map((x) => x.id), keywords: ['食材配送'] }
    else if (blocks)
      output = {
        ...baseReport(role),
        items:
          role === 'a2'
            ? blocks.filter((b) => !b.text.startsWith('#')).map((b) => reqItem(b.id, b.text))
            : [],
        moreSections: ['S999'],
        doubts: [],
        excluded: [{ sections: input.sections.map((s) => s.id), reason: '上下文' }],
      }
    else output = { links: [], issues: [] }
    return Response.json({ choices: [{ message: { content: JSON.stringify(output) } }] })
  }
  await scoped({}, async () => {
    const call = async (d) => (await customerRequest('qa', d)).value
    const { id } = await call({
      action: 'submit',
      key: uid(),
      filename: '补查.md',
      markdown: Array.from({ length: 28 }, (_, i) => '# 标题' + i + '\n配送食材。').join('\n'),
    })
    let state
    for (let i = 0; i < 9; i++) {
      state = await call({ id, action: 'status', advance: true })
      if (state.status !== 'running') break
    }
    assert.equal(state.status, 'confirm', get('bid', id).error)
    for (const role of ['a2', 'a3']) {
      const selects = seen.filter((x) => x.role === role && x.task === 'selectSections')
      const inputs = seen.filter((x) => x.role === role && !x.task)
      assert.equal(selects.length, 1)
      assert.equal(inputs.length, 1)
      assert.equal(inputs[0].singlePass, true)
      assert.equal(inputs[0].sections.length, 28)
      assert.equal(inputs[0].available, undefined)
    }
    const d = get('bid', id).packs[0].draft
    assert.equal(d.selectedSections.a2.length, 28)
    assert.equal(d.requirements.length, 28)
    assert.ok(d.excluded.every((e) => !d.requirements.some((x) => x.refs.includes(e.id)) || e.role === 'a3'))
    assert.match(
      (await call({ id, lot: state.packs[0].lot, action: 'export', type: 'scoring' })).markdown,
      /原文未找到技术评分细则/,
    )
    assert.equal(seen.length, 4)
    assert.ok(!seen.some((x) => x.role === 'a4' || x.role === 'plan'))
  })
})

test('网关失败保留另一份下载，手动重试不重复选章和提取', async (t) => {
  const old = global.fetch
  t.after(() => {
    global.fetch = old
  })
  const counts = { a2: 0, a3: 0, select: 0, plan: 0 }
  let valid = false
  global.fetch = async (_, req) => {
    const input = JSON.parse(JSON.parse(req.body).messages.at(-1).content)
    const { role, catalog } = input
    let result
    if (catalog) {
      counts.select++
      result = { selected: catalog.map((x) => x.id) }
    } else if (role === 'a2') {
      counts.a2++
      result = { ...baseReport('a2'), items: [reqItem('B2', '每日食材配送')] }
    } else if (role === 'a3') {
      counts.a3++
      if (!valid) throw Error('network failure')
      result = {
        ...baseReport('a3'),
        items: [{ ...scoreItem, refs: ['B4'], points: 20 }],
      }
    } else if (role === 'a4')
      result = { issues: [{ level: '阻断', message: '测试诊断', refs: ['B2'] }], links: [] }
    else {
      counts.plan++
      throw Error('不应自动生成目录')
    }
    return Response.json({ choices: [{ message: { content: JSON.stringify(result) } }] })
  }
  await scoped({}, async () => {
    const call = async (data) => (await customerRequest('qa', data)).value
    const { id } = await call({
      action: 'submit',
      key: uid(),
      filename: '回归.md',
      markdown: '# 采购需求\n每日食材配送\n## 评分办法\n应急方案最高20分',
    })
    const poll = async () => {
      for (let i = 0; i < 10; i++) {
        const state = await call({ action: 'status', advance: true, id })
        if (!['running', 'queued'].includes(state.status)) return state
      }
      throw Error('未完成')
    }
    const state = await poll()
    const { lot, revision, available, failedReports } = state.packs[0]
    assert.equal(state.status, 'failed')
    assert.deepEqual(available, ['requirements'])
    assert.deepEqual(failedReports, ['scoring'])
    assert.deepEqual(counts, { a2: 1, a3: 1, select: 2, plan: 0 })
    const before = await call({ action: 'export', id, lot, type: 'requirements' })
    assert.match(before.markdown, /每日食材配送/)
    assert.equal((await call({ action: 'analysis', id, lot })).reports.scoring, undefined)
    await assert.rejects(call({ action: 'export', id, lot, type: 'scoring' }), /报告尚未生成/)
    await assert.rejects(call({ action: 'retry', id, lot, revision, type: 'requirements' }), /该报告未失败/)
    valid = true
    await call({ action: 'retry', id, lot, revision, type: 'scoring' })
    const done = await poll()
    assert.equal(done.status, 'confirm')
    assert.deepEqual(counts, { a2: 1, a3: 2, select: 2, plan: 0 })
    assert.equal((await call({ action: 'export', id, lot, type: 'requirements' })).markdown, before.markdown)
    assert.match((await call({ action: 'export', id, lot, type: 'scoring' })).markdown, /20 分/)
    assert.equal(list('confirmation').length, 0)
  })
})

test('A2、A3 上限 18000，修复简称、格式和重复引用的评分表头不调用第二次模型', async (t) => {
  const { roleCall, validateRole } = await import('../core/roles.js')
  const original = global.fetch
  t.after(() => {
    global.fetch = original
  })
  const input = {
    blocks: [
      { id: 'B1', text: '每批登记来源' },
      { id: 'B2', text: '||序<br>号|评审因素|权重<br>(%)|评分准则|' },
      { id: 'B3', text: '||1|应急方案|15|最高20分|' },
      { id: 'B4', text: '|||无方案不得分|', continues: 'B3' },
    ],
  }
  const samples = {
    a2: {
      category: '服务类',
      industry: '食材配送',
      items: [
        { kind: '专业子类补充要求', text: '每批登记来源', refs: 'B1', details: { 要点: '货源' } },
        {
          kind: '4. 专业子类补充要求(供餐／食材配送)',
          text: '登记来源',
          refs: ['B1'],
          details: { 要点: '记录' },
        },
      ],
    },
    a3: {
      ...baseReport('a3'),
      items: [
        {
          kind: '技术分',
          text: '@原文',
          points: '20分',
          weight: '15％',
          refs: ['B2', 'B3'],
          details: {
            原编号: 1,
            评分项名称: '应急方案',
            评分维度: '内容',
            是否暗标: false,
            是否强制: '未明确',
          },
        },
      ],
    },
  }
  const seen = []
  global.fetch = async (_, req) => {
    const body = JSON.parse(req.body)
    const { role } = JSON.parse(body.messages.at(-1).content)
    seen.push([role, body.max_tokens])
    return Response.json({ choices: [{ message: { content: JSON.stringify(samples[role]) } }] })
  }
  await scoped({}, async () => {
    for (const role of ['a2', 'a3']) {
      const { output, call } = await roleCall(role, input, { [role]: { provider: 'openai' } })
      const log = get('call', call.id)
      assert.equal(log.repaired, true)
      assert.ok(log.reportRepairs.length)
      assert.equal(log.retry, 0)
      if (role === 'a2') {
        assert.ok(output.items.every((x) => x.kind === '专业子类补充要求（供餐/食材配送）'))
        assert.deepEqual(output.items[0].refs, ['B1'])
      } else {
        const x = output.items[0]
        assert.deepEqual(
          [x.kind, x.points, x.weight, x.details.评审因素, x.details.是否暗标],
          ['技术', 20, 15, '应急方案', '否'],
        )
        assert.deepEqual(x.refs, ['B3', 'B4'])
        assert.equal(x.text, '最高20分\n无方案不得分')
      }
    }
    assert.deepEqual(seen, [
      ['a2', 18000],
      ['a3', 18000],
    ])
  })
  const validate = (role, patch) =>
    validateRole(
      role,
      { ...input, reportSchema: 1 },
      { ...samples[role], items: [{ ...samples[role].items[0], ...patch }] },
    )
  assert.throws(() => validate('a2', { kind: '未经定义的要求' }))
  assert.throws(() => validate('a3', { refs: ['B2', 'B3', 'B999'] }), /证据/)
  assert.throws(() => validate('a3', { refs: ['B2'] }), /评分表/)
  assert.throws(() => validate('a3', { points: '15%' }))
  assert.throws(() => validate('a3', { weight: '120%' }))
  assert.equal(validate('a3', { kind: '商务评分' }).items.length, 0)
})

test('实际提取不做报告校验，A2 和 A3 引用跳号、缺字段和格式偏差均可阅读导出', async (t) => {
  const seen = []
  t.mock.method(globalThis, 'fetch', async (_, req) => {
    const data = JSON.parse(JSON.parse(req.body).messages.at(-1).content)
    if (data.task === 'selectSections')
      return Response.json({
        choices: [{ message: { content: JSON.stringify({ selected: data.catalog.map((x) => x.id) }) } }],
      })
    seen.push(data.role)
    const result =
      data.role === 'a2'
        ? {
            items: [
              { ...reqItem('B2', '每日配送'), refs: ['B586', 'B2'], details: {} },
              { kind: '其他服务要求', text: '随货提交送货单', refs: ['B586'] },
            ],
            excluded: [{ sections: ['S999'], reason: '无关' }],
          }
        : {
            items: [
              {
                ...scoreItem,
                refs: [],
                points: '10或20分',
                details: { 评审因素: '应急方案' },
                text: '按响应分档计分',
              },
              { kind: '技术', text: '@原文', refs: ['B999', 'B4'], details: {} },
            ],
          }
    return Response.json({ choices: [{ message: { content: JSON.stringify(result) } }] })
  })
  await scoped({}, async () => {
    const call = async (data) => (await customerRequest('qa', data)).value
    const { id } = await call({
      action: 'submit',
      key: uid(),
      filename: '直通.md',
      markdown: '# 采购需求\n每日配送\n## 技术评分标准\n应急方案按响应分档计分',
    })
    let state
    for (let i = 0; i < 8; i++) {
      state = await call({ action: 'status', id, advance: true })
      if (!['running', 'queued'].includes(state.status)) break
    }
    assert.equal(state.status, 'confirm', get('bid', id).error)
    assert.deepEqual(seen.sort(), ['a2', 'a3'])
    const lot = state.packs[0].lot
    const { draft } = await call({ action: 'analysis', id, lot })
    assert.deepEqual(
      draft.requirements.map((x) => x.refs),
      [['B2'], []],
    )
    assert.deepEqual(draft.factors[0].points, null)
    assert.ok(!draft.issues.length)
    assert.match((await call({ action: 'export', id, lot, type: 'requirements' })).markdown, /随货提交送货单/)
    assert.match((await call({ action: 'export', id, lot, type: 'scoring' })).markdown, /按响应分档计分/)
  })
})
test('无依据的空占位行留给模板，实际要求及整章排除仍校验原文范围', async () => {
  const { validateRole } = await import('../core/roles.js')
  const input = {
    reportSchema: 1,
    blocks: [
      { id: 'B1', section: 'S1', text: '随货登记' },
      { id: 'B4', section: 'S2', text: '付款' },
      { id: 'B7', section: 'S2', text: '结算' },
    ],
  }
  const missing = {
    kind: '项目基本信息',
    details: { 字段: '项目编号' },
    text: '未明确',
    refs: [],
    subitems: [],
    replaces: [],
  }
  const raw = { ...baseReport('a2'), items: [missing, reqItem('B1', '随货登记')] }
  const result = validateRole('a2', input, raw)
  assert.equal(result.items.length, 1)
  assert.equal(raw.items.length, 2)
  for (const invalid of [
    { text: 'ABC' },
    { refs: ['B999'] },
    { subitems: ['另有要求'] },
    { details: { 字段: '限价' } },
  ])
    assert.throws(() => validateRole('a2', input, { ...raw, items: [{ ...missing, ...invalid }] }))
  const score = (sections) =>
    validateRole('a3', input, {
      ...baseReport('a3'),
      items: [{ ...scoreItem, refs: ['B1'] }],
      excluded: [{ sections, reason: '商务或价格' }],
    })
  assert.deepEqual(
    score(['S2']).excluded.map((e) => e.id),
    ['B4', 'B7'],
  )
  assert.throws(() => score(['S3']), /不在当前批次/)
  assert.deepEqual(score(['S1']).excluded, [])
  assert.ok(score(['S1']).gaps.some((s) => s.includes('重复排除')))
})

test('输出截断后才分批，断点后只重试失败批次', async (t) => {
  const seen = []
  let fail = true
  t.mock.method(globalThis, 'fetch', async (_, req) => {
    const input = JSON.parse(JSON.parse(req.body).messages.at(-1).content)
    const { catalog, role, blocks, part, total } = input
    const respond = (output) => Response.json({ choices: [{ message: { content: JSON.stringify(output) } }] })
    if (catalog) return respond({ selected: catalog.map((x) => x.id) })
    seen.push(input)
    if (role === 'a3')
      return respond({
        ...baseReport(role),
        excluded: [{ sections: [blocks[0].section], reason: '非技术评审' }],
      })
    if (total === 1) return Response.json({ choices: [{ finish_reason: 'length' }] })
    if (fail && part === 2) {
      fail = false
      throw Error('network failure')
    }
    const items = blocks.filter((b) => !b.text.startsWith('#')).map((b) => reqItem(b.id, b.text.slice(0, 10)))
    return respond({
      ...baseReport(role),
      items,
      moreSections: ['S999'],
    })
  })
  await scoped({}, async () => {
    const call = async (data) => (await customerRequest('qa', data)).value
    const { id } = await call({
      action: 'submit',
      key: uid(),
      filename: '长报告.md',
      markdown:
        Array.from({ length: 8 }, (_, i) => '# 食材配送条款' + i + '\n' + '每日配送。'.repeat(440)).join(
          '\n',
        ) + '\n# 附录\n项目编号：TEST-2026',
    })
    const poll = async () => {
      for (let i = 0; i < 12; i++) {
        const state = await call({ action: 'status', id, advance: true })
        if (!['running', 'queued'].includes(state.status)) return state
      }
      throw Error('未完成')
    }
    const failed = await poll()
    assert.equal(failed.status, 'failed')
    const { lot, revision, available } = failed.packs[0]
    assert.deepEqual(available, ['scoring'])
    await call({ action: 'retry', type: 'requirements', id, lot, revision })
    assert.equal((await poll()).status, 'confirm', get('bid', id).error)
    const inputs = seen.filter((x) => x.role === 'a2')
    assert.deepEqual(
      inputs.map((x) => x.total),
      [1, 2, 2, 2],
    )
    assert.deepEqual(
      inputs.map((x) => x.part),
      [1, 1, 2, 2],
    )
    assert.deepEqual(inputs[2].blocks, inputs[3].blocks)
    assert.deepEqual(inputs[0].blocks, [...inputs[1].blocks, ...inputs[2].blocks])
    assert.equal(seen.filter((x) => x.role === 'a3').length, 1)
    const requirements = get('bid', id).packs[0].draft.requirements
    assert.equal(requirements.length, 10)
    assert.equal(requirements.find((x) => x.details.字段 === '项目编号').text, 'TEST-2026')
  })
})
test('现场响应回归：顶层疑问、引用与排除重叠和技术主题错章可本地修复，仍拒绝跨包引用', async () => {
  const { validateRole } = await import('../core/roles.js')
  const input = {
    reportSchema: 1,
    singlePass: true,
    blocks: [
      { id: 'B6', section: 'S001', text: '项目编号：TEST-2026' },
      { id: 'B10', section: 'S001', text: '采购人：测试' },
      { id: 'B170', section: 'S004', text: '项目团队不少于5人' },
    ],
  }
  const raw = {
    ...baseReport('a2'),
    doubts: [],
    items: [
      { kind: '项目基本信息', text: 'TEST-2026', details: { 字段: '项目编号' }, refs: ['B6'] },
      {
        kind: '项目整体服务需求',
        text: '项目团队不少于5人',
        details: { 主题: '人员配置与岗位要求', 要点: '团队' },
        refs: ['B170'],
      },
    ],
    excluded: [
      { sections: ['S001'], reason: '封面' },
      { refs: ['B170'], reason: '上下文' },
    ],
  }
  const parsed = validateRole('a2', input, raw)
  assert.equal(parsed.items[1].kind, '分项服务技术细则')
  assert.deepEqual(parsed.excluded, [{ id: 'B10', reason: '封面' }])
  assert.equal(raw.items[1].kind, '项目整体服务需求')
  assert.ok(parsed.gaps.some((x) => x.includes('重复排除')))
  assert.throws(() => validateRole('a2', input, { ...raw, items: [reqItem('B999', '错误引用')] }), /证据/)
  assert.throws(
    () => validateRole('a2', input, { ...raw, excluded: [{ sections: ['S002'], reason: '无效' }] }),
    /不在当前批次/,
  )
})

test('履约考核 HTML 表仅补同一行及明确总分的依据，不引用别的表格', async () => {
  const { validateRole } = await import('../core/roles.js')
  const lines = [
    '<table>',
    '<tr>',
    '<td>分值</td>',
    '</tr>',
    '<tr>',
    '<td colspan="2">总分：</td>',
    '<td>100</td>',
    '</tr>',
    '<tr>',
    '<td><p>考核办法</p>',
    '<p>低于90分扣除10%</p></td>',
    '</tr>',
    '</table>',
    '<table>',
    '<tr>',
    '<td>其他内容</td>',
    '</tr>',
    '</table>',
  ]
  const data = { reportSchema: 1, blocks: lines.map((text, i) => ({ id: 'B' + i, text })) }
  const output = validateRole('a2', data, {
    ...baseReport('a2'),
    items: [reqItem('B9', '总分100分，低于90分扣除10%')],
  })
  assert.deepEqual(output.items[0].refs, ['B9', 'B10', 'B5', 'B6'])
})

test('孤立行级结构偏差触发局部 rowRetry 自愈，并在账本记录 L1-L5 诊断与选章兜底', async (t) => {
  const { roleCall } = await import('../core/roles.js')
  const { supplementSelectedChunks } = await import('../core/heading-routing.js')
  const { retrievalIndex } = await import('../core/retrieval.js')
  const { evidenceIndex } = await import('../core/evidence.js')
  const { split } = await import('../core/source.js')
  const { headingIndex } = await import('../core/heading-routing.js')
  const requests = []
  t.mock.method(globalThis, 'fetch', async (_, req) => {
    const body = JSON.parse(req.body)
    const input = JSON.parse(body.messages.at(-1).content)
    requests.push({ temperature: body.temperature, input })
    if (input.repairItems) {
      return Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                items: [
                  {
                    kind: '交付物与验收',
                    text: '送货清单',
                    refs: ['B2'],
                    details: {
                      交付物名称: '送货清单',
                      '格式/份数': '一式四份',
                      提交节点: '每次配送随货',
                      验收标准: '双方签字确认',
                      验收资料: '签字送货清单',
                    },
                  },
                ],
              }),
            },
          },
        ],
      })
    }
    return Response.json({
      choices: [
        {
          message: {
            content: JSON.stringify({
              ...baseReport('a2'),
              items: [
                reqItem('B1', '每日 6:00 前送达'),
                { kind: '交付物与验收', text: '送货清单', refs: ['B2'], details: { 交付物名称: '送货清单' } },
              ],
            }),
          },
        },
      ],
    })
  })
  await scoped({}, async () => {
    const { output, call } = await roleCall(
      'a2',
      {
        blocks: [
          { id: 'B1', section: 'S1', text: '每日 6:00 前送达' },
          { id: 'B2', section: 'S1', text: '每次配送随货提供一式四份送货清单' },
        ],
        sections: [{ id: 'S1', headings: ['配送要求'] }],
      },
      { a2: { provider: 'openai' } },
    )
    assert.equal(requests.length, 2)
    assert.equal(requests[0].temperature, 0)
    assert.equal(requests[1].input.repairItems.length, 1)
    assert.equal(output.items[1].details['格式/份数'], '一式四份')
    const log = get('call', call.id)
    assert.equal(log.structureReport.rowRetried, true)
    assert.ok(log.reportRepairs.some((x) => x.includes('局部行级自愈')))
  })
  const md = '# 招标文件信息\n项目编号：DEMO-1\n## 评标信息\n|序号|评审因素|权重(%)|评分准则|\n|---|---|---|---|\n|1|配送方案|15|最高100分|'
  const { rows } = evidenceIndex(md, split(md))
  const sections = headingIndex(rows)
  const chunks = retrievalIndex(rows, sections)
  const a3Safety = supplementSelectedChunks(rows, chunks, sections, 'a3', ['S999'])
  assert.ok(a3Safety.ids.includes(chunks[1].id))
  assert.ok(a3Safety.supplemented.includes(chunks[1].id))
})
