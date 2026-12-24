import { isDeepStrictEqual } from 'node:util'
import { analyzeIndexed, indexedNodes } from './indexing.js'
import { writeUnits } from './technical.js'
import { chain, generation } from './langfuse.js'
import { recordCall, current, within, now, totals, callsFor, trackBatch, markReuse } from './ledger.js'
import { get, put, message } from './store.js'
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
  paragraph: z.string().optional(),
  target: z.enum(['analyze', 'outline', 'review', 'write']),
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
const criterion = z.object({ criterion: str, finding: str, source: str })
const chapter = z.object({ node: str, title: str, body: str, refs: strings }).passthrough()
const base = z.object({ sections: z.array(source).min(1) })
const plan = base.extend({ requirements: z.array(req.extend({ id: str }).passthrough()).min(1) })
const review = plan.extend({ nodes: z.array(node.extend({ id: str }).passthrough()).min(1) })
const approval = z.object({ passed: z.literal(true), outlineHash: str })
const contracts = {
  analyze: base,
  outline: plan,
  review,
  write: review.extend({ approval }),
  assess: review.extend({ chapters: z.array(chapter).min(1) }),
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
  if (stage === 'write') {
    check(x.approval.outlineHash === outlineHash(x), '评审版本与当前目录或原文不符，请重新评审')
    check(inspectPlan(x).length === 0, '目录仍存在结构问题，请重新评审')
  }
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
function rulePlan({ requirements, sections }) {
  const list = requiredTitles(sections)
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
function ruleWrite({ node, requirements, unit, task }) {
  if (unit) {
    const title = requirements[0].text
    return {
      body: [
        '【待核实：离线提纲，仅供编制，不可作为完成稿】',
        title +
          '由项目负责人指定执行岗与复核岗，执行前核实触发条件和采购方指令。执行后登记时间、批次、核查结果及签认人，异常转交负责人复核，整改后复验。',
        task.split('。').at(-2),
      ].join('\n'),
    }
  }
  const items = requirements.filter((r) => !/^\d+[.、]/.test(r.text)).map((r) => '• ' + r.text)
  const text = [node.title, ...items].join('\n')
  const steps = []
  if (/预算|报价|投标函/.test(text))
    steps.push('投标人名称：【待补充：企业全称】\n投标报价：【待补充：经确认的报价及报价明细】')
  if (/证书|资质|许可|资格|业绩|证明/.test(text)) steps.push('【待补充：有效资质证件、项目合同及证明材料】')
  if (/联系人清单|人员名单/.test(text)) steps.push('【待补充：人员名单、联系方式及证明材料】')
  if (/附件|原表|签字盖章/.test(text))
    steps.push(
      '拟向采购方索取附件原表，核对版本、表单字段及签章位置，按原格式填写后交授权人员复核。',
      '【待补充：附件原表及签章材料】',
    )
  if (/配送|温度/.test(text))
    steps.push('拟由调度员核对订单与批次，装车前记录温度。交付时双方核对数量、外观和温度，留存交接记录。')
  if (/应急|补送|故障/.test(text))
    steps.push('拟由值班人员登记异常时间和影响范围，启动备用方案，处理完成后向采购人报告并留档。')
  if (/运维|巡检/.test(text)) steps.push('拟按设备清单建立巡检台账，跟踪工单受理、处理和回访结果。')
  if (!steps.length) steps.push('拟按约定安排专人核对执行记录，按期提交相关材料。')
  return { body: ['招标要求核对\n' + (items.join('\n') || node.title), '拟响应内容', ...steps].join('\n\n') }
}
function inspectDraft({ requirements, nodes, chapters, sections }) {
  const issues = inspectPlan({ requirements, nodes, sections })
  for (const n of nodes) {
    const c = chapters.find((c) => c.node === n.id)
    const source = n.refs.find((id) => sections.some((s) => s.id === id)) || sections[0].id
    if (
      !c ||
      c.title !== n.title ||
      !c.body.trim() ||
      !n.refs.every((id) => c.refs.includes(id)) ||
      c.refs.some((id) => !sections.some((s) => s.id === id))
    )
      issues.push(
        error('write', '正文缺失或依据不符：' + n.title, '按通过评审的目录重新生成该章', source, n.id),
      )
    if (c) {
      for (const r of requirements.filter((r) => n.requirements.includes(r.id))) {
        const timing = /(\d+(?:\.\d+)?)\s*(小时|分钟|日|天)内(?:完成)?(到场|响应|补送|送达|支付|修复)/g
        for (const [, num, unit, action] of r.quote.matchAll(timing)) {
          for (const part of c.paragraphs?.length ? c.paragraphs : [{ text: c.body }]) {
            for (const [, actual, u, a] of part.text.matchAll(timing)) {
              const minutes = (v, k) => Number(v) * { 分钟: 1, 小时: 60, 日: 1440, 天: 1440 }[k]
              if (a === action && minutes(num, unit) !== minutes(actual, u))
                issues.push({
                  ...error(
                    'write',
                    action + '时限与原文不一致：' + actual + u,
                    '核对并改为' + num + unit + '内' + action,
                    r.source,
                    n.id,
                  ),
                  paragraph: part.id,
                  severity: 'critical',
                })
            }
          }
        }
      }
    }
    if (
      c &&
      /(?:我[司方]|本公司|我公司)(?:已|现已)?(?:具备|拥有|获得|取得|持有)|(?:投标报价|报价金额)(?:为|：|:)\s*[¥￥]?\s*\d/.test(
        c.body,
      )
    )
      issues.push(
        error('write', '发现未经证实的企业事实或报价', '删除无依据的陈述，改为待补充项', source, n.id),
      )
  }
  return issues
}
function ruleAssess({ requirements, nodes, chapters }) {
  const issues = [],
    checks = []
  for (const r of requirements.filter((r) => r.kind === '评分办法' || /\d+\s*分/.test(r.text))) {
    const n = nodes.find((n) => n.requirements.includes(r.id))
    const ok = n && chapters.some((c) => c.node === n.id && contains(c.body, r.text))
    checks.push({
      criterion: r.text,
      source: r.source,
      finding: ok ? '找到评分条款原句，响应充分性待人工核对' : '未找到对应条款原句，请核对',
    })
    if (!ok && n)
      issues.push(error('write', '未定位到评分条款：' + r.text, '核对相应评分点并补充响应', r.source, n.id))
  }
  return { issues, checks }
}
export const offline = {
  analyze: ruleAnalyze,
  outline: rulePlan,
  review: () => ({ issues: [] }),
  write: ruleWrite,
  assess: ruleAssess,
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
// A call replay uses the rendered material, including prior chapter and feedback.
export async function replayCall(id, config) {
  const original = get('call', id),
    run = uid(),
    started = now(),
    stage = original.stage
  const ruleCall = original.input?.sections?.[0]?.ruleVersion === 'structured-v2' && stage !== 'write'
  const c = ruleCall ? indexedConfig(stage) : configFor(stage, config)
  const limit = original.request?.max_tokens || { analyze: 10000, outline: 9000, write: 4200 }[stage] || 8000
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
// Store small input/output summaries. The completed version holds the full chapters.
function program(options, label, input, execute, summarize) {
  if (!options.onProgram) return execute()
  const step = { id: uid(), started: now(), label, input }
  const clock = performance.now()
  try {
    const value = execute()
    step.ms = Math.round(performance.now() - clock)
    step.parsed = summarize(value)
    step.status = 'done'
    return value
  } catch (error) {
    step.ms = Math.round(performance.now() - clock)
    step.status = 'failed'
    step.error = message(error)
    throw error
  } finally {
    options.onProgram(step)
  }
}
async function perform(stage, input, config, options) {
  const x = inputFor(stage, input)
  if (stage === 'assess')
    for (const ch of x.chapters)
      if (
        !Array.isArray(ch.paragraphs) ||
        normalize(ch.paragraphs.map((p) => p.text).join('')) !== normalize(ch.body)
      )
        delete ch.paragraphs
  const indexed = x.sections[0].ruleVersion === 'structured-v2'
  const c = indexed && stage !== 'write' ? indexedConfig(stage) : configFor(stage, config)
  const calls = []
  async function invoke(data, label, limit) {
    const start = Date.now()
    const payload = { ...data, ...(options.feedback ? { feedback: options.feedback } : {}) }
    const key = hash({ stage, c, payload })
    const prior = options.cache?.[key]
    if (prior) markReuse(prior, '断点缓存')
    const invokeModel = async (observe) =>
      c.provider === 'offline'
        ? { output: offline[stage](payload), ms: Date.now() - start, usage: {} }
        : await generation(stage + '.' + label, c, material(payload), () =>
            generate(c, material(payload), limit, observe),
          )
    const response =
      prior ||
      (options.fixture
        ? await invokeModel(() => {})
        : await recordCall(stage, label, c, material(payload), invokeModel))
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
  if (indexed && stage !== 'write' && !options.fixture) {
    const label = {
      analyze: '切片与字段索引',
      outline: '原文响应矩阵',
      review: '目录核对',
      assess: '分项及全卷复核',
    }[stage]
    const rule = await recordCall(stage, label, c, x, async () => ({
      output: (await perform(stage, x, {}, { fixture: true })).output,
    }))
    return { stage, input: x, output: rule.output, config: c, calls: [{ id: rule.callId, label }] }
  }
  if (indexed) {
    const analysis =
      stage === 'write'
        ? program(
            options,
            '核对原文与已评审目录',
            { 原文章节: x.sections.length, 目录项: x.nodes.length },
            () => {
              const result = analyzeIndexed(x.sections)
              check(
                isDeepStrictEqual(indexedNodes(result.requirements), x.nodes),
                '原文与已评审目录不一致，请重新分析',
              )
              return result
            },
            (result) => ({ 目录核对: '一致', 评分子项: result.requirements.filter((r) => r.unit).length }),
          )
        : analyzeIndexed(x.sections)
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
    } else if (stage === 'write') {
      const units = await writeUnits(x, index, options, invoke, calls)
      if (!units) return { partial: true, output: {}, calls }
      const { assembleChapters } = await import('./forms.js')
      const chapters = program(
        options,
        '合并评分子项与表单',
        { 评分子项: [...units.keys()], 目录项: x.nodes.length },
        () => assembleChapters(x, analysis, units),
        (rows) => ({ 章节: rows.map((ch) => ch.title) }),
      )
      output = { chapters }
    } else {
      const { assessIndexed } = await import('./forms.js')
      output = assessIndexed(x, analysis, inspectPlan(x))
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
  } else if (stage === 'write') {
    const chapters = []
    if (options.node)
      check(
        x.nodes.some((n) => n.id === options.node) && options.previous?.length,
        '局部重写需要已有版本及有效的章节编号',
      )
    const writeNode = async (n) => {
      const prev = options.previous?.find((p) => p.node === n.id)
      if (
        (options.nodes || [options.node]).filter(Boolean).length &&
        !(options.nodes || [options.node]).includes(n.id)
      ) {
        check(prev && prev.title === n.title, '旧版章节与目录不符')
        markReuse(prev, '沿用上一版')
        return prev
      }
      const ctx = {
        node: n,
        ...(/汇总|总览/.test(n.title)
          ? { related: chapters.map(({ title, body }) => ({ title, body })) }
          : {}),
        sections: x.sections.filter((s) => n.refs.includes(s.id)),
        requirements: x.requirements.filter((r) => n.requirements.includes(r.id)),
        ...(options.feedback && prev ? { previous: prev.body } : {}),
      }
      if (options.slice && calls.some((c) => !c.cached)) return { partial: true, output: {}, calls }
      const job = await invoke(ctx, n.id, 4200)
      const body = str.parse(job.value.body)
      const supplied = job.value.paragraphs
      const valid =
        Array.isArray(supplied) &&
        supplied.every(
          (p) =>
            typeof p?.text === 'string' &&
            Array.isArray(p.requirements) &&
            p.requirements.every((r) => n.requirements.includes(r)),
        ) &&
        normalize(supplied.map((p) => p.text).join('')) === normalize(body)
      const paragraphs = (
        valid
          ? supplied
          : body
              .split(/\n+/)
              .filter(Boolean)
              .map((text) => {
                const matched = ctx.requirements.filter(
                  (r) => contains(text, r.quote) || contains(text, r.text),
                )
                return { text, requirements: matched.map((r) => r.id) }
              })
      ).map(({ text, requirements }, i) => ({
        id: n.id + '.P' + (i + 1),
        text,
        requirements,
        link: valid ? '模型标注' : requirements.length ? '原文匹配' : '章节关联',
      }))
      job.accept()
      return {
        node: n.id,
        title: n.title,
        body,
        refs: n.refs,
        paragraphs,
        callId: calls.find((v) => v.label === n.id)?.id,
      }
    }
    const width = options.slice ? 1 : current().policy?.parallel || 1
    const order = [
      ...x.nodes.filter((n) => !/汇总|总览/.test(n.title)),
      ...x.nodes.filter((n) => /汇总|总览/.test(n.title)),
    ]
    for (let i = 0; i < order.length;) {
      const group = order.slice(i, i + width)
      if (!/汇总|总览/.test(group[0].title)) {
        const at = group.findIndex((n) => /汇总|总览/.test(n.title))
        if (at > 0) group.splice(at)
      }
      const jobs = await trackBatch(group, writeNode, options, (n) => ({ title: n.title, label: n.id }))
      for (const j of jobs) {
        if (j.status === 'rejected') throw j.reason
        if (j.value.partial) return j.value
        chapters.push(j.value)
      }
      i += group.length
    }
    output = { chapters: x.nodes.map((n) => chapters.find((c) => c.node === n.id)) }
  } else {
    const isReview = stage === 'review'
    const job = await invoke(
      { ...x, required: requiredTitles(x.sections) },
      isReview ? '目录评审' : '标书评估',
      8000,
    )
    const issues = z.array(issue).parse(job.value.issues)
    for (const i of issues) {
      check(
        x.sections.some((s) => s.id === i.source),
        '问题引用了未知的原文章节',
      )
      check(!i.node || x.nodes.some((n) => n.id === i.node), '问题指向不存在的目录节点')
      check(!isReview || ['analyze', 'outline'].includes(i.target), '目录问题的责任 Agent 不合法')
    }
    const manual = isReview
      ? []
      : issues.filter(
          (i) =>
            i.target === 'write' &&
            (i.severity === 'manual' || /^(属于)?(待人工补充|请人工补充|需人工补充)/.test(i.suggestion)),
        )
    const all = [
      ...(isReview ? inspectPlan(x) : inspectDraft(x)),
      ...issues.filter((i) => !manual.includes(i)),
    ]
    const checks = isReview ? [] : z.array(criterion).parse(job.value.checks)
    check(
      checks.every((i) => x.sections.some((s) => s.id === i.source)),
      '评分点引用了未知的原文',
    )
    output = {
      passed: all.length === 0,
      issues: all.map((i) => ({
        ...i,
        severity: i.severity || 'warning',
        id: hash([i.target, i.source, i.node, i.message]).slice(0, 14),
      })),
      ...(isReview
        ? { outlineHash: outlineHash(x) }
        : {
            manual,
            checks,
            pending: x.chapters.filter((c) => c.body.includes('待补充')).map((c) => c.node),
          }),
    }
    job.accept()
  }
  return { stage, input: x, output, config: c, calls }
}
export function compose(chapters) {
  return chapters.map((c, i) => '## ' + (i + 1) + '. ' + c.title + '\n\n' + c.body).join('\n\n')
}
