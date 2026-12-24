import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { split, requiredTitles } from '../core/source.js'
import { execute } from '../core/agents.js'
import { analyzeIndexed, indexedNodes } from '../core/indexing.js'
import { temperatureConflict, checkDrill, assessIndexed, assembleChapters } from '../core/forms.js'
import { assemble } from '../core/document.js'
import { unzipSync, strFromU8 } from 'fflate'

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
test('评分子项断点复用及局部重写', async () => {
  const approval = (await execute('review', x, {}, { fixture: true })).output
  const cache = {}
  const options = {
    fixture: true,
    cache,
    onProgress(c, v) {
      cache[c.key] = v
    },
  }
  const partial = await execute('write', { ...x, approval }, {}, { ...options, slice: true })
  assert.equal(partial.partial, true)
  const programs = []
  const full = await execute(
    'write',
    { ...x, approval },
    {},
    { ...options, onProgram: (step) => programs.push(step) },
  )
  assert.equal(programs.length, 2)
  assert.ok(programs.every((s) => s.status === 'done' && s.ms >= 0))
  assert.equal(programs[1].parsed.章节.length, full.output.chapters.length)
  assert.deepEqual(
    full.calls.map((c) => c.cached),
    [true, false],
  )
  const retry = await execute(
    'write',
    { ...x, approval },
    {},
    { fixture: true, node: 'N2.2', previous: full.output.chapters },
  )
  assert.deepEqual(
    retry.calls.map((c) => c.label),
    ['N2.2'],
  )
  assert.deepEqual(retry.output.chapters[1].units[0], full.output.chapters[1].units[0])
})
test('冲突只入待办，假设有标记，漏算签收或伪造事实应阻止交付', async () => {
  const tasks = new Map(
    units.map((r) => [
      r.unit,
      {
        id: r.unit,
        title: r.text,
        requirement: r.id,
        lines: r.lines,
        body:
          r.text +
          '接到临时加餐需求后由调度员指派专人跟踪。退货时隔离问题批次，更换后现场验收并签收。' +
          '双方核对批次和签收记录并留档。'.repeat(17),
      },
    ]),
  )
  const chapters = assembleChapters(x, a, tasks)
  const assessment = assessIndexed({ ...x, chapters }, a)
  assert.equal(assessment.passed, true)
  assert.equal(assessment.manual[0].node, 'N3')
  assert.ok(checkDrill(chapters[1].body, 120))
  assert.equal(checkDrill(chapters[1].body, 60), false)
  const doc = await assemble('演示', { ...x, chapters, approval: { passed: true }, ...assessment })
  assert.ok(doc.pending.some((t) => t.includes('基准价')))
  assert.match(strFromU8(unzipSync(doc.bytes)['word/document.xml']), /<w:tbl>/)
  chapters[1].body = chapters[1].body.replace('入校签收', '其他')
  chapters[2].body += '我公司已取得全部资质。'
  const blocked = assessIndexed({ ...x, chapters }, a)
  assert.ok(blocked.issues.some((i) => i.node === 'N2.1'))
  assert.ok(blocked.issues.some((i) => i.node === 'N3' && i.message.includes('企业事实')))
})

test('车厢温度区分演练读数与需求上限', () => {
  const requirement = '配送过程中车厢温度为小于或等于8℃'
  assert.equal(temperatureConflict('车厢温度显示7.2℃，车厢温度不高于8℃', requirement), false)
  assert.equal(temperatureConflict('车厢温度显示8.2℃', requirement), true)
  assert.equal(temperatureConflict('车厢温度不高于10℃', requirement), true)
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
