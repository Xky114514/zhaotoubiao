// Import a local regression fixture from the tender and an already generated project.
// Keep the DOCX comparator outside the application, datastore and prompt pipeline.
import { view } from '../core/workflow.js'
import { prepare, evaluate } from '../core/eval.js'
import { check, split, hash, requiredTitles } from '../core/source.js'
import { find, put } from '../core/store.js'
const p = view(process.argv[2])
check(p.status === 'done' && p.results.assess?.matrix?.length === 21, '需要已复核的学校案例项目')
const markdown = p.markdown,
  sections = split(markdown)
const fixtures = await prepare(markdown, { write: p.results.write }, sections)
const expected = {
  titles: requiredTitles(sections),
  tags: sections.map((s) => s.tag),
  terms: [
    '配送服务方案',
    '质量保证方案',
    '应急方案',
    '规章管理制度、工作流程',
    '食品安全保障',
    '车辆要求',
    '食品安全员',
    '折扣率',
    '食品检验检测员',
    '冷库容积',
    '台风',
    '暴雨',
  ],
}
check(
  expected.titles.length === 21 &&
    expected.terms.every((t) => markdown.replace(/<[^>]+>|\s/g, '').includes(t)),
  '学校样本与回归基线不符',
)
const revision = hash({ markdown, expected, fixtures })
const id = 'school-' + revision.slice(0, 16)
if (!find('dataset', id))
  put(
    'dataset',
    {
      id,
      project: p.id,
      name: '食材配送 · 学校原文回归（自动基线）',
      parents: p.active,
      expected,
      fixtures,
      revision,
      markdown,
    },
    true,
  )
for (const stage of ['review', 'assess']) {
  const r = await evaluate({ datasets: [id], stage })
  console.log(stage, r.score, r.failures, r.cases[0].error || '')
  check(!r.failures && r.score === 100, '回归样本未通过正常输入或故障注入检查')
}
