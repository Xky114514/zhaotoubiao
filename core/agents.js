import { roleCall } from './roles.js'
import { isDeepStrictEqual } from 'node:util'
import { analyzeIndexed, indexedNodes } from './indexing.js'
import { chain, generation } from './langfuse.js'
import { recordCall, within, now, totals, callsFor } from './ledger.js'
import { get, put } from './store.js'
import { uid } from './source.js'
import { z } from 'zod'
import { hash, check, requiredTitles, contains, normalize } from './source.js'
import { ids, generate, configFor } from './model.js'

const str = z.string().trim().min(1),
  strings = z.array(str)
const source = z
  .object({ id: str, raw: z.string().min(1), title: str, body: z.string(), tag: str })
  .passthrough()
const req = z.object({
  source: str,
  kind: str,
  text: str,
  quote: str,
  package: z.string().nullish(),
  evidence: z.string().nullish(),
  condition: z.string().nullish(),
  points: z.number().nullish(),
  mandatory: z.boolean().optional(),
})
const node = z.object({ title: str, requirements: strings, refs: strings, parent: z.string().nullish() })
const issue = z.object({
  severity: z.enum(['critical', 'warning', 'manual']).optional(),
  target: z.enum(['analyze', 'outline']),
  node: z
    .string()
    .nullish()
    .transform((v) => v || ''),
  source: str,
  message: str,
  suggestion: z
    .string()
    .nullish()
    .transform((v) => v?.trim() || '请对照引用的原文逐项复核并修订'),
})
const base = z.object({ sections: z.array(source).min(1) })
const plan = base.extend({ requirements: z.array(req.extend({ id: str }).passthrough()).min(1) })
const review = plan.extend({ nodes: z.array(node.extend({ id: str }).passthrough()).min(1) })
const contracts = {
  analyze: base,
  outline: plan,
  review,
}
export const outlineHash = ({ sections, requirements, nodes }) => hash({ sections, requirements, nodes })
export function inputFor(stage, p) {
  check(ids.includes(stage), '未知 Agent')
  const x = contracts[stage].parse(p)
  for (const xs of [x.sections, x.requirements, x.nodes])
    if (xs) check(xs.length === new Set(xs.map((v) => v.id)).size, '输入包含重复编号')
  for (const r of x.requirements || [])
    check(
      x.sections.some((s) => s.id === r.source && s.raw.includes(r.quote)),
      '无法定位要求的原文 ' + r.id,
    )
  return x
}
const error = (target, message, suggestion, source, node = '') => ({
  target,
  message,
  suggestion,
  source,
  node,
})
function inspectPlan({ sections, requirements, nodes }) {
  const issues = [],
    format = sections.find((s) => /投标文件格式|投标文件组成/.test(s.title)) || sections[0]
  const titles = requiredTitles(sections)
  const seen = new Set()
  for (const [i, title] of titles.entries()) {
    if (normalize(nodes[i]?.title || '') !== normalize(title))
      issues.push(
        error(
          'outline',
          '指定目录缺项或错序：' + title,
          '按招标文件清单将“' + title + '”排在第 ' + (i + 1) + ' 位',
          format.id,
        ),
      )
  }
  for (const n of nodes) {
    const key = (n.parent || '') + normalize(n.title)
    if (n.parent && !nodes.slice(0, nodes.indexOf(n)).some((v) => v.id === n.parent))
      issues.push(error('outline', '父节点无效：' + n.title, '按父子顺序建立目录', format.id, n.id))
    const ref = n.refs.find((id) => sections.some((s) => s.id === id)) || format.id
    if (seen.has(key))
      issues.push(error('outline', '重复章节：' + n.title, '区分不同章节或合并重复节点', ref, n.id))
    seen.add(key)
    if (
      !n.requirements.length ||
      !n.refs.length ||
      n.refs.some((id) => !sections.some((s) => s.id === id)) ||
      n.requirements.some((id) => !requirements.some((r) => r.id === id && n.refs.includes(r.source)))
    )
      issues.push(
        error('outline', '依据缺失或引用无效：' + n.title, '核对节点的要求和对应原文编号', ref, n.id),
      )
  }
  for (const r of requirements)
    if (!nodes.some((n) => n.requirements.includes(r.id)))
      issues.push(error('outline', '目录未覆盖 ' + r.text, '为要求 ' + r.id + ' 建立目录关联', r.source))
  return issues
}
const unique = (xs) => [...new Set(xs)]
const kindRules = [
  /应急|补送|故障|联系人/,
  /业绩|资格|许可|联合体|资质|证明/,
  /支付|付款|验收|结算|违约|商务/,
  /报价|预算|投标函|编号|名称/,
  /技术|配送|运维|温度|运输|巡检|服务/,
]
function rulePlan({ requirements, sections, required: list = requiredTitles(sections) }) {
  const titles = list.length
    ? list
    : unique(requirements.map((r) => sections.find((s) => s.id === r.source).tag)).map(
        (k) =>
          ({
            项目概况: '投标函及报价表',
            评分办法: '评分要点响应',
            材料与格式: '投标材料清单',
            待分类: '其他响应',
          })[k] || k + '响应',
      )
  const nodes = titles.map((title) => ({ title, requirements: [], refs: [] }))
  for (const r of requirements) {
    let n = nodes.find((n) => contains(r.text, n.title))
    for (const re of kindRules) if (!n && re.test(r.text)) n = nodes.find((n) => re.test(n.title))
    n ??= nodes.find((n) => contains(n.title, r.kind)) || nodes[0]
    n.requirements.push(r.id)
    n.refs.push(r.source)
  }
  for (const n of nodes) {
    if (!n.requirements.length) {
      n.requirements.push(requirements[0].id)
      n.refs.push(requirements[0].source)
    }
    n.refs = unique(n.refs)
  }
  return { nodes }
}
function ruleAnalyze({ sections }) {
  return {
    requirements: sections.flatMap((s) =>
      (s.body || s.title)
        .split(/\n|(?<=[。；])/)
        .map((v) => v.trim())
        .filter((t) => t && !/^[|\s:-]+$/.test(t))
        .map((text) => ({ source: s.id, kind: s.tag, text, quote: text })),
    ),
  }
}
export const offline = {
  analyze: ruleAnalyze,
  outline: rulePlan,
  review: () => ({ issues: [] }),
}
function batches(sections, max = 9000) {
  const groups = []
  let batch = [],
    size = 0
  for (const s of sections) {
    if (batch.length && size + s.raw.length > max) {
      groups.push(batch)
      size = 0
      batch = []
    }
    batch.push(s)
    size += s.raw.length
  }
  if (batch.length) groups.push(batch)
  return groups
}
function material(x) {
  return { ...x, sections: x.sections.map(({ id, tag, title, raw }) => ({ id, tag, title, raw })) }
}
export async function replayCall(id, config) {
  const original = get('call', id),
    run = uid(),
    started = now(),
    stage = original.stage
  if (original.role) {
    const { provider, model, template, prompt, temperature } = original
    const v = await within({ mode: 'debug', run, started }, () =>
      roleCall(
        original.role,
        original.input,
        { [original.role]: { provider, model, template, prompt, temperature, ...config } },
        '独立回放',
      ),
    )
    return put(
      'version',
      {
        ...v,
        mode: 'replay',
        sourceCall: id,
        run,
        started,
        usage: totals(callsFor(run)),
        version: 1,
        calls: [v.call],
      },
      true,
    )
  }
  const ruleCall =
    original.provider === 'offline' && original.input?.sections?.[0]?.ruleVersion === 'structured-v2'
  const c = ruleCall ? indexedConfig(stage) : configFor(stage, config)
  const limit = original.request?.max_tokens || { analyze: 10000, outline: 9000 }[stage] || 8000
  const input = original.input
  const response = await within({ mode: 'debug', run, started }, () =>
    recordCall(stage, original.label, c, input, async (observe) =>
      ruleCall
        ? { output: (await perform(stage, input, {}, { fixture: true })).output }
        : c.provider === 'offline'
          ? { output: offline[stage](input) }
          : generate(c, input, limit, observe),
    ),
  )
  return put(
    'version',
    {
      mode: 'replay',
      sourceCall: id,
      stage,
      input,
      config: c,
      run,
      started,
      output: response.output,
      usage: totals(callsFor(run)),
      version: 1,
      calls: [{ id: response.callId, label: original.label }],
    },
    true,
  )
}
export function execute(stage, input, config = {}, options = {}) {
  if (options.fixture) return perform(stage, input, config, options)
  return chain(
    stage,
    options.session,
    configFor(stage, config),
    (data) => perform(stage, data, config, options),
    input,
  )
}
const indexedConfig = (stage) =>
  configFor(stage, { provider: 'offline', template: '根据原文清单及证据行执行结构化核验 v2' })
