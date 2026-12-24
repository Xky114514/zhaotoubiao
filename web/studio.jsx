import React, { useState, useEffect, useLayoutEffect, useRef } from 'react'
import {
  ArrowRight,
  CheckCircle2,
  Clock3,
  Layers,
  Search,
  RefreshCw,
  ArrowLeft,
  Download,
  AlertTriangle,
  CircleDot,
  ExternalLink,
  GitCompare,
  ChevronRight,
} from 'lucide-react'
import {
  api,
  labels,
  stages,
  fmt,
  pretty,
  short,
  Status,
  Json,
  Provider,
  StageSelect,
  Save,
  poll,
  Spinner,
  stateNames,
  config,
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
            <Icon size={17} />
          </div>
          <strong>{value}</strong>
          <small>{desc}</small>
        </div>
      ))}
    </div>
  )
}
function Overview({ meta, data, go, query, setQuery, reload }) {
  const table = useRef(null)
  useLayoutEffect(() => {
    if (query.scroll) window.scrollTo(0, query.scroll)
    if (table.current) table.current.scrollLeft = query.left || 0
  }, [])
  const all = data.rows
  const openTask = (id) => {
    setQuery({ ...query, left: table.current.scrollLeft, scroll: window.scrollY })
    go(id)
  }
  const { day = '', cost = '' } = query
  const setDay = (day) => setQuery({ ...query, day })
  const setCost = (cost) => setQuery({ ...query, cost })
  const rows = all.filter(
    (x) =>
      Object.values({ ...x, stageName: labels[x.stage] })
        .join(' ')
        .toLowerCase()
        .includes(query.text.toLowerCase()) &&
      (!query.state || query.state === x.status) &&
      (!day || x.created.slice(0, 10) === day) &&
      (!cost ||
        (cost === 'unknown'
          ? x.usage.missing > 0
          : !x.usage.missing && Object.values(x.usage.costs).some((n) => n > 0))),
  )
  const ok = rows.filter((x) => x.status === 'done').length,
    failed = rows.filter((x) => x.status === 'blocked' || x.status === 'failed' || x.rounds).length
  const percent = (n) => (rows.length ? Math.round((n / rows.length) * 100) + '%' : '—')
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
      <div className="between wrap">
        <div>
          <h1>任务中心</h1>
          <p className="muted">查看当前进度，点击任务追踪从文件解析到交付的完整链路。</p>
        </div>
        <div className="flex">
          <button onClick={reload}>
            <RefreshCw />
            刷新
          </button>
          {!meta.hosted && (
            <a className="button" target="_blank" href="/">
              客户入口
              <ExternalLink />
            </a>
          )}
        </div>
      </div>

      <Metrics
        values={[
          ['任务总数', rows.length, Layers, '含内部项目'],
          ['完成率', percent(ok), CheckCircle2, num(ok) + ' 份完成'],
          ['退回或异常', percent(failed), AlertTriangle, failed + ' 份任务'],
          [
            '平均耗时',
            rows.length ? elapsed(rows.reduce((s, x) => s + Math.max(0, x.ms), 0) / rows.length) : '—',
            Clock3,
            '按任务计算',
          ],
        ]}
      />
      <details className="card task-stats">
        <summary>近七日趋势与各来源用量（全部任务）</summary>
        <div className="columns">
          <div className="card padded">
            <div className="between">
              <h3>近七日任务</h3>
              <small>
                全部任务　<span className="amber">异常</span>
              </small>
            </div>
            <div className="trend">
              {groups.map((d) => (
                <button
                  title={d.date + '　异常 ' + d.bad}
                  key={d.date}
                  onClick={() => setDay(day === d.date ? '' : d.date)}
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
            <h3>调用消耗</h3>
            <table className="gridtable">
              <thead>
                <tr>
                  <th>来源</th>
                  <th>调用</th>
                  <th>Token</th>
                  <th>费用</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(data.usage).map(([k, u], i) => (
                  <tr key={k}>
                    <td>{['客户生成', '工作台', '独立调试', '测评'][i]}</td>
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
          <h3>
            任务列表　<small>{rows.length} 项</small>
          </h3>
          <div className="flex wrap filters">
            <input
              aria-label="搜索"
              value={query.text}
              placeholder="项目、编号、租户、模型、版本"
              onChange={(e) => setQuery({ ...query, text: e.target.value })}
            />
            <select
              aria-label="任务状态"
              value={query.state}
              onChange={(e) => setQuery({ ...query, state: e.target.value })}
            >
              <option value="">全部状态</option>
              {Object.entries({ ...stateNames, queued: '排队中' }).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <select aria-label="费用状态" value={cost} onChange={(e) => setCost(e.target.value)}>
              <option value="">全部费用</option>
              <option value="unknown">存在未知费用</option>
              <option value="paid">已计费</option>
            </select>
            <input aria-label="创建日期" type="date" value={day} onChange={(e) => setDay(e.target.value)} />
            {(day || cost || query.state || query.text) && (
              <button onClick={() => setQuery({ text: '', state: '' })}>清空筛选</button>
            )}
          </div>
        </div>
        <div className="tabscroll" ref={table}>
          <table className="gridtable tasks">
            <thead>
              <tr>
                {['任务名称', '执行进度', '任务状态', '修订', '耗时', 'Token', '费用', '更新时间', ''].map(
                  (k) => (
                    <th key={k}>{k}</th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {rows.map((x) => (
                <tr key={x.id} onClick={() => openTask(x.id)}>
                  <td>
                    <button
                      className="plain"
                      onClick={(e) => {
                        e.stopPropagation()
                        openTask(x.id)
                      }}
                    >
                      {x.name}
                    </button>
                    <small>
                      {short(x.id)}　{x.tenant.slice(0, 12)}
                      {x.delivery ? '　V' + x.delivery : ''}
                    </small>
                  </td>
                  <td className="list-progress">
                    <b>
                      {x.stage === 'deliver' ? '文件交付' : labels[x.stage] || '文件解析'}{' '}
                      {x.progress && x.progress.done + '/' + x.progress.total}
                    </b>
                    <div>
                      {['parse', ...stages, ...(x.production ? ['deliver'] : [])].map((k) => (
                        <span
                          key={k}
                          title={labels[k] || (k === 'parse' ? '文件解析' : '文件交付')}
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
                  <td>{x.rounds || '—'}</td>
                  <td>{elapsed(Math.max(0, x.ms))}</td>
                  <td>{num(x.usage.tokens)}</td>
                  <td>{money(x.usage)}</td>
                  <td>{fmt(x.updated)}</td>
                  <td>
                    <ChevronRight size={16} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!rows.length && <p className="empty">没有匹配的任务</p>}
      </section>
    </>
  )
}
function Detail({ meta, data: t, p, go, navigate, openVersion, busy, act, reload, refresh, rerun }) {
  const [sel, set] = useState(''),
    [source, setSource] = useState(''),
    [tab, change] = useState('执行链路')
  const [records, updateRecords] = useState(null)
  useEffect(() => {
    if (tab !== '业务核对') return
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
  const review = p.results.assess || p.results.review
  const sources = p.sections.filter((s) => !source || source === s.id)
  const select = (id) => {
    set({ id })
    change('执行链路')
  }
  const job = t.job
  const link = (s) => {
    setSource(s)
    change('证据关联')
  }
  return (
    <>
      <div className="between wrap trace-head">
        <div className="flex">
          <button className="text" onClick={() => navigate('tasks')}>
            <ArrowLeft />
            返回任务中心
          </button>
          <div className="flex wrap">
            <h1>{p.name}</h1>
            <Status status={t.status} />
          </div>
          <small title={p.id}>
            {short(p.id)} · {fmt(p.created)}
          </small>
        </div>
        <div className="flex wrap">
          <button
            onClick={() => {
              reload(true)
            }}
          >
            <RefreshCw />
            刷新
          </button>
          <button onClick={() => navigate('work')}>生成工作台</button>
          {meta.role === 'admin' &&
            job &&
            !['running', 'queued'].includes(t.status) &&
            (job.status !== 'done' || !job.currentDelivery) && (
              <button
                disabled={busy}
                onClick={() =>
                  act(async () => {
                    await api('projects/' + p.id + '/deliver', {})
                    await refresh(p.id)
                    reload()
                  })
                }
              >
                {job.status === 'failed' ? '恢复任务' : p.status === 'done' ? '交付新版本' : '自动修正'}
              </button>
            )}
          {meta.role === 'admin' && p.status === 'done' && (
            <a className="button" href={'/api/projects/' + p.id + '/draft.docx'} download>
              <Download />
              Word 初稿
            </a>
          )}
        </div>
      </div>

      <div className="switches trace-switch">
        {['执行链路', '证据关联', '业务核对', '问题与版本'].map((k) => (
          <button className={tab === k ? 'on' : ''} key={k} onClick={() => change(k)}>
            {k}
          </button>
        ))}
      </div>
      <div hidden={tab !== '执行链路'} className="trace-host">
        <RunTrace key={p.id} {...{ t, p, sel, set, link, openVersion, rerun, act, meta }} />
      </div>
      {tab === '业务核对' && (
        <div className="card padded">
          {!records && <Spinner />}
          {records?.map((r, i) => (
            <Json key={r.name} title={i + 1 + '　' + r.name + '　' + r.result} value={r.rows} />
          ))}
        </div>
      )}
      {tab === '证据关联' && (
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
                        .map((n) => {
                          const ch = p.results.write?.chapters.find((c) => c.node === n.id)
                          return (
                            <details key={n.id}>
                              <summary>
                                {n.id} {n.title}
                              </summary>
                              {ch?.paragraphs
                                ?.filter((v) => !v.requirements.length || v.requirements.includes(r.id))
                                .map((v) => (
                                  <p key={v.id}>
                                    {v.id}　{v.text} <small>{v.link}</small>
                                  </p>
                                )) || ch?.body}
                              {ch?.callId && <button onClick={() => select(ch.callId)}>定位生成调用</button>}
                            </details>
                          )
                        })}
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
      {tab === '问题与版本' && (
        <section className="card padded stack">
          <Json title="最新评审问题" open value={review?.issues || []} />
          {p.history.map((v) => (
            <div className="between" key={v.id}>
              <b>
                {labels[v.stage]} V{v.version}　
                <small>
                  {fmt(v.updated)}　{v.model}
                </small>
              </b>
              <button onClick={() => openVersion(v.id)}>对比与调试</button>
            </div>
          ))}
          <Json title="修订及交付事件" value={t.events} />
          <Json title="交付版本清单" value={t.deliveries} />
        </section>
      )}
    </>
  )
}
export function Studio(props) {
  const { page, p, act } = props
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
          if (x.delivery && x.status === 'done') {
            x.completed = stages
            x.production = true
            x.stage = 'deliver'
          }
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
