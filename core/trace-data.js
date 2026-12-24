export const batch = (x) => x.run || 'legacy'
export const model = (c) => c.actualModel || c.model || '未记录模型'
export const number = (n) => (n == null ? '未记录' : n.toLocaleString('zh-CN'))
export const duration = (ms) =>
  ms == null
    ? '未记录'
    : ms < 1000
      ? ms + ' ms'
      : ms < 60000
        ? (ms / 1000).toFixed(1) + ' 秒'
        : Math.floor(ms / 60000) + ' 分 ' + Math.floor((ms % 60000) / 1000) + ' 秒'
const time = (x) => Date.parse(x.started || x.updated)
const isProgram = (c) => c.provider === 'offline' || (!c.provider && c.model === 'rules-v1')
const names = {
  sections: '段原文',
  requirements: '项要求',
  nodes: '个目录项',
  chapters: '章正文',
  issues: '个问题',
  checks: '项检查',
  manual: '项人工确认',
  conflicts: '处冲突',
  pending: '项待补充',
  paragraphs: '段落',
}
export function describe(data) {
  if (data == null) return '未记录'
  if (typeof data === 'string') return data.slice(0, 100)
  if (data.原文章节 != null) return data.原文章节 + ' 段原文 · ' + data.目录项 + ' 个目录项'
  if (data.目录核对) return '目录' + data.目录核对 + ' · ' + data.评分子项 + ' 个评分子项'
  if (Array.isArray(data.评分子项)) return data.评分子项.length + ' 个评分子项 · ' + data.目录项 + ' 个目录项'
  if (Array.isArray(data.章节)) return data.章节.length + ' 章正文'
  const parts = []
  if (typeof data.passed === 'boolean') parts.push(data.passed ? '审核通过' : '未通过')
  if (typeof data.body === 'string') parts.push('正文 ' + number(data.body.length) + ' 字符')
  for (const [key, name] of Object.entries(names)) {
    if (Array.isArray(data[key]) && (data[key].length || key === 'issues'))
      parts.push(number(data[key].length) + ' ' + name)
  }
  if (data.feedback) parts.push('修订意见')
  if (data.previous) parts.push('上一版正文')
  return parts.join(' · ') || Object.keys(data).slice(0, 3).join('、') || '空'
}

