export const studio = 'https://zhaotoubiao-lemon.vercel.app'

export function studioUrl() {
  if (typeof globalThis.location === 'object' && globalThis.location?.hostname) {
    try {
      const override =
        new URLSearchParams(globalThis.location.search).get('studio') ||
        globalThis.localStorage?.getItem('bid-studio-url')
      if (override && /^https?:\/\//i.test(override)) return override.replace(/\/+$/, '')
    } catch {}
    if (/^(127\.0\.0\.1|localhost)$/i.test(globalThis.location.hostname)) return 'http://127.0.0.1:4380'
  }
  return studio
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const active = (s) => ['queued', 'running'].includes(s?.status)
const tasks = new Map()

export async function request(data) {
  const token = globalThis.sessionStorage?.getItem('client-key')
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(studioUrl() + '/v1/bids', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
      body: JSON.stringify(data),
    })
    if (r.ok && data.action === 'download') return r.blob()
    const value = await r.json().catch(() => null)
    if (r.status === 409 && attempt < 3 && data.action !== 'retry') {
      await pause(800 + Math.random() * 1000)
      continue
    }
    if (!r.ok || !value) throw Error(value?.error || '分析服务暂时不可用，请从分析历史继续。')
    return value
  }
}

export async function historyRows() {
  const steps = {
    queued: '排队中',
    running: '分析中',
    select: '待选择分包',
    paused: '已暂停',
    confirm: '报告已生成',
    pending: '报告已生成',
    failed: '待重试',
    blocked: '待处理',
    done: '已完成',
  }
  const modeLabels = { tech: '技术标', commercial: '商务标', both: '综合分析' }
  return (await request({ action: 'history' })).map((row) => ({
    id: 'agent-' + row.id,
    agent: true,
    engine: row.engine || 4,
    analysisMode: row.analysisMode || 'tech',
    modeLabel: modeLabels[row.analysisMode || 'tech'] || '技术标',
    file: row.origin?.file || row.filename,
    project: row.origin?.project,
    updated: row.updated || row.time || Date.now(),
    synced: true,
    source: row.origin?.source || 'Markdown 上传',
    step: steps[row.status] || '查看任务',
    running: active(row),
  }))
}

export async function submitMarkdown({ filename, markdown, origin = {}, analysisMode = 'tech' }, progress = () => {}) {
  const mode = ['tech', 'commercial', 'both'].includes(analysisMode) ? analysisMode : 'tech'
  const cleanMd = String(markdown || '').trim()
  if (!cleanMd || cleanMd.length > 1000000) {
    throw Error('文件内容为空或超过 100 万字符，请检查后重试')
  }
  const safeFile = (/\.md$/i.test(filename) ? filename : String(filename || '招标文件').replace(/\.[^.]+$/, '') + '.md').slice(0, 175)
  progress(60, '正在创建多 Agent 分析任务…')
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([origin, mode, cleanMd])))
  const token = 'bid-submit-' + Array.from(new Uint8Array(digest)).join('-')
  const key = globalThis.sessionStorage?.getItem(token) || crypto.randomUUID()
  globalThis.sessionStorage?.setItem(token, key)
  const state = await request({
    action: 'submit',
    scope: 'document',
    filename: safeFile,
    markdown: cleanMd,
    key,
    origin,
    analysisMode: mode,
  })
  globalThis.sessionStorage?.removeItem(token)
  track(state.id, state)
  return { id: 'agent-' + state.id }
}

export async function submitFile(form, progress = () => {}) {
  const file = form.get('file')
  const analysisMode = form.get('analysisMode') || 'tech'
  const allowConvert = form.get('allowConvert') === '1'
  if (!file) throw Error('请先选择招标文件')

  let markdown = ''
  let filename = file.name
  if (/\.md$/i.test(file.name)) {
    if (file.size > 4000000) throw Error('请选择不超过 100 万字符（4 MB 内）的 .md 文件')
    progress(15, '正在读取 Markdown 文件…')
    try {
      markdown = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
    } catch {
      throw Error('无法按 UTF-8 解码该文件，请确认文件编码为 UTF-8 后重试')
    }
  } else if (allowConvert && /\.(pdf|docx)$/i.test(file.name)) {
    progress(15, '正在解析招标附件正文…')
    const { extract } = await import('./files.js')
    const pages = await extract(file, progress)
    markdown = `# ${file.name.replace(/\.(pdf|docx)$/i, '')}\n\n` + pages.map((p) => p.text).join('\n\n')
    filename = file.name.replace(/\.(pdf|docx)$/i, '.md')
  } else {
    throw Error('仅支持上传 UTF-8 编码的 Markdown（.md）文件，不支持 PDF 或 DOCX')
  }

  const origin = { file: file.name, source: form.get('source') || 'Markdown 上传' }
  for (const k of ['project', 'collectionId', 'collectionSource', 'attachmentId']) {
    if (form.get(k)) origin[k] = form.get(k).slice(0, k === 'project' ? 500 : 160)
  }
  return submitMarkdown({ filename, markdown, origin, analysisMode }, progress)
}

// A single tab advances each bid. Other tabs read the saved checkpoint.
async function advance(id) {
  const step = () => request({ action: 'status', id, advance: true })
  if (!globalThis.navigator?.locks) return step()
  return globalThis.navigator.locks.request('agent-' + id, { ifAvailable: true }, (lock) =>
    lock ? step() : request({ action: 'status', id }),
  )
}

