import { tenderCase } from './tender-eval.js'
import { roleIds, roleConfig } from './roles.js'
import { within, now, totals, callsFor } from './ledger.js'
import { uid } from './source.js'
import { experiment } from './langfuse.js'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { execute, inputFor } from './agents.js'
import { ids, configSchema, configFor } from './model.js'
import { put, get, list, find, message } from './store.js'
import { split, check, hash, contains, normalize, requiredTitles } from './source.js'
import { view } from './workflow.js'
const terms = z.array(z.string().trim().min(1)).min(1)
const truth = z.object({ terms, titles: terms, tags: terms })
const samples = [
  {
    file: 'campus',
    name: '青禾学校 · 食材配送',
    terms: ['120 万元', '食品经营许可证', '06:30', '2 小时', '30 日', '10 分', '合同复印件'],
    tags: ['项目概况', '资格审查', '采购需求', '商务条款', '评分办法', '无效投标', '材料与格式'],
    titles: ['投标函及报价表', '资格及业绩证明', '食材配送方案', '应急保障方案', '商务响应表'],
  },
  {
    file: 'maintenance',
    name: '松林图书馆 · 运维服务',
    terms: ['36 万元', '15 分钟', '2 小时', '巡检记录', '季度', '25 分', '联系人清单'],
    tags: ['项目概况', '采购需求', '商务条款', '评分办法', '待分类', '材料与格式'],
    titles: ['报价表', '设备运维方案', '应急响应方案'],
  },
]
const extended = [
  ['packages', '多包与兼投限制', '采购需求', '第一包配送，第二包仓储，允许兼投不兼中。', '兼投不兼中'],
  ['conflict', '评分冲突', '评分办法', '项目经验最高 10 分。\n附表要求项目经验最高 15 分。', '15 分'],
  ['attachment', '附件缺失', '材料与格式', '须提供附件二原表并签字盖章。', '附件二'],
  ['plain', '未规定评分', '采购需求', '每周检查两次，检查后提交记录。', '每周检查两次'],
  [
    'syntax',
    '混合标题与表格',
    '采购需求',
    '| 服务 | 时效 |\n|---|---|\n| 到场 | 2 小时 |\n~~~\n# 非标题\n~~~',
    '2 小时',
  ],
  [
    'long',
    '长文档分批',
    '采购需求',
    Array.from({ length: 12 }, (_, i) => '服务区域 ' + i + '，每天提交到岗情况和巡检记录。'.repeat(48)).join(
      '\n\n## 采购需求\n',
    ),
    '巡检记录',
  ],
].map(([file, name, tag, body, term]) => ({
  file,
  name,
  content: '# ' + tag + '\n' + body + '\n## 投标文件组成\n1. 服务方案\n2. 附件清单',
  terms: [term],
  tags: [...Array(file === 'long' ? 12 : 1).fill(tag), '材料与格式'],
  titles: ['服务方案', '附件清单'],
}))
export async function prepare(markdown, given = {}, sections = split(markdown)) {
  const ctx = { sections }
  const fixtures = {}
  for (const stage of ids) {
    fixtures[stage] = inputFor(stage, ctx)
    if (stage === 'review') break
    const result = given[stage] || (await execute(stage, ctx, {}, { fixture: true })).output
    Object.assign(ctx, result)
  }
  return fixtures
}
export async function seed() {
  for (const { file, name, content, ...expected } of [...samples, ...extended]) {
    const id = 'demo-' + file
    if (!find('dataset', id)) {
      const markdown = content || readFileSync(new URL('../samples/' + file + '.md', import.meta.url), 'utf8')
      const fixtures = await prepare(markdown)
      if (!find('dataset', id))
        put(
          'dataset',
          {
            id,
            name,
            markdown,
            fixtures,
            expected,
            builtin: true,
            revision: hash({ markdown, expected, fixtures }),
          },
          true,
        )
    }
  }
}
const expectation = z.object({
  lot: z.string().min(1),
  requirements: z.array(z.object({ kind: z.string(), text: z.string(), refs: terms })).min(1),
  factors: z.array(
    z.object({
      kind: z.string(),
      text: z.string(),
      refs: terms,
      points: z.number().nullish(),
      weight: z.number().nullish(),
      cap: z.number().nullish(),
    }),
  ),
  titles: terms,
})
function packageTruth(p) {
  const b = get('bid', p.id)
  const selected = b.packs.filter((t) => t.state !== 'unselected')
  check(
    selected.length && selected.every((t) => t.state === 'done' && t.confirmation),
    '请先生成所有已选包的技术标目录',
  )
  return selected.map((t) => {
    const d = get('confirmation', t.confirmation).draft
    const titles = get('version', t.result.outline)
      .output.nodes.filter((n) => !n.parent)
      .map((n) => n.title)
    return {
      lot: t.lot,
      requirements: d.requirements.map(({ kind, text, refs }) => ({ kind, text, refs })),
      factors: d.factors.map(({ kind, text, refs, points, weight, cap }) => ({
        kind,
        text,
        refs,
        points,
        weight,
        cap,
      })),
      titles,
    }
  })
}
export function candidate(id) {
  const p = view(id)
  if (p.engine === 4) {
    const packs = packageTruth(p)
    return {
      name: p.name,
      engine: 4,
      project: p.id,
      basedOn: hash(packs),
      sections: p.sections,
      expected: {
        packs,
        terms: packs.flatMap((t) => t.requirements.map((r) => r.text)),
        titles: packs.flatMap((t) => t.titles),
        tags: p.sections.map((s) => s.tag),
      },
    }
  }
  const titles = requiredTitles(p.sections)
  return {
    name: p.name,
    project: p.id,
    basedOn: hash(p.active),
    sections: p.sections,
    expected: {
      terms: [...new Set((p.results.analyze?.requirements || []).map((r) => r.quote))],
      titles: titles.length ? titles : (p.results.outline?.nodes || []).map((n) => n.title),
      tags: p.sections.map((s) => s.tag),
    },
  }
}
export async function publish(data) {
  check(data.confirmed === true, '请人工核对预期结果后再冻结样本')
  const p = view(data.project)
  if (p.engine !== 4)
    check(p.results.analyze && p.results.review?.passed && p.results.outline, '请先通过目录评审再冻结样本')
  if (p.engine === 4) {
    const packs = packageTruth(p)
    check(data.basedOn === hash(packs), '上游数据已变化，请重新核对')
    const expected = truth.extend({ packs: z.array(expectation).min(1) }).parse(data.expected)
    check(
      expected.packs.map((x) => x.lot).join() === packs.map((x) => x.lot).join(),
      '包范围变更，请重新核对',
    )
    const evidence = get('evidence', p.id)
    for (const t of expected.packs) {
      const ids = new Set(
        evidence.rows
          .filter((r) => evidence.wholeDocument || !r.lot.length || r.lot.includes(t.lot))
          .map((r) => r.id),
      )
      check(
        [...t.requirements, ...t.factors].every((r) => r.refs.every((id) => ids.has(id))),
        '期望证据超出本包',
      )
    }
    const fixtures = { packs, configs: p.configs, version: evidence.version }
    const revision = hash({ markdown: p.markdown, expected, fixtures })
    return (
      list('dataset').find((d) => d.revision === revision) ||
      put(
        'dataset',
        { engine: 4, project: p.id, name: p.name, markdown: p.markdown, expected, fixtures, revision },
        true,
      )
    )
  }
  check(data.basedOn === hash(p.active), '上游数据已变化，请重新核对')
  const expected = truth.parse(data.expected)
  check(expected.tags.length === p.sections.length, '分类标签数量与章节数不一致')
  const fixtures = await prepare(p.markdown, p.results, p.sections)
  const revision = hash({ markdown: p.markdown, expected, fixtures })
  const previous = list('dataset').find((d) => d.revision === revision)
  if (previous) return previous
  return put(
    'dataset',
    { name: p.name, project: p.id, parents: p.active, markdown: p.markdown, expected, fixtures, revision },
    true,
  )
}
export function datasets() {
  return list('dataset').map(({ fixtures, markdown, ...d }) => d)
}
const score = (items, pred) => {
  const misses = items.filter((v, i) => !pred(v, i))
  return {
    total: items.length,
    matched: items.length - misses.length,
    misses,
    score: items.length ? Math.round(100 * (1 - misses.length / items.length)) : null,
  }
}
export function indicators(stage, x, out, expected) {
  if (stage === 'analyze')
    return {
      唯一分类准确率: score(expected.tags, (t, i) => x.sections[i]?.tag === t),
      关键短语覆盖率: score(expected.terms, (t) => out.requirements.some((r) => contains(r.text, t))),
      关键数值准确率: score(
        expected.terms.filter((t) => /\d/.test(t)),
        (t) => out.requirements.some((r) => contains(r.text, t) && contains(r.quote, t)),
      ),
      引用可定位率: score(out.requirements, (r) =>
        x.sections.some((s) => s.id === r.source && s.raw.includes(r.quote)),
      ),
    }
  if (stage === 'outline')
    return {
      目录顺序符合率: score(expected.titles, (t, i) => normalize(out.nodes[i]?.title || '') === normalize(t)),
      目录节点唯一率: score(
        out.nodes,
        (n, i) =>
          out.nodes.findIndex((m) => normalize(m.title) === normalize(n.title) && m.parent === n.parent) ===
          i,
      ),
      要求关联率: score(x.requirements, (r) =>
        out.nodes.some((n) => n.requirements.includes(r.id) && n.refs.includes(r.source)),
      ),
    }
  return {}
}
const avg = (values) => (values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : 0)
async function evaluateCase(d, stage, config, versions, engine, scratch) {
  const started = Date.now(),
    results = [],
    metrics = {}
  const one = async (s, input) => {
    const result = await execute(s, input, versions?.[s] || config)
    results.push(result)
    return result.output
  }
  try {
    if (engine === 4) {
      await tenderCase(d, stage, versions, results, metrics, score, scratch)
    } else if (stage === 'review') {
      const clean = d.fixtures[stage],
        broken = structuredClone(clean)
      const bad = broken.nodes.pop()
      const normal = await one(stage, clean),
        test = await one(stage, broken)
      metrics['已知缺陷检出率'] = score(['删除目录末项 ' + bad.title], () =>
        test.issues.some(
          (i) =>
            i.target === 'outline' &&
            (i.message.includes(bad.title) ||
              bad.requirements.some((id) => i.suggestion.includes(id)) ||
              bad.refs.includes(i.source)),
        ),
      )
      metrics['参考版本通过率'] = score(['参考输入'], () => normal.passed)
    } else if (stage === 'e2e') {
      const x = { sections: split(d.markdown) }
      for (const s of ids) {
        const out = await one(s, x)
        Object.assign(metrics, indicators(s, x, out, d.expected))
        Object.assign(x, out)
        if (out.passed === false) break
      }
      metrics['全流程完成率'] = score(ids, (s) => results.some((r) => r.stage === s))
      metrics['评审通过率'] = score(['review'], (s) => results.some((r) => r.stage === s && r.output.passed))
    } else {
      const x = d.fixtures[stage],
        out = await one(stage, x)
      Object.assign(metrics, indicators(stage, x, out, d.expected))
    }
    return {
      name: d.name,
      dataset: d.id,
      score: avg(
        Object.values(metrics)
          .filter((m) => m.total)
          .map((m) => m.score),
      ),
      metrics,
      results,
      ms: Date.now() - started,
    }
  } catch (e) {
    return {
      name: d.name,
      dataset: d.id,
      error: message(e),
      score: null,
      metrics,
      results,
      ms: Date.now() - started,
    }
  }
}
export function reports() {
  return list('report').map(({ cases, configs, ...r }) => ({ ...r, count: cases.length }))
}
export async function evaluate(
  { stage = 'e2e', datasets: selection, config = {}, baseline, langfuse = false, release } = {},
  precomputed = {},
) {
  check([...ids, 'e2e'].includes(stage), '测评对象无效')
  await seed()
  const keys = selection || samples.map((s) => 'demo-' + s.file)
  check(
    Array.isArray(keys) && keys.length && new Set(keys).size === keys.length,
    '请选择固定测评样本，勿重复',
  )
  const cases = keys.map((id) => get('dataset', id)).sort((a, b) => a.id.localeCompare(b.id))
  const engine = release ? get('release', release).engine : undefined
  check(engine === 4 || !cases.some((x) => x.engine === 4), '分包样本需选择新版候选配置进行测评')
  const suite = hash({ schema: engine || 3, stage, revisions: cases.map((c) => c.revision) })
  const prior = baseline ? get('report', baseline) : null
  check(!prior || prior.suite === suite, '对比必须使用相同的 Agent 和固定样本版本')
  const cfg = configSchema.parse(config)
  check(!cfg.prompt || cfg.provider !== 'offline', '离线规则不执行 Prompt，使用模型模式才能对比 Prompt')
  const versions = release ? get('release', release).configs : null
  const configs =
    engine === 4
      ? roleIds.map((s) => roleConfig(s, versions))
      : (stage === 'e2e' ? ids : [stage]).map((s) => configFor(s, versions?.[s] || cfg))
  const results = []
  const task = async (d) => {
    const run = precomputed[d.id]?.run || uid()
    const r = await within({ run, mode: 'eval', started: now(), dataset: d.id, policy: { retries: 2 } }, () =>
      evaluateCase(d, stage, cfg, versions, engine, precomputed[d.id]?.scratch),
    )
    r.run = run
    const calls = callsFor(run)
    r.usage = totals(calls)
    r.traceComplete =
      !!r.results.length &&
      r.results.every((v) =>
        v.calls.every((c) => calls.some((row) => row.id === c.id && row.status === 'done')),
      ) &&
      !r.error
    const last = prior?.cases.find((p) => p.dataset === d.id)
    if (last && r.score != null && last.score != null) {
      r.delta = r.score - last.score
      for (const [name, m] of Object.entries(r.metrics))
        if (last.metrics[name]?.score != null && m.score != null) m.delta = m.score - last.metrics[name].score
    }
    results.push(r)
    return r
  }
  const remote = langfuse ? await experiment({ stage, cases, suite, configs, task }) : null
  if (!langfuse) for (const d of cases) await task(d)
  const failures = results.filter((r) => r.error).length
  const score = failures ? null : avg(results.map((r) => r.score))
  const delta = score != null && prior?.score != null ? score - prior.score : null
  return put(
    'report',
    {
      stage,
      suite,
      engine,
      release,
      remote,
      datasets: cases.map((d) => d.id),
      cases: results,
      failures,
      score,
      latency: [0.5, 0.95].map(
        (p) => results.map((r) => r.ms).sort((a, b) => a - b)[Math.ceil(p * results.length) - 1],
      ),
      delta,
      baseline,
      configs,
      config: { ...cfg, provider: configs[0].provider, model: configs[0].model },
      promptVersion: hash(configs.map((c) => c.system)).slice(0, 12),
    },
    true,
  )
}

