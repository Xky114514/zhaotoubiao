import React, { useState, useEffect, useLayoutEffect, useRef } from 'react'
import {
  CheckCircle2,
  Clock3,
  Layers,
  RefreshCw,
  ArrowLeft,
  AlertTriangle,
  Plus,
  ArrowUpDown,
  FileText,
  Activity,
  Database,
  Inbox,
} from 'lucide-react'
import {
  api,
  labels,
  stages,
  fmt,
  short,
  Status,
  Json,
  Spinner,
  stateNames,
  PageHeader,
  EmptyState,
} from './common'
import { RunTrace } from './run-trace'
import { legacyTrace } from './trace-compat'
import { Manage } from './manage'

const money = (u) =>
  [
    ...Object.entries(u?.costs || {}).map(([k, v]) => k + ' ' + v.toFixed(4)),
    ...(u?.missing ? ['未知 ' + u.missing + ' 次'] : []),
  ].join(' + ') || '0'
const elapsed = (ms) =>
  ms >= 60000
    ? Math.floor(ms / 60000) + ' 分 ' + Math.round((ms % 60000) / 1000) + ' 秒'
    : (ms / 1000).toFixed(1) + ' s'
const num = (n) => (n || 0).toLocaleString()

function Metrics({ values }) {
  return (
    <div className="metrics">
      {values.map(([name, value, Icon, desc]) => (
        <div key={name} className="card">
          <div className="between">
            {name}
            <Icon size={16} />
          </div>
          <strong>{value}</strong>
          <small>{desc}</small>
        </div>
      ))}
    </div>
  )
}