// A provider without usage can leave a synthetic zero in the billing ledger.
export function tokenCount(c) {
  if (c.kind === 'program') return 0
  const t = c.tokens
  if (t?.total > 0 || (t?.total === 0 && t.input != null && t.output != null)) return t.total
  return c.usage?.total_tokens ?? null
}
export function buildRuns(t, p) {
  const runs = new Map()
  function group(item) {
    const id = batch(item)
    if (!runs.has(id)) runs.set(id, { id, rows: [], attempts: [], start: Infinity, end: 0 })
    const run = runs.get(id)
    const start = time(item)
    if (Number.isFinite(start)) {
      run.start = Math.min(run.start, start)
      run.end = Math.max(run.end, Date.parse(item.updated) || start + (item.ms || 0))
    }
    return run
  }
  for (const call of t.calls) {
    const kind = isProgram(call)
      ? 'program'
      : call.provider || call.request || call.actualModel
        ? 'model'
        : 'unknown'
    group(call).rows.push({ ...call, call: true, kind })
  }
  for (const a of t.attempts) {
    const run = group(a)
    run.attempts.push(a)
    for (const step of a.programs || [])
      run.rows.push({ ...step, kind: 'program', stage: a.stage, attempt: a.id, summary: true })
  }
  for (const e of t.events || []) {
    if (e.type === '受理文件') {
      group(e).rows.push({
        kind: 'program',
        id: e.id,
        stage: 'parse',
        label: '拆分招标文件',
        status: 'done',
        started: p.parsing?.started || e.updated,
        ms: p.parsing?.ms,
        input: p.markdown,
        parsed: { sections: p.sections },
        inText: t.job?.filename || '招标文件',
        outText: e.sections + ' 个章节',
        approx: !p.parsing,
      })
    }
    if (e.type === '评审退回')
      group(e).rows.push({
        kind: 'program',
        id: e.id,
        stage: e.stage,
        label: '评审退回',
        started: e.updated,
        status: 'blocked',
        approx: true,
        input: { 评审版本: e.version },
        parsed: e.repair || '停止自动修订',
        inText: '评审发现问题',
        outText: e.repair ? '安排自动修订' : '停止自动修订',
        version: e.version,
      })
  }
  for (const d of t.deliveries) {
    group(d).rows.push({
      kind: 'program',
      id: d.id,
      stage: 'deliver',
      label: '生成 Word 初稿',
      started: d.started || d.updated,
      ms: d.ms,
      approx: !d.started,
      status: 'done',
      delivery: d.id,
      input: { 章节: d.chapters, 版本: d.active },
      inText: d.chapters?.length + ' 章正文',
      outText: 'Word 初稿 V' + d.version,
      parsed: { 版本: d.version, 待补充: d.pending, 文件校验值: d.checksum },
      summary: true,
    })
  }
  if (t.job?.run) group(t.job)
  // Manual projects are parsed once on creation, before the first run.
  if (p.parsing && !t.job && runs.size) {
    const first = [...runs.values()].sort((a, b) => a.start - b.start)[0]
    first.rows.push({
      ...p.parsing,
      id: 'source-' + p.id,
      kind: 'program',
      stage: 'parse',
      label: '创建项目时拆分招标文件',
      status: 'done',
      input: p.markdown,
      parsed: { sections: p.sections },
      inText: '招标文件',
      outText: p.sections.length + ' 个章节',
    })
  }
  for (const run of runs.values()) {
    const job = t.job?.run === run.id ? t.job : null
    for (const a of run.attempts) {
      const rows = run.rows.filter((c) => c.attempt === a.id)
      for (const [i, err] of (a.errors || []).entries()) {
        if (rows.some((c) => c.error === err.message)) continue
        run.rows.push({
          id: a.id + '-error-' + i,
          attempt: a.id,
          stage: a.stage,
          kind: 'program',
          label: '步骤处理异常',
          error: err.message,
          status: 'failed',
          started: err.at,
          approx: true,
        })
      }
      if (!rows.length && !a.errors?.length)
        run.rows.push({
          id: a.id,
          stage: a.stage,
          attempt: a.id,
          kind: 'unknown',
          label: '步骤记录',
          status: a.completed ? 'done' : 'pending',
          started: a.started,
          version: a.completed,
        })
    }
    run.rows.sort((a, b) => time(a) - time(b))
    for (const [i, row] of run.rows.entries()) {
      row.no = i + 1
      row.run ??= run.id === 'legacy' ? undefined : run.id
      row.version ??= run.attempts.find((a) => a.id === row.attempt)?.completed
      row.title = row.input?.node?.title || row.label
      row.inText ??= describe(row.input)
      row.outText ??=
        row.error ||
        (row.status === 'running'
          ? '等待输出'
          : row.parsed != null
            ? describe(row.parsed)
            : row.rawResponse
              ? '查看原始响应'
              : '未记录')
    }
    const models = run.rows.filter((c) => c.kind === 'model')
    run.models = models.length
    run.programs = run.rows.filter((c) => c.kind === 'program').length
    run.failed = run.rows.filter((c) => c.status === 'failed').length
    run.missing = models.filter((c) => tokenCount(c) == null).length
    run.total = models.reduce((n, c) => n + (tokenCount(c) ?? 0), 0)
    run.live = job
      ? ['queued', 'running'].includes(job.status)
      : run.rows.some((c) => c.status === 'running') ||
        run.attempts.some((a) => a.id === p.attempt && p.status === 'running')
    if (job?.started) run.start = Date.parse(job.started)
    if (job?.finished) run.end = Date.parse(job.finished)
    run.ms = Number.isFinite(run.start) && run.end >= run.start ? run.end - run.start : null
  }
  return [...runs.values()].sort((a, b) => b.start - a.start)
}
