import test from 'node:test'
import assert from 'node:assert/strict'
import { split } from '../core/source.js'
import { evidenceIndex } from '../core/evidence.js'
import { extractionBatches, headingIndex } from '../core/heading-routing.js'

function route(md) {
  const { rows } = evidenceIndex(md, split(md))
  const sections = headingIndex(rows)
  const batches = (role) => extractionBatches(rows, sections, role)
  return {
    sections,
    batches,
    refs: (role) =>
      batches(role)
        .flat()
        .map((r) => r.id),
  }
}

test('同名小节按完整路径区分，纯父标题随子节提供，资格与更正共享', () => {
  const input = route(
    [
      '# 招标文件',
      '## 采购需求',
      '### 细则',
      '甲项',
      '乙项',
      '## 评分标准',
      '### 细则',
      '甲项',
      '乙项',
      '## 资格条件',
      '证书原件',
      '## 更正',
      '更新日期',
    ].join('\n'),
  )
  assert.deepEqual(input.refs('a2'), ['B3', 'B4', 'B5', 'B10', 'B11', 'B12', 'B13'])
  assert.deepEqual(input.refs('a3'), ['B7', 'B8', 'B9', 'B10', 'B11', 'B12', 'B13'])
  assert.deepEqual(input.sections[4].headings, ['招标文件', '评分标准', '细则'])
  assert.equal(input.batches('a3')[0][1].path, '招标文件 / 评分标准 / 细则')
})

test('章节整体换批，超长章节每段保留相同索引和标题路径', () => {
  const lines = (n) => Array.from({ length: n }, (_, i) => '内容 ' + i)
  const input = route(
    ['# 采购需求', '## 清单甲', ...lines(34), '## 清单乙', ...lines(20), '## 清单丙', ...lines(90)].join(
      '\n',
    ),
  )
  const parts = input.batches('a2')
  assert.deepEqual(
    parts.slice(0, 2).map((p) => p.length),
    [35, 21],
  )
  assert.ok(
    parts
      .slice(2)
      .flat()
      .every((r) => r.section === input.sections[3].id && r.path === '采购需求 / 清单丙'),
  )
  assert.equal(new Set(input.refs('a2')).size, 147)
  assert.deepEqual(input.refs('a3'), [])
})

test('无标题混合文本保留双路上下文，Setext 标题也能分流', () => {
  const input = route('设备按期交付。\n方案评分满分 20 分。')
  for (const role of ['a2', 'a3']) assert.deepEqual(input.refs(role), ['B1', 'B2'])
  const titled = route('采购需求\n====\n设备数量为 3。\n\n评分标准\n====\n优良中差。')
  assert.deepEqual(titled.refs('a2'), ['B1', 'B3'])
  assert.deepEqual(titled.refs('a3'), ['B5', 'B7'])
})

test('模型选章后合并数百行正文，超过网关容量才拆分，跨批表头保留', () => {
  const md = [
    '# 采购需求',
    ...Array.from({ length: 500 }, (_, i) => '配送需求第' + i + '项，应提供冷藏运输。'),
    '# 投标报价',
    '单独报价。',
    '# 技术评分',
    '|评分项|评分规则|',
    '|---|---|',
    ...Array.from({ length: 260 }, (_, i) => '|方案' + i + '|' + '技术'.repeat(300) + '|'),
  ].join('\n')
  const { rows } = evidenceIndex(md, split(md))
  const sections = headingIndex(rows)
  const batch = extractionBatches(rows, sections, 'a2', [sections[0].id])
  assert.equal(batch.length, 1)
  assert.equal(batch[0].length, 501)
  const score = extractionBatches(rows, sections, 'a3', [sections[2].id])
  assert.equal(score.length, 2)
  assert.deepEqual(score[1][0].header, ['评分项', '评分规则'])
  assert.deepEqual(
    score.flat().map((b) => b.id),
    sections[2].refs,
  )
  assert.ok(score.every((g) => JSON.stringify(g).length < 155000))
  assert.deepEqual(extractionBatches(rows, sections, 'a2', []), [])
})