function Overview({ data, go, query, setQuery, reload, openCreate }) {
  const table = useRef(null)
  const [sort, setSort] = useState({ key: 'updated', dir: 'desc' })
  const [pageIdx, setPageIdx] = useState(1)
  const pageSize = 15

  useLayoutEffect(() => {
    if (query.scroll) window.scrollTo(0, query.scroll)
    if (table.current) table.current.scrollLeft = query.left || 0
  }, [])

  const all = data.rows || []
  const openTask = (id, target = 'detail') => {
    setQuery({ ...query, left: table.current?.scrollLeft || 0, scroll: window.scrollY })
    go(id, target)
  }
  const { day = '', cost = '', source = '' } = query
  const updateQuery = (patch) => {
    setPageIdx(1)
    setQuery({ ...query, ...patch })
  }
  const hasFilters = !!(day || cost || source || query.state || query.text)

  const filtered = all.filter((x) => {
    const isTrial = x.tenant === 'admin:trial'
    if (source === 'trial' && !isTrial) return false
    if (source === 'client' && isTrial) return false
    if (query.state) {
      if (query.state === 'confirm') {
        if (!['pending', 'confirm'].includes(x.status)) return false
      } else if (query.state !== x.status) return false
    }
    if (day && x.created.slice(0, 10) !== day) return false
    if (
      cost &&
      (cost === 'unknown'
        ? !(x.usage.missing > 0)
        : !(!x.usage.missing && Object.values(x.usage.costs || {}).some((n) => n > 0)))
    )
      return false
    if (query.text) {
      const hay = [x.name, x.id, x.tenant, labels[x.stage], x.current, x.error].join(' ').toLowerCase()
      if (!hay.includes(query.text.toLowerCase())) return false
    }
    return true
  })

  const sorted = [...filtered].sort((a, b) => {
    const dir = sort.dir === 'asc' ? 1 : -1
    if (sort.key === 'ms') return (Math.max(0, a.ms) - Math.max(0, b.ms)) * dir
    if (sort.key === 'tokens') return ((a.usage?.tokens || 0) - (b.usage?.tokens || 0)) * dir
    return (Date.parse(a.updated || 0) - Date.parse(b.updated || 0)) * dir
  })

  const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize))
  const safePage = Math.min(pageIdx, totalPages)
  const pageRows = sorted.slice((safePage - 1) * pageSize, safePage * pageSize)

  const toggleSort = (key) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === 'desc' ? 'asc' : 'desc' } : { key, dir: 'desc' }))

  const ok = filtered.filter((x) => x.status === 'done').length
  const failed = filtered.filter((x) => x.status === 'blocked' || x.status === 'failed' || x.rounds).length
  const percent = (n) => (filtered.length ? Math.round((n / filtered.length) * 100) + '%' : '—')

  const groups = Array.from({ length: 7 }, (_, i) => {
    const date = new Date(Date.now() - (6 - i) * 864e5).toISOString().slice(0, 10)
    const items = all.filter((x) => x.created.startsWith(date))
    return {
      date,
      total: items.length,
      bad: items.filter((x) => x.status === 'failed' || x.status === 'blocked').length,
    }
  })
  const max = Math.max(1, ...groups.map((x) => x.total))

  return (
    <>
      <PageHeader
        title="任务中心"
        tip="实时监控客户上传与内部试验任务的执行进度、耗时与 Token 消耗。点击单行可进入全链路追踪或报告工作台。"
      >
        <button className="primary" onClick={openCreate}>
          <Plus size={15} />
          新建试验
        </button>
        <button onClick={reload}>
          <RefreshCw size={15} />
          刷新
        </button>
      </PageHeader>

      <Metrics
        values={[
          ['任务总数', filtered.length, Layers, `全部 ${all.length} 份`],
          ['完成率', percent(ok), CheckCircle2, `${num(ok)} 份已完成`],
          ['异常 / 退回', percent(failed), AlertTriangle, `${failed} 份需关注`],
          [
            '平均耗时',
            filtered.length
              ? elapsed(filtered.reduce((s, x) => s + Math.max(0, x.ms), 0) / filtered.length)
              : '—',
            Clock3,
            '按筛选范围统计',
          ],
        ]}
      />

      <details className="card task-stats">
        <summary>近七日趋势与调用消耗</summary>
        <div className="columns">
          <div className="card padded">
            <div className="between">
              <h3>近七日任务分布</h3>
              <small>
                正常　<span className="amber">异常</span>
              </small>
            </div>
            <div className="trend">
              {groups.map((d) => (
                <button
                  title={`${d.date} · 总计 ${d.total} · 异常 ${d.bad}`}
                  key={d.date}
                  onClick={() => updateQuery({ day: day === d.date ? '' : d.date })}
                >
                  <b>{d.total}</b>
                  <span
                    style={{
                      height: Math.max(3, (95 * d.total) / max),
                      background: d.total
                        ? 'linear-gradient(to top,#dfa55a ' + (d.bad / d.total) * 100 + '%, #399582 0)'
                        : '#e6edeb',
                    }}
                  />
                  <small>{d.date.slice(5)}</small>
                </button>
              ))}
            </div>
          </div>
          <div className="card padded">
            <h3>各来源调用消耗</h3>
            <table className="gridtable">
              <thead>
                <tr>
                  <th>来源</th>
                  <th>调用次数</th>
                  <th>Token</th>
                  <th>费用</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(data.usage || {}).map(([k, u], i) => (
                  <tr key={k}>
                    <td>{['客户分析', '内部工作台', 'Agent 调试', '测评中心'][i] || k}</td>
                    <td>{u.count}</td>
                    <td>{num(u.tokens)}</td>
                    <td>{money(u)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </details>

      <section className="card padded">
        <div className="between wrap">
          <div className="flex smallgap">
            <h3>任务列表</h3>
            <span className="count">{filtered.length}</span>
          </div>
          <div className="flex wrap filters">
            <input
              aria-label="搜索任务"
              value={query.text}
              placeholder="搜索项目名、编号、租户"
              onChange={(e) => updateQuery({ text: e.target.value })}
            />
            <select
              aria-label="任务来源"
              value={source}
              onChange={(e) => updateQuery({ source: e.target.value })}
            >
              <option value="">全部来源</option>
              <option value="client">客户上传</option>
              <option value="trial">内部试验</option>
            </select>
            <select
              aria-label="任务状态"
              value={query.state}
              onChange={(e) => updateQuery({ state: e.target.value })}
            >
              <option value="">全部状态</option>
              {Object.entries({ ...stateNames, queued: '排队中' })
                .filter(([k]) => k !== 'pending')
                .map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
            </select>
            <select aria-label="费用状态" value={cost} onChange={(e) => updateQuery({ cost: e.target.value })}>
              <option value="">全部费用</option>
              <option value="unknown">存在未知费用</option>
              <option value="paid">已计费</option>
            </select>
            <input
              aria-label="创建日期"
              type="date"
              value={day}
              onChange={(e) => updateQuery({ day: e.target.value })}
            />
            {hasFilters && (
              <button
                className="mini"
                onClick={() => updateQuery({ text: '', state: '', source: '', day: '', cost: '' })}
              >
                重置
              </button>
            )}
          </div>
        </div>

        <div className="tabscroll" ref={table}>
          <table className="gridtable tasks">
            <thead>
              <tr>
                <th>任务名称</th>
                <th>执行进度</th>
                <th>状态</th>
                <th>
                  <button
                    className={'sort-btn ' + (sort.key === 'ms' ? 'active' : '')}
                    onClick={() => toggleSort('ms')}
                  >
                    耗时 <ArrowUpDown size={12} />
                  </button>
                </th>
                <th>
                  <button
                    className={'sort-btn ' + (sort.key === 'tokens' ? 'active' : '')}
                    onClick={() => toggleSort('tokens')}
                  >
                    Token / 费用 <ArrowUpDown size={12} />
                  </button>
                </th>
                <th>
                  <button
                    className={'sort-btn ' + (sort.key === 'updated' ? 'active' : '')}
                    onClick={() => toggleSort('updated')}
                  >
                    更新时间 <ArrowUpDown size={12} />
                  </button>
                </th>
                <th className="sticky-col">操作</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((x) => {
                const isTrial = x.tenant === 'admin:trial'
                return (
                  <tr key={x.id} onClick={() => openTask(x.id, 'detail')}>
                    <td>
                      <button
                        className="plain"
                        title={x.name}
                        onClick={(e) => {
                          e.stopPropagation()
                          openTask(x.id, 'detail')
                        }}
                      >
                        {x.name}
                      </button>
                      <div className="flex smallgap" style={{ gap: 6 }}>
                        <span className={'badge mini-tag ' + (isTrial ? 'trial' : 'info')}>
                          {isTrial ? '试验' : '客户'}
                        </span>
                        <small className="mono">{short(x.id)}</small>
                      </div>
                    </td>
                    <td className="list-progress">
                      <b>{labels[x.stage] || '文件解析'}</b>
                      <div>
                        {['parse', ...stages].map((k) => (
                          <span
                            key={k}
                            title={labels[k] || '文件解析'}
                            className={
                              x.stage === k ? x.status : k === 'parse' || x.completed?.includes(k) ? 'done' : ''
                            }
                          />
                        ))}
                      </div>
                      {(x.error || x.current) && (
                        <small className={x.error ? 'list-err' : ''} title={x.error || x.current}>
                          {x.error || x.current}
                        </small>
                      )}
                    </td>
                    <td>
                      <Status status={x.status} />
                    </td>
                    <td>{elapsed(Math.max(0, x.ms))}</td>
                    <td>
                      <div>{num(x.usage?.tokens)}</div>
                      <small style={{ color: '#64748b' }}>{money(x.usage)}</small>
                    </td>
                    <td>{fmt(x.updated)}</td>
                    <td className="sticky-col">
                      <div className="row-actions" onClick={(e) => e.stopPropagation()}>
                        <button className="mini" title="查看执行链路" onClick={() => openTask(x.id, 'detail')}>
                          <Activity size={13} /> 追踪
                        </button>
                        <button className="mini" title="打开分析工作台" onClick={() => openTask(x.id, 'work')}>
                          <FileText size={13} /> 报告
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        {!filtered.length && (
          <EmptyState
            icon={Inbox}
            title="没有匹配的任务"
            hint={hasFilters ? '请调整筛选条件或重置搜索。' : '点击右上角“新建试验”开始第一次标书分析。'}
          />
        )}

        {filtered.length > pageSize && (
          <div className="pager">
            <span>
              第 {safePage} / {totalPages} 页 · 共 {filtered.length} 条
            </span>
            <div className="flex smallgap">
              <button className="mini" disabled={safePage <= 1} onClick={() => setPageIdx(safePage - 1)}>
                上一页
              </button>
              <button
                className="mini"
                disabled={safePage >= totalPages}
                onClick={() => setPageIdx(safePage + 1)}
              >
                下一页
              </button>
            </div>
          </div>
        )}
      </section>
    </>
  )
}

function Detail({ meta, data: t, p, navigate, goTo, openVersion, busy, act, reload, refresh, rerun }) {
  const isV4 = p.engine === 4
  const tabs = isV4 ? ['执行链路', '质量核对', '版本与事件'] : ['执行链路', '证据关联', '业务核对', '版本与事件']
  const [sel, set] = useState(''),
    [source, setSource] = useState(''),
    [tab, change] = useState('执行链路')
  const [records, updateRecords] = useState(null)

  useEffect(() => {
    if (tab !== '业务核对' && tab !== '质量核对') return
    let active = true
    const request = t.records ? Promise.resolve(t.records) : api('projects/' + p.id + '/trace/coverage')
    request
      .then((v) => {
        if (active) updateRecords(v)
      })
      .catch((e) => {
        if (active) updateRecords([{ name: '加载失败', result: e.message }])
      })
    return () => {
      active = false
    }
  }, [tab, p.id, t.updated])

  const review = p.results.review
  const outlineStep = t.pipeline.find((step) => step.stage === 'outline')
  const sources = (p.sections || []).filter((s) => !source || source === s.id)
  const select = (id) => {
    set({ id })
    change('执行链路')
  }
  const job = t.job
  const link = (s) => {
    if (!isV4) {
      setSource(s)
      change('证据关联')
    }
  }
  const canCreateSample = isV4 ? p.status === 'done' : !!p.results.review?.passed

  return (
    <>
      <div className="between wrap trace-head">
        <div className="flex wrap">
          <button className="text" onClick={() => navigate('tasks')}>
            <ArrowLeft />
            任务中心
          </button>
          <div className="flex wrap smallgap">
            <h1>{p.name}</h1>
            <Status status={t.status} />
            <span className="badge gray mono">{short(p.id)}</span>
          </div>
          <small>{fmt(p.created)}</small>
        </div>
        <div className="flex wrap">
          <button onClick={() => reload(true)}>
            <RefreshCw size={15} />
            刷新
          </button>
          <button onClick={() => navigate('work')}>
            <FileText size={15} />
            分析工作台
          </button>
          {canCreateSample && (
            <button onClick={() => goTo('datasets', { datasetProjectId: p.id })}>
              <Database size={15} />
              沉淀为样本
            </button>
          )}
          {meta.role === 'admin' &&
            job &&
            !job.engine &&
            !['running', 'queued'].includes(t.status) &&
            (job.status !== 'done' || !job.currentResult) && (
              <button
                disabled={busy}
                className="primary"
                onClick={() =>
                  act(async () => {
                    await api('projects/' + p.id + '/retry', {})
                    await refresh(p.id)
                    reload()
                  })
                }
              >
                {job.status === 'failed' ? '恢复任务' : p.status === 'done' ? '同步评审结果' : '自动修正'}
              </button>
            )}
        </div>
      </div>

      <div className="seg-tabs trace-switch">
        {tabs.map((k) => (
          <button className={tab === k ? 'on' : ''} key={k} onClick={() => change(k)}>
            {k}
          </button>
        ))}
      </div>

      <div hidden={tab !== '执行链路'} className="trace-host">
        <RunTrace key={p.id} {...{ t, p, sel, set, link, openVersion, rerun, act, meta }} />
      </div>

      {(tab === '业务核对' || tab === '质量核对') && (
        <div className="card padded stack">
          {!records && <Spinner />}
          {records && !records.length && <EmptyState title="暂无核对记录" />}
          {records?.map((r, i) => (
            <Json key={r.name} title={`${i + 1}. ${r.name} · ${r.result}`} value={r.rows} />
          ))}
        </div>
      )}

      {!isV4 && tab === '证据关联' && (
        <section className="card padded stack">
          <select value={source} onChange={(e) => setSource(e.target.value)}>
            <option value="">全部原文章节</option>
            {p.sections.map((s) => (
              <option key={s.id} value={s.id}>
                {s.id} {s.title}
              </option>
            ))}
          </select>
          {sources.map((s) => (
            <div className="columns evidence" key={s.id}>
              <div>
                <b>
                  {s.id}　{s.title}
                </b>
                <small>
                  　行 {s.line}–{s.endLine || '?'}　{s.tag} · {s.via}
                </small>
                <p>{s.raw}</p>
              </div>
              <div>
                {p.results.analyze?.requirements
                  .filter((r) => r.source === s.id)
                  .map((r) => (
                    <div key={r.id}>
                      <b>
                        {r.id}　{r.text}
                      </b>
                      {p.results.outline?.nodes
                        .filter((n) => n.requirements.includes(r.id))
                        .map((n) => (
                          <details key={n.id}>
                            <summary>
                              {n.id} {n.title}
                            </summary>
                            <p>原文依据　{r.quote}</p>
                            {outlineStep?.id && (
                              <button onClick={() => select(outlineStep.id)}>查看目录生成记录</button>
                            )}
                          </details>
                        ))}
                      {!p.results.outline?.nodes.some((n) => n.requirements.includes(r.id)) && (
                        <p className="amber">尚未关联目录</p>
                      )}
                    </div>
                  ))}
              </div>
            </div>
          ))}
        </section>
      )}

      {tab === '版本与事件' && (
        <section className="card padded stack">
          {!isV4 && <Json title="最新评审问题" open value={review?.issues || []} />}
          <div>
            <h3>历史版本 ({p.history.length})</h3>
            {p.history.length ? (
              <table className="gridtable">
                <thead>
                  <tr>
                    <th>环节</th>
                    <th>版本</th>
                    <th>模型</th>
                    <th>更新时间</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {p.history.map((v) => (
                    <tr key={v.id}>
                      <td>
                        {v.lot ? `${v.lot} · ` : ''}
                        {labels[v.stage] || v.stage}
                      </td>
                      <td>V{v.version}</td>
                      <td className="mono">{v.model}</td>
                      <td>{fmt(v.updated)}</td>
                      <td>
                        <button className="mini" onClick={() => openVersion(v.id)}>
                          对比与调试
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <EmptyState title="暂无历史版本" />
            )}
          </div>
          <Json title="修订与事件日志" value={t.events} />
        </section>
      )}
    </>
  )
}

export function Studio(props) {
  const { page, p } = props
  const [data, set] = useState(null),
    [err, fail] = useState('')
  const path =
    page === 'tasks' ? 'overview' : page === 'detail' ? 'projects/' + p.id + '/trace/summary' : null
  const inflight = useRef(false),
    latest = useRef(null)
  const reload = async (force = false) => {
    if (!path || inflight.current) return
    inflight.current = true
    try {
      const row = page === 'detail' && !props.meta.traceSummary ? await legacyTrace(p) : await api(path)
      if (page === 'tasks' && !props.meta.traceSummary) {
        for (const x of row.rows) {
          x.completed ??= stages.slice(0, Math.max(0, stages.indexOf(x.stage)))
          if (x.status === 'done') x.completed = stages
        }
      }
      if (!alive.current) return
      latest.current = row
      set(row)
      fail('')
      if (
        page === 'detail' &&
        (force === true || row.updated !== p.updated) &&
        !['running', 'queued'].includes(row.status)
      )
        await props.refresh(p.id)
    } catch (e) {
      if (alive.current) fail(e.message)
    } finally {
      inflight.current = false
    }
  }
  const alive = useRef(true)
  const load = useRef(reload)
  load.current = reload
  useEffect(() => {
    if (!path) return
    alive.current = true
    let timer
    async function poll() {
      if (!document.hidden) await load.current()
      const last = latest.current
      const live =
        page === 'tasks'
          ? last?.rows.some((x) => ['running', 'queued'].includes(x.status))
          : ['running', 'queued'].includes(last?.status)
      if (alive.current) timer = setTimeout(poll, live ? 2000 : 5000)
    }
    poll()
    return () => {
      alive.current = false
      clearTimeout(timer)
    }
  }, [path])
  if (!path) return <Manage {...props} />
  if (!data) return err ? <p className="notice">{err}</p> : <Spinner />
  const Page = page === 'detail' ? Detail : Overview
  return (
    <div className={'stack studio ' + (page === 'detail' ? 'trace-studio' : 'task-center')}>
      {err && <p className="notice">更新失败 · {err}</p>}
      <Page {...props} data={data} reload={reload} />
    </div>
  )
}