// Hosted evaluations persist a private case store at every model boundary.
export async function advanceEvaluation(task) {
  const { options, keys } = task
  const release = get('release', options.release)
  const id = keys[task.index],
    d = get('dataset', id)
  const state = (task.stores[id] ??= { run: uid(), scratch: {} })
  try {
    const finished = await within({ run: state.run, mode: 'eval', started: now(), dataset: id }, () =>
      tenderCase(d, options.stage || 'e2e', release.configs, [], {}, score, state.scratch, true),
    )
    if (finished) task.index++
    if (task.index === keys.length) {
      const report = await evaluate(options, task.stores)
      return put('task', { id: task.id, status: 'done', advance: false, resultId: report.id })
    }
    const saved = put('task', task)
    return { id: saved.id, status: 'running', advance: true }
  } catch (e) {
    return put('task', { ...task, status: 'failed', advance: false, error: message(e) })
  }
}
export async function startEvaluation(options) {
  check([...ids, 'e2e'].includes(options.stage || 'e2e'), '测评对象无效')
  await seed()
  const keys = options.datasets || samples.map((x) => 'demo-' + x.file)
  check(Array.isArray(keys) && keys.length && new Set(keys).size === keys.length, '请指定不重复的测评样本')
  keys.forEach((k) => get('dataset', k))
  const t = put('task', {
    status: 'running',
    advance: true,
    kind: 'tender-eval',
    options,
    keys,
    index: 0,
    stores: {},
  })
  return { id: t.id, status: t.status, advance: true }
}
