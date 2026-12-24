import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { split, requiredTitles } from '../core/source.js'
import { execute } from '../core/agents.js'
import { analyzeIndexed, indexedNodes } from '../core/indexing.js'

const md = [
  '# 招标文件信息',
  '项目编号：DEMO',
  '项目名称：演示服务',
  '包号：B',
  '## 评标信息',
  '|1<br>应急方案|5|（一）评分内容：<br>1.物流配送应急预案；|',
  '<!-- 第 3 页 -->',
  '|||2.退货加急应急预案。（二）评分依据：每提供一项得12分，本小项累计最高得60分。|',
  '## 第三章用户需求书',
  '|序号|实质性条款具体内容|',
  '|1|★提供交接|',
  '<!-- 第 4 页 -->',
  '||记录。|',
  '注：请核验',
  '基准价按上月1至25日平均值。',
  '## 第四章投标文件组成要求及格式',
  '**投标文件组成：**',
  '- （1）实质性条款响应情况表',
  '- （2）应急方案（格式自定）',
  '- （3）项目详细报价',
  '**提醒：不要漏项**',
  '## 一、实质性条款响应情况表',
  '- 二、应急方案（格式自定）',
  '三、项目详细报价',
  '|项目名称|投标折扣率|备注|',
  '## 第五章合同条款及格式',
  '基准价取上月5日、15日、25日的平均值。',
  '临时增加配送量须在2小时内送达。',
].join('\n')
const sections = split(md),
  a = analyzeIndexed(sections)
const x = { sections, requirements: a.requirements, nodes: indexedNodes(a.requirements) }
const units = x.requirements.filter((r) => r.unit)

test('动态目录、来源角色、跨页证据和价格冲突分开建档', () => {
  assert.equal(sections.map((s) => s.raw).join(''), md)
  assert.deepEqual(requiredTitles(sections), ['实质性条款响应情况表', '应急方案', '项目详细报价'])
  assert.equal(a.index.lot, 'B')
  assert.equal(a.index.fields.length, 85)
  assert.equal(a.index.rows.find((r) => r.line === 6).role, '评审规则')
  assert.equal(a.requirements.find((r) => r.kind === '实质性条款').text, '★提供交接记录。')
  assert.equal(a.conflicts[0].sources.length, 2)
  assert.deepEqual(
    units.map((r) => r.unit),
    ['N2.1', 'N2.2'],
  )
  assert.deepEqual(units[0].scoreLines, [6, 8])
})
test('目录独立评审拦截错绑子项', async () => {
  const bad = structuredClone(x)
  bad.nodes[1].units.reverse()
  const result = await execute('review', bad, {}, { fixture: true })
  assert.equal(result.output.passed, false)
})
test('结构化路径保留冲突、子项和目录评审结果', async () => {
  const data = { sections }
  for (const stage of ['analyze', 'outline', 'review']) {
    const { output } = await execute(stage, data, {}, { fixture: true })
    Object.assign(data, output)
  }
  assert.ok(data.passed)
  assert.deepEqual(data.nodes, x.nodes)
  assert.deepEqual(data.conflicts, a.conflicts)
})
test('外部学校原文回归，不读示范稿', { skip: !process.env.BID_SAMPLE_MD }, () => {
  const source = readFileSync(process.env.BID_SAMPLE_MD, 'utf8')
  const parsed = split(source)
  const { requirements, index, conflicts } = analyzeIndexed(parsed)
  assert.equal(index.items.length, 21)
  assert.equal(parsed.filter((s) => s.form).length, 21)
  assert.deepEqual(
    indexedNodes(requirements)
      .filter((n) => n.units.length)
      .map((n) => n.units.length),
    [5, 6, 5, 5],
  )
  const clauses = requirements.filter((r) => r.kind === '实质性条款')
  assert.equal(clauses.length, 16)
  assert.ok(clauses[9].text.endsWith('手续。'))
  assert.ok(clauses[10].text.startsWith('★服务地点'))
  assert.ok(clauses[15].lines.includes(456))
  assert.ok(conflicts[0].sources.some((s) => s.line === 917))
  for (const line of [135, 139, 631, 755, 759, 1528, 1638])
    assert.ok(requirements.find((r) => r.unit === 'N11.1').lines.includes(line))
})