test('非 Markdown 标题的独立清单小节按来源分开，按编号只回取命中的一节', () => {
  const sources = ['实施方案', '质量保证方案'].map((title, i) => ({
    title,
    id: 'S' + i,
    path: ['投标文件组成', title],
  }))
  const rows = sources.map((s, i) => ({ id: 'B' + i, source: s.id, path: '投标文件组成', text: s.title }))
  const sections = headingIndex(rows, sources)
  assert.deepEqual(
    sections.map((x) => x.headings),
    sources.map((s) => s.path),
  )
  assert.deepEqual(
    extractionBatches(rows, sections, 'a3', ['S1'])
      .flat()
      .map((x) => x.id),
    ['B1'],
  )
})

test('末级标题独立索引，跨页评分因素整体召回，额度不足不读半项', async () => {
  const { retrievalIndex, chooseChunks, retrieve } = await import('../core/retrieval.js')
  const md = [
    '# 项目',
    '## 技术评分',
    '|序号|评审因素|评分标准|',
    '|---|---|---|',
    '|1|冷链|' + '甲'.repeat(3900) + '|',
    '|2|应急|' + '乙'.repeat(900) + '|',
    '<!-- 第 2 页 -->',
    '||||' + '丙'.repeat(1200) + '|',
    '|---|---|---|',
    '|3|配送|' + '丁'.repeat(10600) + '|',
    '## 附件',
    '其他内容',
  ].join('\n')
  const { rows } = evidenceIndex(md, split(md))
  const index = retrievalIndex(rows, headingIndex(rows))
  assert.ok(index.every((c) => c.size <= 5000 && c.headings.length === 2))
  const factor = index.find((c) => c.refs.includes('B6'))
  assert.ok(factor.refs.includes('B8'))
  assert.ok(factor.header.includes('评审因素'))
  const large = index.filter((c) => c.refs.includes('B10'))
  assert.equal(large.length, 3)
  const selected = chooseChunks(index, [large[1].id, large[0].id])
  assert.equal(selected.ids.length, 3)
  const result = retrieve(rows, index, selected.ids)
  assert.equal(result.blocks.length, 1)
  assert.equal(result.blocks[0].text, rows.find((r) => r.id === 'B10').text)
  const partial = chooseChunks(
    index,
    [large[1].id],
    Array.from({ length: 23 }, (_, i) => 'prior' + i),
  )
  assert.equal(partial.ids.length, 23)
  assert.equal(partial.skipped.length, 1)
})
test('新在线流程按请求容量打包，不受原来的行数、25块上限影响，超长评分行不拆散', async () => {
  const { reportSections } = await import('../core/heading-routing.js')
  const { retrievalIndex, reportInputs } = await import('../core/retrieval.js')
  const md = [
    '# 采购需求',
    ...Array.from({ length: 505 }, (_, i) => '配送要求第' + i + '项'),
    '# 评标办法',
    '|序号|评审因素|评分准则|',
    '|---|---|---|',
    ...Array.from(
      { length: 46 },
      (_, i) => '|' + i + '|方案' + i + '|' + '乙'.repeat(i === 35 ? 11000 : 4100) + '|',
    ),
  ].join('\n')
  const { rows } = evidenceIndex(md, split(md))
  const sections = headingIndex(rows),
    index = retrievalIndex(rows, sections)
  const get = (role) => reportInputs(rows, index, reportSections(rows, sections, role))
  const a2 = get('a2'),
    a3 = get('a3')
  assert.equal(a2.length, 1)
  assert.equal(a2[0].blocks.length, 506)
  assert.equal(a3.length, 2)
  assert.ok(a3.every((p) => JSON.stringify(p.blocks).length <= 150000))
  assert.deepEqual(
    a3.flatMap((p) => p.blocks.map((b) => b.id)),
    sections[1].refs,
  )
  assert.equal(a3.flatMap((p) => p.blocks).filter((b) => b.text.includes('乙'.repeat(11000))).length, 1)
  assert.ok(a3[1].blocks[0].header.includes('评分准则'))
})
