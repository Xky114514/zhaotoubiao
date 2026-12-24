import React, { useState, useMemo, useLayoutEffect, useRef } from 'react'
import { Graph, layout } from '@dagrejs/dagre'
import { Plus, Minus, ChevronRight, LocateFixed } from 'lucide-react'
import { Glyph, StatusIcon } from './trace-icons'
import { states } from './trace-data'

const W = 186,
  H = 58
// Solid lines are recorded dependencies. Dotted lines mean containment only.
export function arrange(flat) {
  const graph = new Graph().setGraph({
    rankdir: 'TB',
    nodesep: 24,
    ranksep: 31,
    marginx: 20,
    marginy: 20,
    ranker: 'longest-path',
  })
  const visible = new Map(flat.map(({ n }) => [n.id, n]))
  for (const { n } of flat) graph.setNode(n.id, { width: W, height: H })
  function edge(from, to, style) {
    if (graph.hasNode(from) && graph.hasNode(to) && from !== to) graph.setEdge(from, to, { style })
  }
  // Keep the nearest recorded prerequisite on the canvas. All inputs remain
  // individually navigable in the inspector, including across runs.
  const parse = flat.find((x) => x.n.stage === 'parse' && x.n.kind === 'program')?.n
  const exits = new Map()
  for (const { n } of [...flat].reverse()) {
    const children = n.children.filter((c) => visible.has(c.id))
    if (!children.length || n.kind === 'run') continue
    const ends = children.map((child) => exits.get(child.id) || child.id)
    if (n.kind === 'parallel') {
      const join = 'join:' + n.id
      graph.setNode(join, { width: 90, height: 24, join: true })
      for (const end of ends) edge(end, join, 'uses')
      exits.set(n.id, join)
    } else if (n.kind === 'agent' && children.length > 1) {
      const join = 'join:' + n.id
      graph.setNode(join, { width: 108, height: 24, join: true, stage: true })
      for (const end of ends) edge(end, join, 'owns')
      exits.set(n.id, join)
    } else if (children.length === 1) exits.set(n.id, ends[0])
  }
  for (const { n } of flat) {
    if (n.kind === 'task') continue
    const deps = n.links.filter((k) => visible.has(k))
    if (n.kind === 'run') {
      edge(parse?.id || 'task', n.id, 'owns')
      continue
    }
    if (n.kind === 'agent' || n.kind === 'delivery') {
      const from = deps.filter((k) => ['agent', 'decision'].includes(visible.get(k).kind)).at(-1)
      if (from) edge(exits.get(from) || from, n.id, visible.get(from).kind === 'decision' ? 'repair' : 'uses')
      else edge(n.parentId, n.id, 'owns')
    } else if (n.kind === 'decision') {
      for (const k of deps) edge(exits.get(k) || k, n.id, 'repair')
    } else if (n.parentId) {
      edge(n.parentId, n.id, 'owns')
      for (const k of deps) edge(k, n.id, 'uses')
    } else if (deps.length) {
      for (const k of deps) edge(k, n.id, 'uses')
    } else edge('task', n.id, 'owns')
  }
  layout(graph)
  const edges = graph.edges().map((e) => graph.edge(e))
  return { ...graph.graph(), nodes: graph.nodes().map((id) => ({ ...graph.node(id), id })), edges }
}
export function Flow({ flat, selected, toggle, choose, locate }) {
  const box = useRef(null)
  const [scale, zoom] = useState(1)
  const [viewport, set] = useState({ x: 0, y: 0, w: 1200, h: 900 })
  const key = JSON.stringify(flat.map(({ n }) => [n.id, n.parentId, n.links]))
  const g = useMemo(() => arrange(flat), [key])
  const lookup = new Map(flat.map((r) => [r.n.id, r]))
  function measure() {
    const b = box.current
    if (b) set({ x: b.scrollLeft, y: b.scrollTop, w: b.clientWidth, h: b.clientHeight })
  }
  function center() {
    const b = box.current,
      pt = g.nodes.find((x) => x.id === selected)
    if (b && pt) {
      b.scrollLeft = pt.x * scale - b.clientWidth / 2
      b.scrollTop = pt.y * scale - b.clientHeight * 0.35
    }
    measure()
  }
  useLayoutEffect(() => {
    const ro = new ResizeObserver(measure)
    ro.observe(box.current)
    return () => ro.disconnect()
  }, [])
  useLayoutEffect(center, [selected, scale, locate, key])
  const visible = (n) =>
    n.x * scale > viewport.x - 220 &&
    n.y * scale > viewport.y - 100 &&
    n.x * scale < viewport.x + viewport.w + 220 &&
    n.y * scale < viewport.y + viewport.h + 100
  return (
    <div className="tr-flow">
      <div className="tr-map" ref={box} onScroll={measure}>
        <div
          style={{
            position: 'relative',
            width: g.width * scale,
            height: g.height * scale,
            margin: 'auto',
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              transform: 'scale(' + scale + ')',
              transformOrigin: '0 0',
              position: 'relative',
              width: g.width,
              height: g.height,
            }}
          >
            <svg width={g.width} height={g.height}>
              <defs>
                <marker id="arrow-tr" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
                  <path d="M0 0L6 3L0 6Z" fill="#789593" />
                </marker>
              </defs>
              {g.edges.map(({ points, style }, i) => (
                <polyline
                  key={i}
                  fill="none"
                  strokeWidth="1.4"
                  stroke={style === 'repair' ? '#ce8530' : style === 'uses' ? '#6b9e95' : '#aabcd0'}
                  strokeDasharray={style === 'owns' ? '4 3' : undefined}
                  points={points.map((p) => p.x + ',' + p.y).join(' ')}
                  markerEnd="url(#arrow-tr)"
                />
              ))}
            </svg>
            {g.nodes.filter(visible).map((pt) => {
              const style = {
                left: pt.x - pt.width / 2,
                top: pt.y - pt.height / 2,
                width: pt.width,
                height: pt.height,
              }
              if (pt.join)
                return (
                  <span className="tr-join" style={style} key={pt.id}>
                    {pt.stage ? '步骤结束' : '本组汇合'}
                  </span>
                )
              const { n, expanded } = lookup.get(pt.id)
              return (
                <div
                  className={'tr-card ' + (selected === pt.id ? 'selected' : '')}
                  key={pt.id}
                  style={style}
                >
                  <button
                    className="tr-map-hit"
                    title={n.title + ' · ' + (n.result || states[n.status])}
                    onClick={() => choose(n.id)}
                  >
                    <Glyph kind={n.kind} />
                    <span>
                      <b>
                        {n.title}
                        {n.number ? ' V' + n.number : ''}
                      </b>
                      <small>
                        <StatusIcon status={n.status} />
                        {states[n.status]} {n.revised ? '· 修订' : ''}
                      </small>
                    </span>
                  </button>
                  {!!n.children.length && (
                    <button
                      className="tr-twist"
                      aria-label={'展开或收起' + n.title}
                      aria-expanded={expanded}
                      onClick={() => toggle(n.id)}
                    >
                      <ChevronRight />
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      </div>
      <div className="tr-row tr-caption">
        <span>实线依赖 · 虚线归属 · 橙色退回</span>
        <span className="tr-spacer" />
        <button title="缩小" onClick={() => zoom(Math.max(0.25, scale - 0.15))}>
          <Minus />
        </button>
        {Math.round(scale * 100)}%
        <button title="放大" onClick={() => zoom(Math.min(1.6, scale + 0.15))}>
          <Plus />
        </button>
        <button title="定位所选节点" onClick={center}>
          <LocateFixed />
        </button>
      </div>
    </div>
  )
}
