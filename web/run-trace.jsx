import React, { useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import {
  Search,
  ListTree,
  ChartNoAxesGantt,
  Workflow,
  PanelLeftClose,
  PanelLeftOpen,
  Maximize,
  Minimize,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Timer,
  Coins,
  Cpu,
  GitPullRequest,
  Focus,
  CircleAlert,
} from 'lucide-react'
import { labels } from './common'
import {
  traceTree,
  visibleTree,
  timeRange,
  ancestors,
  duration,
  kinds,
  number,
  states,
  exception,
} from './trace-data'
import { Glyph, StatusIcon } from './trace-icons'
import { Inspector } from './trace-inspector'
import { Flow } from './trace-flow'
import './run-trace.css'

const names = { ...labels, parse: '文件解析', deliver: '文件交付' }
const modes = [
  ['执行树', ListTree],
  ['时间线', ChartNoAxesGantt],
  ['流程图', Workflow],
]
const rowHeight = 44
const clock = (ms) => new Date(ms).toLocaleTimeString('zh-CN', { hour12: false })
function cost(u) {
  return (
    Object.entries(u.costs)
      .map(([k, v]) => k + ' ' + Number(v.toFixed(5)))
      .join(' + ') + (u.unknown ? ' 未知 ' + u.unknown + ' 次' : '') || '0'
  )
}
function Strip({ tree, t, pick, now }) {
  const { task } = tree,
    u = task.usage
  const stats = [
    [Timer, '总历时', duration(task.ms ?? now - Date.parse(task.started))],
    [Cpu, '模型调用', u.models + ' 次'],
    [
      Coins,
      'Token',
      u.missing === u.models && u.models ? '未记录' : number(u.tokens) + (u.missing ? ' + 未知' : ''),
    ],
    [Coins, '费用', cost(u)],
    [GitPullRequest, '修订', task.revisions + task.manualChanges + ' 次'],
  ]
  return (
    <div className="tr-strip">
      <div className="tr-row tr-stats">
        {stats.map(([Icon, k, v]) => (
          <span key={k}>
            <Icon size={14} />
            {k}
            <b>{v}</b>
          </span>
        ))}
      </div>
      <div className="tr-pipeline">
        {t.pipeline.map(({ stage, status, id }, i) => (
          <React.Fragment key={stage}>
            {!!i && <span className={'tr-line ' + status} />}
            <button className={status} disabled={!id} onClick={() => pick(id)} title={states[status]}>
              <StatusIcon status={status} />
              {names[stage]}
              {stage === 'write' && task.progress && (
                <b>
                  {task.progress.done}/{task.progress.total}
                </b>
              )}
            </button>
          </React.Fragment>
        ))}
      </div>
    </div>
  )
}
function Bar({ n, range, ms }) {
  if (!n.started || n.approx || ms == null || n.kind === 'task') return <span className="tr-track">—</span>
  const start = Date.parse(n.started)
  const left = (100 * (start - range.start)) / range.span
  return (
    <span className="tr-track" title={clock(start) + ' → ' + clock(start + ms) + ' · ' + duration(ms)}>
      <span
        className={n.status}
        style={{ left: left + '%', width: Math.max(0.4, (100 * ms) / range.span) + '%' }}
      />
    </span>
  )
}
function Rows({ flat, selected, toggle, choose, timeline, now, locate }) {
  const ref = useRef(null)
  const [top, scroll] = useState(0),
    [height, measure] = useState(650)
  const range = timeRange(flat, now)
  useLayoutEffect(() => {
    const el = ref.current
    const r = new ResizeObserver(() => measure(el.clientHeight))
    r.observe(el)
    return () => r.disconnect()
  }, [])
  const at = flat.findIndex((x) => x.n.id === selected)
  useLayoutEffect(() => {
    const el = ref.current,
      y = at * rowHeight
    if (at >= 0 && (y < el.scrollTop || y + rowHeight > el.scrollTop + el.clientHeight))
      el.scrollTop = Math.max(0, y - el.clientHeight * 0.32)
  }, [selected, locate, timeline, at])
  const start = Math.max(0, Math.floor(top / rowHeight) - 6)
  const visible = flat.slice(start, start + Math.ceil(height / rowHeight) + 14)
  return (
    <>
      {timeline && (
        <div className="tr-axis">
          <span>执行时间</span>
          <span>{Number.isFinite(range.start) && clock(range.start)}</span>
          <span>+ {duration(range.span)}</span>
        </div>
      )}
      <div
        className={'tr-viewport ' + (timeline ? 'timeline' : '')}
        ref={ref}
        onScroll={(e) => scroll(e.currentTarget.scrollTop)}
      >
        <div style={{ height: flat.length * rowHeight, position: 'relative' }}>
          {visible.map(({ n, depth, lines, last, expanded: open, match }, i) => {
            const ms =
              n.ms ??
              (n.status === 'running' && n.started ? Math.max(0, now - Date.parse(n.started)) : undefined)
            const hint = n.error || n.model || n.result || n.chapter || states[n.status]
            return (
              <div
                key={n.id}
                className={
                  'tr-node tr-kind-' +
                  n.kind +
                  (n.id === selected ? ' selected' : '') +
                  (!match ? ' context' : '')
                }
                style={{ top: (start + i) * rowHeight, height: rowHeight, paddingLeft: 8 + depth * 17 }}
              >
                {lines.map((v, j) => (
                  <span
                    key={j}
                    className={
                      'tr-wire ' +
                      (j === depth - 1 ? 'elbow ' + (last ? 'last' : '') : lines[j + 1] ? '' : 'blank')
                    }
                    style={{ left: 16 + j * 17 }}
                  />
                ))}
                {n.children.length ? (
                  <button
                    className="tr-twist"
                    aria-label={(open ? '收起' : '展开') + n.title}
                    aria-expanded={open}
                    onClick={() => toggle(n.id)}
                  >
                    <ChevronRight size={14} />
                  </button>
                ) : (
                  <span className="tr-indent" />
                )}
                <button
                  className="tr-hit"
                  onClick={() => choose(n.id)}
                  title={n.title + ' · ' + hint}
                  aria-current={n.id === selected ? 'true' : undefined}
                >
                  <Glyph kind={n.kind} />
                  <span className="tr-name">
                    <span>
                      {n.title}
                      {n.number ? ' V' + n.number : ''}
                    </span>
                    <small className={exception(n) ? 'warn' : ''}>
                      {n.revised ? '修订 · ' : ''}
                      {n.retry ? '重试 ' + n.retry + ' · ' : ''}
                      {hint}
                    </small>
                  </span>
                  {timeline ? (
                    <Bar {...{ n, range, ms }} />
                  ) : n.resolvedBy ? (
                    <em>{n.verifiedBy ? '已复核通过' : n.status === 'failed' ? '已恢复' : '已安排修订'}</em>
                  ) : n.usage.tokens > 0 ? (
                    <span className="tr-count">{number(n.usage.tokens)} tok</span>
                  ) : null}
                  <span className="tr-ms">
                    {ms != null ? duration(ms) : n.approx && n.started ? clock(n.started) : '—'}
                  </span>
                  <StatusIcon status={n.status} />
                </button>
              </div>
            )
          })}
        </div>
      </div>
      {timeline && (
        <small className="tr-caption">横轴为实际历时，重叠表示并发，空白为无执行记录的时段。</small>
      )}
    </>
  )
}
export function RunTrace(props) {
  const { t, sel } = props
  const tree = useMemo(() => traceTree(t), [t])
  const { map, current, runs } = tree
  const live = ['running', 'queued'].includes(t.status)
  const initial = () =>
    new Set([
      runs[0]?.id,
      ...ancestors(current, map),
      ...tree.rows
        .filter((x) => x.kind === 'agent' && x.run === t.latest && (x.stage === 'write' || exception(x)))
        .map((x) => x.id),
    ])
  const [open, expand] = useState(initial),
    [flowOpen, expandFlow] = useState(() => new Set([runs[0]?.id, ...ancestors(current, map)]))
  const [mode, view] = useState('执行树'),
    [scope, limit] = useState(''),
    [query, search] = useState(''),
    [kind, type] = useState(''),
    [errors, only] = useState(false)
  const [selected, select] = useState(current.id),
    [follow, track] = useState(live),
    [locate, jump] = useState(0)
  const [width, resize] = useState(42),
    [full, max] = useState(false),
    [hiddenLeft, hide] = useState(false),
    [narrowDetail, detail] = useState(false)
  const [now, tick] = useState(Date.now)
  const panel = useRef(null)
  const flow = mode === '流程图'
  const opened = flow ? flowOpen : open
  const update = flow ? expandFlow : expand
  function reveal(id) {
    const path = ancestors(map.get(id), map)
    for (const set of [expand, expandFlow]) set((before) => new Set([...before, ...path]))
    select(id)
  }
  function reset() {
    search('')
    type('')
    only(false)
  }
  function choose(id) {
    track(false)
    reveal(id)
    detail(true)
  }
  function pick(id) {
    if (!map.has(id)) return
    reset()
    if (scope && map.get(id).run !== scope) limit('')
    choose(id)
    jump((i) => i + 1)
  }
  useEffect(() => {
    if (sel?.id) pick(sel.id)
  }, [sel])
  useEffect(() => {
    if (!follow) return
    reveal(current.id)
    if (!live) track(false)
  }, [current.id, follow, live])
  useEffect(() => {
    if (!live) return
    const timer = setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [live])
  useEffect(() => {
    const escape = (e) => {
      if (e.key === 'Escape') {
        max(false)
        hide(false)
        detail(false)
      }
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [])
  const toggle = (id) => {
    track(false)
    const next = new Set(opened)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    update(next)
  }
  const flat = useMemo(
    () => visibleTree(tree, { query, kind, errors, scope, open: opened }),
    [tree, query, kind, errors, scope, opened],
  )
  const n = map.get(selected) || tree.task
  const toggleLeft = () => hide(!hiddenLeft)
  const filter = (fn) => (e) => {
    track(false)
    fn(e.target.value)
  }
  const available = new Set(tree.rows.map((n) => n.kind))
  if (tree.rows.some((n) => n.retry || n.revised || n.kind === 'decision')) available.add('revision')
  const resizeTo = (x) => resize(Math.min(72, Math.max(28, x)))
  const matches = flat.filter((r) => r.match).length
  return (
    <section
      className={
        'rt ' +
        (full ? 'tr-full ' : '') +
        (narrowDetail ? 'show-detail ' : '') +
        (hiddenLeft ? 'left-hidden' : '')
      }
    >
      <Strip {...{ tree, t, pick, now }} />
      <div className="tr-bar tr-row">
        <div className="tr-row tr-modes">
          {modes.map(([k, Icon]) => (
            <button
              key={k}
              aria-pressed={mode === k}
              onClick={() => {
                view(k)
                hide(false)
                detail(false)
                reveal(n.id)
              }}
            >
              <Icon size={15} />
              {k}
            </button>
          ))}
        </div>
        <select
          aria-label="运行范围"
          value={scope}
          onChange={(e) => {
            const run = runs.find((r) => r.run === e.target.value)
            limit(e.target.value)
            track(false)
            reset()
            hide(false)
            detail(false)
            const id = run?.id || 'task'
            for (const set of [expand, expandFlow]) set((prev) => new Set([...prev, run?.id || runs[0]?.id]))
            select(id)
          }}
        >
          <option value="">全部运行 · {runs.length}</option>
          {runs.map((r) => (
            <option key={r.id} value={r.run}>
              {r.title}
            </option>
          ))}
        </select>
        <span className="tr-spacer" />
        {live && (
          <button
            aria-pressed={follow}
            onClick={() => {
              if (!follow) {
                limit('')
                reset()
                hide(false)
              }
              track(!follow)
            }}
          >
            <Focus size={15} />
            跟随执行
          </button>
        )}
        <button
          className="tr-pane-button"
          aria-label={hiddenLeft ? '展开链路' : '收起链路'}
          title={hiddenLeft ? '展开链路' : '收起链路'}
          onClick={toggleLeft}
        >
          {hiddenLeft ? <PanelLeftOpen /> : <PanelLeftClose />}
        </button>
        <button
          title={full ? '退出全屏' : '全屏查看'}
          aria-label={full ? '退出全屏' : '全屏查看'}
          onClick={() => max(!full)}
        >
          {full ? <Minimize /> : <Maximize />}
        </button>
      </div>
      <div className="tr-split" ref={panel} style={{ '--tr-left': width + '%' }}>
        <div className="tr-left">
          <div className="tr-filter tr-row">
            <label>
              <Search size={14} />
              <input
                type="search"
                placeholder="搜索节点、模型、编号"
                aria-label="搜索节点"
                value={query}
                onChange={filter(search)}
              />
            </label>
            <select aria-label="节点类型" value={kind} onChange={filter(type)}>
              <option value="">全部类型</option>
              {Object.entries(kinds)
                .filter(([k]) => available.has(k))
                .map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
            </select>
            <button
              aria-pressed={errors}
              onClick={() => {
                track(false)
                only(!errors)
              }}
            >
              <CircleAlert size={14} />
              仅异常
            </button>
          </div>
          <div className="tr-row tr-subbar">
            <b>执行链路</b>
            <small>
              {matches} {query || errors || kind ? '个匹配' : '个可见节点'}
            </small>
            <span className="tr-spacer" />
            {query || errors || kind ? (
              <button onClick={reset}>清除筛选</button>
            ) : (
              <>
                <button
                  title="全部展开"
                  aria-label="全部展开"
                  onClick={() => {
                    track(false)
                    update(new Set(tree.rows.map((n) => n.id)))
                  }}
                >
                  <ChevronsUpDown size={15} />
                </button>
                <button
                  title="全部收起"
                  aria-label="全部收起"
                  onClick={() => {
                    track(false)
                    update(new Set())
                  }}
                >
                  <ChevronsDownUp size={15} />
                </button>
              </>
            )}
          </div>
          {!flat.length ? (
            <div className="empty">没有匹配的节点</div>
          ) : flow ? (
            <Flow {...{ flat, selected, toggle, choose, locate }} />
          ) : (
            <Rows {...{ flat, selected, toggle, choose, now, locate }} timeline={mode === '时间线'} />
          )}
        </div>
        <div
          className="tr-resize"
          role="separator"
          aria-label="调整左右面板宽度"
          aria-orientation="vertical"
          aria-valuenow={Math.round(width)}
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
              resizeTo(width + (e.key === 'ArrowLeft' ? -2 : 2))
          }}
          onDoubleClick={() => resize(42)}
          onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              const rect = panel.current.getBoundingClientRect()
              resizeTo(((e.clientX - rect.left) / rect.width) * 100)
            }
          }}
        />
        <Inspector
          {...props}
          key={n.id}
          {...{ tree, n, pick, hiddenLeft, toggleLeft }}
          back={() => {
            detail(false)
            hide(false)
          }}
        />
      </div>
    </section>
  )
}
