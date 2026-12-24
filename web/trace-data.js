export { buildRuns, duration, number, tokenCount } from '../core/trace-data.js'

export const kinds = {
  task: '任务概览',
  run: '运行批次',
  input: '用户输入',
  agent: 'Agent',
  chapter: '章节与子项',
  model: '模型调用',
  program: '程序执行',
  parallel: '并行执行',
  decision: '条件判断',
  revision: '重试与修订',
  delivery: '文件交付',
  subagent: '子 Agent',
  mcp: 'MCP 工具',
  retrieval: '知识库检索',
  human: '人工交互',
  unknown: '历史记录',
}
export const states = {
  planned: '待执行',
  ready: '待运行',
  queued: '排队中',
  running: '运行中',
  failed: '失败',
  blocked: '评审退回',
  checkpoint: '已保存断点',
  paused: '等待继续',
  done: '已完成',
  unknown: '未记录',
  pending: '待处理',
  waiting: '等待输入',
}
export const exception = (n) => ['blocked', 'failed', 'waiting', 'pending'].includes(n.status)
const time = (n) => Date.parse(n.started) || 0
export const ordered = (a, b) =>
  time(a) - time(b) || (a.links?.includes(b.id) ? 1 : b.links?.includes(a.id) ? -1 : 0)
const blank = () => ({ models: 0, tokens: 0, missing: 0, costs: {}, unknown: 0 })
function count(usage, n) {
  usage.models++
  if (n.tokens == null) usage.missing++
  else usage.tokens += n.tokens
  if (n.cost == null) usage.unknown++
  else {
    const k = n.currency || '未标币种'
    usage.costs[k] = (usage.costs[k] || 0) + n.cost
  }
}
export function traceTree(data) {
  const rows = data.nodes.map((n) => ({ ...n, children: [], down: [], usage: blank() }))
  const map = new Map(rows.map((n) => [n.id, n]))
  const task = map.get('task')
  const runs = rows.filter((n) => n.kind === 'run')
  for (const n of rows) {
    const parent = map.get(n.parentId)
    if (parent) parent.children.push(n)
    for (const id of n.links || []) map.get(id)?.down.push(n.id)
    if (n.kind === 'model') {
      count(task.usage, n)
      for (let x = n; x; x = map.get(x.parentId)) count(x.usage, n)
    }
  }
  const roots = rows.filter((n) => !map.has(n.parentId))
  for (const n of rows) n.children.sort(ordered)
  // Recovery is distinct from the original outcome. Keep failures inspectable.
  for (const n of rows) {
    const parent = map.get(n.parentId)
    if (exception(n) && !n.resolvedBy) {
      if (parent?.kind === 'agent' && parent.status === 'done') n.resolvedBy = parent.id
      if (n.kind === 'agent' && n.status === 'blocked') {
        const decision = n.down.map((k) => map.get(k)).find((d) => d?.kind === 'decision')
        n.resolvedBy = decision?.resolvedBy
      }
      if (n.kind === 'revision' && parent?.status === 'done') n.resolvedBy = parent.id
    }
    if (n.kind === 'chapter' && !n.result) n.result = n.children.at(-1)?.result
  }
  const active = rows.filter((n) => n.status === 'running' && !['run', 'task'].includes(n.kind)).sort(ordered)
  const issues = rows
    .filter((n) => exception(n) && !n.resolvedBy && !['task', 'run'].includes(n.kind))
    .sort(ordered)
  const failures = issues.filter((n) => n.run === data.latest)
  const focus =
    failures.findLast((n) => n.call || (n.kind === 'agent' && n.status === 'blocked')) || failures.at(-1)
  const current = (exception(task) ? focus : active.at(-1)) || task
  const measured = rows.filter((n) => !['task', 'run', 'agent', 'parallel', 'chapter'].includes(n.kind))
  const highest = (field) => measured.filter((n) => n[field] > 0).sort((a, b) => b[field] - a[field])[0]
  return { map, task, runs, roots, rows, active, current, slow: highest('ms'), costly: highest('tokens') }
}
export function ancestors(n, map) {
  const ids = []
  for (let p = map.get(n?.parentId); p; p = map.get(p.parentId)) ids.unshift(p.id)
  return ids
}
export function visibleTree(tree, { query = '', kind = '', errors = false, scope = '', open }) {
  const q = query.trim().toLowerCase()
  const filtered = !!(q || kind || errors)
  const flat = []
  function walk(n, depth, lines, last) {
    if (scope && n.run !== scope) return
    const match =
      (!kind ||
        n.kind === kind ||
        (kind === 'revision' && (n.retry || n.revised || n.kind === 'decision'))) &&
      (!errors || exception(n)) &&
      (!q ||
        [n.title, n.id, n.model, n.requestId, n.label, n.result, n.error, n.reason, n.chapter, kinds[n.kind]]
          .join(' ')
          .toLowerCase()
          .includes(q))
    const start = flat.length
    const row = { n, depth, lines, last, expanded: filtered || open.has(n.id), match }
    flat.push(row)
    if (row.expanded)
      n.children.forEach((c, i) => walk(c, depth + 1, [...lines, !last], i === n.children.length - 1))
    if (!match && flat.length === start + 1) flat.pop()
  }
  tree.roots.forEach((n) => walk(n, 0, [], true))
  return flat
}
export function timeRange(flat, now) {
  const timed = flat.map((x) => x.n).filter((n) => n.started && !n.approx && n.kind !== 'task')
  const start = Math.min(...timed.map(time))
  const end = Math.max(...timed.map((n) => (n.status === 'running' ? now : time(n) + (n.ms || 0))))
  return { start, end, span: Math.max(1, end - start) }
}
