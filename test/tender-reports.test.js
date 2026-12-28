import test from 'node:test'
import assert from 'node:assert/strict'
import { Packer } from 'docx'
import { unzipSync, strFromU8 } from 'fflate'
import { reportDocument } from '../web/report-word.js'
import { validateReport } from '../core/report-schema.js'
import { buildReports, reportMarkdown } from '../core/reports.js'
import { chapters, fields, delivery, overview } from '../core/report-fields.js'

const shared = { gaps: [], moreSections: [], excluded: [] }
const req = (n, text, details) => ({ kind: chapters[n], text, details, refs: ['B1'] })
const items = [
  req(0, '测试学校', { 字段: '采购人' }),
  req(1, '保障供餐', { 主题: '项目背景与目标' }),
  { ...req(2, '人员配置', { 主题: '人员要求 ★', 要点: '岗位' }), subitems: ['持健康证明', '在职人员'] },
  req(3, '须登记来源', { 要点: '货源' }),
  req(
    4,
    '随货清单',
    Object.fromEntries(delivery.map((k, i) => [k, ['送货清单', '纸质', '随货', '双方签字', '签收凭据'][i]])),
  ),
]
const purchase = { ...shared, items, category: '服务', industry: '食材配送' }
const evidence = { blocks: [{ id: 'B1', text: '★人员要求' }] }
const score = {
  kind: '技术',
  text: '@原文',
  points: 100,
  weight: 15,
  refs: ['B2'],
  details: {
    评审因素: '配送方案',
    原编号: '2',
    评审维度: '方案完整性',
    是否暗标: '未明确',
    是否强制: '未明确',
  },
}
const summary = {
  ...Object.fromEntries(overview.map((k) => [k, '未明确'])),
  评分章节名称: '技术部分',
  '技术分总分/权重': '75%',
  refs: ['B1'],
}
const rating = () => ({
  ...shared,
  method: '综合评分法',
  overview: [summary],
  items: [structuredClone(score)],
})
const table = {
  blocks: [
    { id: 'B1', text: '|序号|评审因素|权重(%)|评分准则|' },
    { id: 'B2', text: '|2|配送方案|15|评分内容<br>逐项评审' + '保留细则。'.repeat(1200) + '|' },
    { id: 'B3', text: '||||跨页尾行，缺方案不得分。|', continues: 'B2' },
    { id: 'B4', text: '|3|应急方案|10|不得串行|' },
  ],
}
test('按五章及技术评分两表生成，长因素跨页续行、编号、权重、验收资料在 Word 和 Markdown 均完整', async () => {
  const out = rating()
  validateReport('a2', evidence, purchase)
  validateReport('a3', table, out)
  const { requirements, scoring } = buildReports({
    reportSchema: 1,
    requirements: items,
    factors: out.items,
    overview: out.overview,
  })
  assert.equal(requirements.filter((x) => x.level === 1).length, 5)
  assert.deepEqual(
    requirements[1].rows.map((r) => r.cells[0]),
    fields,
  )
  assert.equal(requirements[1].rows[2].cells[1], '测试学校')
  assert.equal(scoring[1].rows[0].cells[1], '75%')
  assert.equal(scoring[3].rows.length, 1)
  assert.equal(scoring[3].rows[0].cells[2], '100 分 / 15%')
  assert.deepEqual(scoring[3].rows[0].refs, ['B2', 'B3'])
  for (const [type, doc] of Object.entries({ requirements, scoring })) {
    const md = reportMarkdown(doc)
    const file = await Packer.toBuffer(reportDocument(doc, type))
    const xml = strFromU8(unzipSync(file)['word/document.xml'])
    assert.match(xml, /w:tblHeader/)
    assert.match(xml, /w:shd/)
    assert.match(xml, /w:tblBorders/)
    for (const s of [xml, md]) {
      assert.doesNotMatch(s, /待核对|商务标|不得串行|@原文/)
      if (type === 'requirements') {
        for (const term of [...chapters, '签收凭据', '持健康证明', '3.1 人员要求 ★'])
          assert.ok(s.includes(term))
      } else {
        assert.equal(s.match(/保留细则。/g).length, 1200)
        assert.match(s, /跨页尾行，缺方案不得分/)
        assert.match(s, /100 分 \/ 15%/)
      }
    }
  }
})
test('Schema 拒绝旧模块、缺字段、错误类型、越界证据、无依据星号和串行', () => {
  for (const entry of [
    req(0, '错误', { 字段: '限价' }),
    req(4, '报告', {}),
    { ...items[0], kind: '资格性要求' },
    { ...items[0], refs: ['B9'] },
  ])
    assert.throws(() => validateReport('a2', evidence, { ...purchase, items: [entry] }))
  assert.throws(
    () => validateReport('a2', { blocks: [{ id: 'B1', text: '未标记' }] }, purchase),
    /原文未标注/,
  )
  for (const patch of [
    { details: {} },
    { points: '100' },
    { weight: 115 },
    { refs: ['B2', 'B4'] },
    { refs: ['B9'] },
  ])
    assert.throws(() => validateReport('a3', table, { ...rating(), items: [{ ...score, ...patch }] }))
  assert.throws(
    () => validateReport('a3', table, { ...rating(), overview: [{ ...summary, refs: ['B9'] }] }),
    /证据/,
  )
})
test('横向表格跨页缩列时保留前半段与续页，忽略其他因素及上层技术组权重', () => {
  const blocks = [
    { id: 'B1', text: '|2||技术部分||75|' },
    { id: 'B2', text: '||序<br>号|评审因素|权重<br>(%)|评分准则|', continues: 'B1' },
    { id: 'B3', text: '||1|车辆|5|其他项|', continues: 'B1' },
    { id: 'B4', text: '|||（一）评分内容：质量与路线|' },
    { id: 'B5', text: '|2<br>配送方案|15|（二）评分依据：按档计分|' },
  ]
  const out = rating()
  Object.assign(out.items[0], { refs: ['B5'], weight: 75 })
  validateReport('a3', { blocks }, out)
  assert.equal(out.items[0].weight, 15)
  assert.equal(out.items[0].text, '（一）评分内容：质量与路线\n（二）评分依据：按档计分')
})
test('评分汇总按原名和同包细则核对，补回明确满分，不把商务、诚信项混进技术评分', async () => {
  const { reconcileScoreTables } = await import('../core/score-table.js')
  const { verify } = await import('../core/verify.js')
  const header = ['序号', '评审要素', '评审标准', '分值', '权重']
  const lines = [
    '|序号|评审因素|权重(%)|评分准则|',
    '|2|配送方案|15|优秀得100分，合格得25<br>分|',
    '|3|认证情况|5|认证得100分|',
    '|4|诚信情况|5|按信用计分|',
    '|序号|评审要素|评审标准|分值|权重|',
    '|1|配送方案|详见招标文件|100|15|',
    '|2|认证情况|详见招标文件|100|5|',
    '|3|诚信情况|详见招标文件|100|5|',
  ]
  const rows = lines.map((text, i) => ({
    text,
    id: 'B' + (i + 1),
    lot: ['A'],
    tags: [],
    ...(i >= 5 ? { table: { header, cells: text.slice(1, -1).split('|') } } : {}),
  }))
  const full = {
    ...rating(),
    items: [{ ...score, text: '优秀得100分，合格得25\n分', points: null }],
    excluded: [
      { id: 'B3', reason: '商务评分' },
      { id: 'B4', reason: '非技术评审' },
    ],
  }
  const index = {
    ...rating(),
    overview: [{ ...summary, refs: ['B5'] }],
    items: rows.slice(5).map((row) => ({
      ...score,
      refs: [row.id],
      text: '详见招标文件',
      weight: Number(row.table.cells.at(-1)),
      details: { ...score.details, 评审因素: row.table.cells[1] },
    })),
  }
  const [detail, other] = reconcileScoreTables(rows, [full, index])
  assert.equal(other.items.length, 0)
  assert.equal(other.overview.length, 0)
  assert.deepEqual(
    other.excluded.map((e) => e.id),
    ['B7', 'B8'],
  )
  const factor = detail.items[0]
  assert.equal(factor.points, 100)
  assert.equal(factor.details.原编号, '2')
  assert.deepEqual(factor.refs, ['B2', 'B6'])
  assert.equal(full.items[0].points, null)
  const check = (weight) =>
    verify(rows, {
      requirements: [],
      factors: [{ ...factor, weight, id: 'F1', ranges: [], units: [], doubts: [] }],
    }).filter((i) => /权重|单位|分值/.test(i.message))
  assert.deepEqual(check(15), [])
  assert.ok(check(25).length)
  index.items[0].weight = 20
  assert.equal(reconcileScoreTables(rows, [full, index])[1].items.length, 1)
  index.items[0].weight = 15
  rows[5].lot = ['B']
  assert.equal(reconcileScoreTables(rows, [full, index])[1].items.length, 1)
})
test('仅依据唯一同名表格行补全缺失规则，保留跨页内容并排除单列的价格总览', () => {
  const blocks = [
    { id: 'B0', text: '|2||技术部分||75|' },
    ...table.blocks,
    { id: 'B5', text: '|1||价格||10|' },
    { id: 'B6', text: '正文' },
  ]
  const data = { blocks }
  const out = rating()
  out.overview = [
    { ...summary, refs: ['B0'] },
    { ...summary, 评分章节名称: '评分细则（A包）价格部分', refs: ['B5'] },
  ]
  delete out.items[0].text
  out.items[0].refs = ['B0', 'B1', 'B2']
  const raw = structuredClone(out)
  validateReport('a3', data, out)
  assert.deepEqual(out.items[0].refs, ['B2', 'B3'])
  assert.match(out.items[0].text, /跨页尾行/)
  assert.equal(out.overview.length, 1)
  assert.deepEqual(out.excluded.at(-1).refs, ['B5'])
  for (const refs of [['B0'], ['B2', 'B999'], ['B2', 'B4'], ['B4'], ['B6']])
    assert.throws(() =>
      validateReport('a3', data, { ...structuredClone(raw), items: [{ ...raw.items[0], refs }] }),
    )
})
test('正文与子项自动去重、规范化主题排序、评分来源位置、剔除说明与原件表格引用', async () => {
  const { repairReport, diagnoseReport } = await import('../core/report-repair.js')
  const changes = new Set()
  const rawA2 = {
    ...shared,
    category: '服务类',
    industry: '食材配送',
    items: [
      {
        kind: '分项服务技术细则',
        text: '项目负责人1名；食品安全员2名；食品检验检测员2名。',
        subitems: ['项目负责人1名；', '食品安全员2名；', '食品检验检测员2名。'],
        details: { 主题: '人员配置 ★', 要点: '岗位构成' },
        refs: ['B1'],
      },
      {
        kind: '分项服务技术细则',
        text: '禁止非法转包分包',
        details: { 主题: '总体实施要求', 要点: '禁止转包分包' },
        refs: ['B1'],
      },
    ],
  }
  const repaired = repairReport('a2', { ...evidence, reportSchema: 1 }, rawA2, changes)
  assert.equal(repaired.items[0].text, '')
  assert.equal(repaired.items[0].details.主题, '人员配置与岗位要求 ★')
  assert.equal(repaired.items[1].kind, '项目整体服务需求')
  assert.ok(changes.has('去重正文与子项复读'))
  const diag = diagnoseReport('a2', evidence, repaired, { changes })
  assert.equal(diag.firstPassValid, false)
  assert.ok(diag.driftLayers.L5_content_quality.includes('去重正文与子项复读'))
  const rows = [
    { id: 'B1', line: 1, page: 5, path: '评标信息', text: '|序号|评审因素|权重(%)|评分准则|', table: { id: 1, row: 1, isHeader: true, header: ['序号', '评审因素', '权重(%)', '评分准则'], cells: ['序号', '评审因素', '权重(%)', '评分准则'] } },
    { id: 'B2', line: 2, page: 5, path: '评标信息', text: '|1|配送服务方案|15|按方案内容评分|', table: { id: 1, row: 2, isHeader: false, header: ['序号', '评审因素', '权重(%)', '评分准则'], cells: ['1', '配送服务方案', '15', '按方案内容评分'] } },
  ]
  const reports = buildReports(
    {
      reportSchema: 1,
      lot: 'A包',
      requirements: repaired.items,
      factors: [{ ...score, refs: ['B2'], text: '按方案内容评分', details: { ...score.details, 来源位置: '评标信息表序号 2-1' } }],
      overview: [summary],
      excludedNotes: ['商务/资信类：已剔除认证与业绩评分', '价格类：已剔除价格分计算方法'],
    },
    undefined,
    rows,
  )
  const reqMd = reportMarkdown(reports.requirements)
  assert.match(reqMd, /- \*\*岗位构成：\*\*\n    - 项目负责人1名/)
  assert.doesNotMatch(reqMd, /岗位构成：\*\* 未明确/)
  assert.match(reqMd, /3\.1 人员配置与岗位要求 ★/)
  const scoreMd = reportMarkdown(reports.scoring)
  assert.match(scoreMd, /来源位置/)
  assert.match(scoreMd, /评标信息表序号 2-1/)
  assert.match(scoreMd, /3\. 分标包\/子项目评分/)
  assert.match(scoreMd, /剔除说明/)
  assert.match(scoreMd, /原件表格引用/)
  assert.match(scoreMd, /原件第 5 页评分表/)
})
