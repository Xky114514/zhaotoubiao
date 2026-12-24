import { check, hash } from './source.js'
import { current, trackBatch, markReuse } from './ledger.js'

export function unitInput(index, n, r) {
  const rows = r.lines.map((l) => index.rows.find((a) => a.line === l))
  const scenes = [
    [/物流配送应急/, '就餐人数浮动、临时加餐和缺货分别推演，说明专人跟踪和到校交接。'],
    [/食品安全应急/, '区分校方通报、停供封存、同批追踪、内部自检和善后复供。'],
    [/自然灾害/, '分别写台风、暴雨、道路中断时的决策及与学校协商。'],
    [/退货|加急/, '写问题产品的退货、隔离、换货加急和二次验收记录。'],
    [/公共卫生/, '写公共卫生事件中人员替补、物品交接、消毒及恢复。'],
  ].find(([re]) => re.test(r.text))?.[1]
  return {
    project: index.name,
    unit: r.unit,
    node: { id: r.unit, title: n.title + ' · ' + r.text },
    sections: rows.map((a) => ({
      id: a.source + '-L' + a.line,
      tag: a.role,
      title: '第' + a.page + '页',
      raw: a.raw,
    })),
    requirements: [{ id: r.id, text: r.text }],
    task:
      '仅编写该评分子项，其他子项另写。以具体场景开篇，不写评分分析、标题或套话。分段写触发条件、岗位、动作、核查尺度、异常升级和可追溯记录，附一张简短 Markdown 操作记录样表，最多四列。全文拟议语气。原文硬性指标注明来自需求书或参考合同，区分适用条件，不扩展到别的场景。避免自设硬时限和无依据数字。推演必须写“演练假设，待企业核实”。' +
      (scenes || ''),
  }
}
export async function writeUnits(x, index, options, invoke, calls) {
  const tasks = x.requirements.filter((r) => r.unit)
  const filter = (options.nodes || [options.node]).filter(Boolean)
  const outputs = new Map()
  async function one(r) {
    const n = x.nodes.find((n) => n.units.includes(r.unit))
    const input = unitInput(index, n, r)
    const prior = options.previous?.find((p) => p.node === n.id)?.units?.find((u) => u.id === r.unit)
    const digest = hash(input)
    if (filter.length && !filter.includes(n.id) && !filter.includes(r.unit) && prior?.digest === digest) {
      outputs.set(r.unit, prior)
      markReuse(prior, '沿用上一版')
      return
    }
    if (options.feedback && prior) input.previous = prior.body
    input.task +=
      ' 仅输出 JSON 的 body 字段，段落和表格全部写入该字段。不要输出 paragraphs、评分信息或内部编号。'
    const job = await invoke(input, r.unit, 4200)
    let body = job.value.body?.trim()
    const extra = Array.isArray(job.value.paragraphs)
      ? job.value.paragraphs
          .map((p) => p?.text)
          .filter(Boolean)
          .join('\n')
      : ''
    if (body && body.length < 240 && extra?.length > 240 && !extra.includes(body)) body += '\n' + extra
    check(body && body.length >= 80, '评分子项缺少有效正文 ' + r.unit)
    outputs.set(r.unit, {
      id: r.unit,
      title: r.text,
      body,
      lines: r.lines,
      refs: r.refs,
      requirement: r.id,
      callId: job.id,
      digest,
    })
    job.accept()
  }
  const width = options.slice ? 1 : current().policy?.parallel || 2
  for (let i = 0; i < tasks.length; i += width) {
    const results = await trackBatch(tasks.slice(i, i + width), one, options, (r) => ({
      title: r.text,
      label: r.unit,
      chapter: x.nodes.find((n) => n.units.includes(r.unit))?.title,
    }))
    for (const result of results) if (result.status === 'rejected') throw result.reason
    if (options.slice && calls.some((c) => !c.cached) && i + width < tasks.length) return null
  }
  return outputs
}