export function track(id, initial) {
  const previous = tasks.get(id)
  if (previous && !previous.finished) return previous
  const task = previous || { state: initial, version: 0 }
  if (initial) task.state = initial
  task.error = undefined
  task.finished = false
  tasks.set(id, task)
  async function run() {
    task.state ??= await request({ action: 'status', id })
    task.version++
    while (active(task.state)) {
      task.state = await advance(id)
      task.version++
      if (active(task.state)) await pause(1600)
    }
    if (task.state?.engine !== 4) {
      task.results = await request({ action: 'results', id }).catch(() => null)
      task.version++
    }
  }
  run()
    .catch((e) => {
      task.error = e.message
      task.version++
    })
    .finally(() => {
      task.finished = true
      task.version++
    })
  return task
}

export async function sendAction(id, payload) {
  const next = await request({ id, ...payload })
  const task = tasks.get(id) || { state: next, version: 0 }
  task.state = next
  task.error = undefined
  task.version++
  tasks.set(id, task)
  if (active(next)) track(id, next)
  return next
}

export async function fetchAnalysis(id, lot, confirmation = '') {
  return request({ action: 'analysis', id, lot, ...(confirmation ? { confirmation } : {}) })
}

export async function fetchSource(id, lot, refs) {
  const unique = [...new Set(refs || [])]
  return Promise.all(unique.map((ref) => request({ action: 'source', id, lot, ref }).then((x) => x.row)))
}

export async function resume(id, retry) {
  const current = tasks.get(id)
  if (current && !current.finished) return
  let state = await request({ action: 'status', id })
  if (state.engine === 4) {
    if (state.paused) state = await request({ action: 'resume', id })
    else if (retry && state.status === 'failed') {
      const pack = state.packs?.find((p) => p.state === 'failed')
      state = await request({
        action: 'retry',
        id,
        ...(pack ? { lot: pack.lot, revision: pack.revision } : {}),
      })
    }
  } else if (retry && state.status === 'failed') {
    state = await request({ action: 'retry', id })
  }
  tasks.delete(id)
  track(id, state)
}

export async function downloadBid(id) {
  const state = tasks.get(id).state
  const blob = await request({ action: 'download', id, version: state.version })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = state.filename.slice(0, -3) + '-投标初稿-V' + state.version + '.docx'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60000)
}

const stages = {
  queued: '排队',
  analyze: '读标分析',
  outline: '拟定目录',
  review: '目录评审',
  write: '正文撰写',
  assess: '全文复核',
  delivery: '交付初稿',
}

export function taskView(id, task, { esc, btn, link }) {
  const s = task.state,
    r = task.results
  const done = ['done', 'pending', 'confirm'].includes(s?.status)
  const title = task.error
    ? '连接中断'
    : !s
      ? '读取任务中'
      : s.status === 'blocked'
        ? '需要人工复核'
        : s.status === 'failed'
          ? '分析中断'
          : done
            ? s.engine === 4
              ? '分析报告已生成'
              : '投标初稿已生成'
            : stages[s.stage] || '处理中'
  const current = Object.keys(stages).indexOf(s?.stage)
  const trace = link(studioUrl() + '/admin#task=' + encodeURIComponent(id), '查看测评日志')
  const action = task.error
    ? btn('resumeAgent', '重新连接', 'primary', id)
    : s?.status === 'failed'
      ? btn('retryAgent', '重试当前任务', 'primary', id)
      : done && s?.engine !== 4
        ? btn('downloadAgent', '下载 Word 初稿', 'primary', id)
        : ''
  const details = r
    ? [
        [
          '采购要求与评分条款',
          (r.requirements || []).map(
            (x) =>
              '<div class="clause"><span class="tag">' +
              esc(x.kind) +
              '</span> ' +
              esc(x.text) +
              '<p class="sub">' +
              esc(x.source) +
              '　' +
              esc(x.quote) +
              '</p></div>',
          ),
        ],
        ['技术标目录', (r.outline || []).map((x, i) => '<p>' + (i + 1) + '. ' + esc(x) + '</p>')],
        [
          '投标初稿',
          (r.chapters || []).map(
            (c) => '<details class="clause"><summary>' + esc(c.title) + '</summary><pre>' + esc(c.body) + '</pre></details>',
          ),
        ],
      ]
        .filter(([, items]) => items.length)
        .map(
          ([label, items]) =>
            '<details class="panel"><summary><strong>' + label + ' · ' + items.length + '</strong></summary>' + items.join('') + '</details>',
        )
        .join('')
    : ''
  return (
    '<div class="between wrap"><h2>' +
    esc(s?.origin?.file || s?.filename || '多 Agent 分析') +
    '</h2>' +
    trace +
    '</div>' +
    '<p class="sub">' +
    esc(s?.origin?.source || 'Markdown 上传') +
    (s?.origin?.project ? '　' + esc(s.origin.project) : '') +
    '　任务编号 ' +
    esc(id) +
    '</p>' +
    '<section class="panel"><div class="between wrap"><h2 role="status">' +
    esc(title) +
    (['analyze', 'write'].includes(s?.stage) && s.total ? ' · ' + s.completed + ' / ' + s.total : '') +
    '</h2>' +
    action +
    '</div>' +
    '<p class="row wrap">' +
    Object.values(stages)
      .map((name, i) => '<span class="tag">' + (done || i < current ? '✓ ' : i === current ? '● ' : '') + name + '</span>')
      .join('') +
    '</p>' +
    '<p class="sub">' +
    esc(task.error || s?.error || (done ? '请核对报告及原文依据。' : '请保持工作台打开。关闭后可从分析历史继续处理。')) +
    '</p>' +
    (s?.offline ? '<p class="notice">当前为离线演示配置，未调用在线模型。</p>' : '') +
    '</section>' +
    details
  )
}