async function perform(stage, input, config, options) {
  const x = inputFor(stage, input)
  const indexed =
    (!config.provider || config.provider === 'offline') && x.sections[0].ruleVersion === 'structured-v2'
  const c = indexed ? indexedConfig(stage) : configFor(stage, config)
  const calls = []
  async function invoke(data, label, limit) {
    const start = Date.now()
    const payload = { ...data, ...(options.feedback ? { feedback: options.feedback } : {}) }
    const key = hash({ stage, c, payload })
    const prior = options.cache?.[key]
    const input = c.provider === 'offline' ? payload : material(payload)
    const invokeModel = async (observe) =>
      c.provider === 'offline'
        ? { output: offline[stage](input), ms: Date.now() - start, usage: {} }
        : await generation(stage + '.' + label, c, input, () => generate(c, input, limit, observe))
    const response =
      prior ||
      (options.fixture ? await invokeModel(() => {}) : await recordCall(stage, label, c, input, invokeModel))
    const call = {
      id: response.callId,
      cost: response.cost,
      currency: response.currency,
      tokens: response.tokens,
      key,
      label,
      ms: response.ms,
      usage: response.usage,
      requestId: response.requestId,
      repaired: response.repaired,
      cached: !!prior,
    }
    calls.push(call)
    return {
      id: response.callId,
      value: response.output,
      accept() {
        options.onProgress?.(call, response)
      },
    }
  }
  let output
  if (indexed && !options.fixture) {
    const label = {
      analyze: '切片与字段索引',
      outline: '原文响应矩阵',
      review: '目录核对',
    }[stage]
    const rule = await recordCall(stage, label, c, x, async () => ({
      output: (await perform(stage, x, {}, { fixture: true })).output,
    }))
    return { stage, input: x, output: rule.output, config: c, calls: [{ id: rule.callId, label }] }
  }
  if (indexed) {
    const analysis = analyzeIndexed(x.sections)
    const { index } = analysis
    if (stage === 'analyze') output = analysis
    else if (stage === 'outline') output = { nodes: indexedNodes(x.requirements) }
    else if (stage === 'review') {
      const issues = inspectPlan(x)
      for (const item of index.items) {
        if (
          /方案|流程|制度|预案|计划/.test(item.title) &&
          !analysis.requirements.some((r) => r.item === item.number && r.unit)
        )
          issues.push(
            error(
              'analyze',
              '未识别技术评分子项：' + item.title,
              '核对评分表跨页续行及目录名称',
              analysis.requirements.find((r) => r.item === item.number).source,
            ),
          )
      }
      if (
        !isDeepStrictEqual(
          JSON.parse(JSON.stringify(x.requirements)),
          JSON.parse(JSON.stringify(analysis.requirements)),
        )
      )
        issues.push(error('analyze', '原文与响应矩阵不一致', '重新提取原文要求', x.sections[0].id))
      if (
        !isDeepStrictEqual(indexedNodes(analysis.requirements), x.nodes) ||
        index.items.some((v, i) => v.number !== i + 1)
      )
        issues.push(
          error('outline', '指定目录、编号或评分子项关联不符', '核对格式清单和各项证据', x.sections[0].id),
        )
      output = { issues, passed: !issues.length, outlineHash: outlineHash(x) }
    }
  } else if (stage === 'analyze') {
    const requirements = []
    for (const group of batches(x.sections)) {
      if (options.slice && calls.some((c) => !c.cached)) return { partial: true, output: {}, calls }
      const job = await invoke({ sections: group }, group[0].id, 10000)
      const rows = z.array(req).parse(job.value.requirements)
      for (const r of rows) {
        const s = group.find((s) => s.id === r.source)
        check(s, '分析引用无效：' + r.source)
        check(s.raw.includes(r.quote), '模型返回的证据不是原文连续片段：' + s.id)
        requirements.push({ ...r, id: 'R' + (requirements.length + 1) })
      }
      job.accept()
    }
    check(requirements.length, '没有提取到可用的招标要求')
    output = { requirements }
  } else if (stage === 'outline') {
    const job = await invoke({ ...x, required: requiredTitles(x.sections) }, '目录', 9000)
    const nodes = z
      .array(node)
      .min(1)
      .parse(job.value.nodes)
      .map((n, i) => {
        check(
          n.refs.every((id) => x.sections.some((s) => s.id === id)) &&
            n.requirements.every((id) => x.requirements.some((r) => r.id === id)),
          '目录引用了未知的原文或要求编号',
        )
        return {
          ...n,
          refs: unique([
            ...n.refs,
            ...x.requirements.filter((r) => n.requirements.includes(r.id)).map((r) => r.source),
          ]),
          id: 'N' + (i + 1),
        }
      })
    output = { nodes }
    job.accept()
  } else {
    const job = await invoke({ ...x, required: requiredTitles(x.sections) }, '目录评审', 8000)
    const issues = z.array(issue).parse(job.value.issues)
    for (const i of issues) {
      check(
        x.sections.some((s) => s.id === i.source),
        '问题引用了未知的原文章节',
      )
      check(!i.node || x.nodes.some((n) => n.id === i.node), '问题指向不存在的目录节点')
    }
    const all = [...inspectPlan(x), ...issues]
    output = {
      passed: all.length === 0,
      issues: all.map((i) => ({
        ...i,
        severity: i.severity || 'warning',
        id: hash([i.target, i.source, i.node, i.message]).slice(0, 14),
      })),
      outlineHash: outlineHash(x),
    }
    job.accept()
  }
  return { stage, input: x, output, config: c, calls }
}
