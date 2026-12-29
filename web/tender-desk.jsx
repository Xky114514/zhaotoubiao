import React, { useState, useEffect } from 'react'
import {
  ArrowRight,
  PauseCircle,
  Play,
  BookOpen,
  FileText,
  CircleAlert,
  ListTree,
  ChevronRight,
  X,
} from 'lucide-react'
import { reportMarkdown } from '../core/reports'
import { Modal, Spinner } from './common'
import './tender-desk.css'

const states = {
  unselected: '未选择',
  running: '处理中',
  pending: '报告已生成',
  confirm: '报告已生成',
  done: '已完成',
  failed: '中断',
  blocked: '评审未通过',
}
function Processing({ label, failed, onRetry }) {
  return (
    <div className="td-progress" role="status">
      {failed ? <CircleAlert /> : <Spinner />}
      <span>{label}</span>
      {onRetry && <button onClick={onRetry}>重试</button>}
    </div>
  )
}

export function TenderDesk({ bid, request, update, readOnly = false, onDirty }) {
  const [err, fail] = useState(''),
    [sending, lock] = useState(false)
  const [confirmPause, askPause] = useState(false)
  const canPause = onDirty && !readOnly && ['queued', 'running'].includes(bid.status)
  const busy = sending || readOnly
  const t = bid.packs[0]
  async function act(action, data = {}) {
    if (busy) return false
    lock(true)
    fail('')
    try {
      const next = await request({ action, id: bid.id, lot: t?.lot, revision: t?.revision, ...data })
      update(next)
      return true
    } catch (e) {
      fail(e.message)
      try {
        update(await request({ action: 'status', id: bid.id }))
      } catch {}
      return false
    } finally {
      lock(false)
    }
  }
  return (
    <div className="td">
      {!onDirty && (
        <div className="td-file">
          <FileText />
          {bid.filename}
          {bid.offline && <small>离线演示</small>}
        </div>
      )}
      {canPause && (
        <div className="td-run-action">
          <button disabled={busy} onClick={() => askPause(true)}>
            <PauseCircle size={16} />
            中断运行
          </button>
          {confirmPause && (
            <Modal title="中断当前任务？" close={() => askPause(false)}>
              <p>
                将停止后续模型调用，保留已完成的批次。已发出的请求仍可能产生费用，继续运行时会重新请求未完成的批次。
              </p>
              <div className="td-run-action">
                <button onClick={() => askPause(false)}>取消</button>
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() => {
                    askPause(false)
                    act('pause')
                  }}
                >
                  确认中断
                </button>
              </div>
            </Modal>
          )}
        </div>
      )}
      {bid.paused ? (
        <div className="td-progress td-paused" role="status">
          <PauseCircle size={28} />
          <strong>运行已中断</strong>
          <span>
            {t?.progress ? '已保存进度 ' + t.progress : '已保留上次进度'}，未完成的批次将在继续时重新请求。
          </span>
          {onDirty && !readOnly && (
            <button className="primary" disabled={busy} onClick={() => act('resume')}>
              <Play size={16} />
              继续运行
            </button>
          )}
        </div>
      ) : !t ? (
        <Processing
          failed={!!bid.error}
          label={bid.error || '正在读取招标文件'}
          onRetry={bid.error && !busy ? () => act('retry') : null}
        />
      ) : (
        <Review key={t.lot} {...{ bid, t, request, act, fail, err, busy, readOnly, onDirty }} />
      )}
      {err && (
        <div role="alert" className="td-error-bar">
          {err}
          <button aria-label="关闭提示" onClick={() => fail('')}>
            <X />
          </button>
        </div>
      )}
    </div>
  )
}

function Outline({ nodes, coverage, inspect, records, showRaw }) {
  const [all, toggle] = useState(!!coverage)
  const include = new Set()
  for (const node of nodes) {
    if ((node.scope || (/报价|商务|投标函|资格证明/.test(node.title) ? '其他' : '技术')) === '技术')
      include.add(node.id)
  }
  for (const n of [...nodes].reverse()) if (include.has(n.id) && n.parent) include.add(n.parent)
  const visible = all ? nodes : nodes.filter((n) => include.has(n.id))
  const content = (parent) =>
    visible
      .filter((n) => (n.parent || null) === parent)
      .map((n) => (
        <div key={n.id} className="td-dir">
          <details>
            <summary>
              <ChevronRight />
              <span className="td-ordinal">{n.number || n.id}</span>
              {n.title}
              {n.guidance?.scoreType && (
                <small style={{ marginLeft: 8, opacity: 0.72 }}>
                  {n.guidance.scoreType}
                  {n.guidance.weight ? ' ' + n.guidance.weight : ''}
                </small>
              )}
            </summary>
            <div className="td-linked">
              {!!n.guidance?.evidenceChecklist?.length && (
                <div style={{ fontSize: 12, color: '#0f766e', padding: '2px 0' }}>
                  配套佐证：{n.guidance.evidenceChecklist.join('、')}
                </div>
              )}
              {!!n.guidance?.keyPoints?.length && (
                <div style={{ fontSize: 12, color: '#475569', padding: '2px 0' }}>
                  {n.guidance.keyPoints[0]}
                </div>
              )}
              {records
                .filter((r) => n.requirements.includes(r.id) || n.factors.includes(r.id))
                .map((r) => (
                  <button key={r.id} onClick={() => inspect(r)}>
                    <span>{r.id.startsWith('R') ? '采购要求' : '评分标准'}</span>
                    {r.text}
                    <BookOpen />
                  </button>
                ))}
              {!n.requirements.length &&
                !n.factors.length &&
                n.refs.map((ref) => (
                  <button key={ref} onClick={() => showRaw(ref)}>
                    <BookOpen />
                    查看指定目录原文
                  </button>
                ))}
            </div>
          </details>
          {content(n.id)}
        </div>
      ))
  return (
    <section className="td-outline">
      <div className="td-heading">
        <h2>
          <ListTree />
          {all ? '完整目录' : '技术标目录'}
        </h2>
        {include.size !== nodes.length && (
          <button onClick={() => toggle(!all)}>{all ? '只看技术标' : '查看完整目录'}</button>
        )}
      </div>
      <div className="td-tree">
        {visible.length ? (
          content(null)
        ) : (
          <div className="td-empty">未识别到独立的技术章节，请查看完整目录。</div>
        )}
      </div>
    </section>
  )
}

const labels = { commercial: '准入核查', requirements: '采购要求', scoring: '评分标准', outline: '技术标目录' }

function admissionReport(report) {
  const state = { pass: '符合', pending: '待核实', fail: '不符合' }
  return [
    { kind: 'heading', level: 1, text: report.customerName + ' · ' + report.verdict.label },
    { items: [{ text: report.verdict.summary, children: [] }] },
    {
      kind: 'table', columns: ['核查项', '招标要求', '企业情况', '判断'], widths: [16, 36, 34, 14],
      rows: report.qualifications.map(q => ({
        cells: [q.category, q.requirement, q.actual, state[q.status] || '待核实'], refs: q.refs,
      })),
    },
    { label: '风险提示', style: 'bullet', items: report.risks.map(r => ({
      label:r.title, text:r.action, children:[], refs:r.refs,
    })) },
  ]
}

function Report({ blocks, source }) {
  const link = (refs) =>
    refs?.length ? (
      <button
        type="button"
        className="rp-source"
        onClick={() => source(refs)}
        title="查看原文"
        aria-label={'查看原文 ' + refs[0]}
      >
        <BookOpen size={14} />
      </button>
    ) : null
  return (
    <article className="rp-document">
      {blocks.map((block, i) => {
        if (block.kind === 'heading')
          return block.level === 1 ? <h2 key={i}>{block.text}</h2> : <h3 key={i}>{block.text}</h3>
        if (block.kind === 'table')
          return (
            <div key={i} className="rp-grid">
              <table className={'rp-cols-' + block.columns.length}>
                <colgroup>
                  {block.widths.map((width, k) => (
                    <col key={k} style={{ width: width + '%' }} />
                  ))}
                </colgroup>
                <thead>
                  <tr>
                    {block.columns.map((c) => (
                      <th key={c}>{c}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {block.rows.length ? (
                    block.rows.map((r, j) => (
                      <tr key={j}>
                        {r.cells.map((v, k) => (
                          <td key={k}>
                            {!k && block.bold ? <strong>{v}</strong> : v}
                            {k === r.cells.length - 1 && link(r.refs)}
                          </td>
                        ))}
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={block.columns.length}>{block.empty || '未明确'}</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )
        const List = block.style === 'number' ? 'ol' : block.style === 'bullet' ? 'ul' : 'div'
        const Item = List === 'div' ? 'div' : 'li'
        return (
          <section key={i}>
            {block.label && <strong>{block.label}：</strong>}
            {!block.items.length ? (
              <div>未明确</div>
            ) : (
              <List>
                {block.items.map((r, k) => (
                  <Item key={k}>
                    {r.label && <strong>{r.label}：</strong>}
                    {r.text}
                    {link(r.refs)}
                    {!!r.children.length && (
                      <ul>
                        {r.children.map((s, j) => (
                          <li key={j}>{s}</li>
                        ))}
                      </ul>
                    )}
                  </Item>
                ))}
              </List>
            )}
          </section>
        )
      })}
    </article>
  )
}

function Review({ bid, t, request, act, busy, readOnly, fail }) {
  const [data, setData] = useState(null),
    [selected, select] = useState(''),
    [source, show] = useState(null)
  const [history, view] = useState(''),
    [refresh, reload] = useState(0),
    [loadError, loadFailed] = useState(''),
    [exporting, save] = useState(false)
  const failed = t.failedReports || []
  const available = (t.available || []).join(',')
  const read = (action, extra = {}) => request({ id: bid.id, lot: t.lot, action, ...extra })
  const outlineRunning = t.state === 'running' && ['plan', 'audit'].includes(t.phase)
  const ready = ['confirm', 'pending'].includes(t.state)
  useEffect(() => {
    let live = true
    loadFailed('')
    if (available)
      read('analysis', { confirmation: history })
        .then((result) => {
          if (live) setData(result)
        })
        .catch((e) => {
          if (live) loadFailed(e.message)
        })
    return () => {
      live = false
    }
  }, [available, t.state, t.revision, t.confirmation, history, refresh])
  useEffect(() => {
    if (t.state === 'done') select('outline')
  }, [t.state])
  const docs = data?.commercial
    ? { commercial: admissionReport(data.commercial), ...data.reports }
    : data?.reports || {}
  const tab =
    selected === 'outline' && data?.nodes ? selected : docs[selected] ? selected : Object.keys(docs)[0]
  async function inspect(refs) {
    try {
      const rows = await Promise.all(
        [...new Set(refs)].map((ref) => read('source', { ref }).then((x) => x.row)),
      )
      show(rows)
    } catch (e) {
      fail(e.message)
    }
  }
  async function download(format) {
    save(true)
    try {
      const doc = docs[tab]
      const blob =
        format === 'docx'
          ? await (await import('./report-word')).wordBlob(doc, tab)
          : new Blob([reportMarkdown(doc)], { type: 'text/markdown;charset=utf-8' })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = labels[tab] + '.' + format
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 2000)
    } catch (e) {
      fail(e.message)
    } finally {
      save(false)
    }
  }
  const interrupt = ['failed', 'blocked'].includes(t.state)
  return (
    <>
      {failed.map((type) => (
        <div className="rp-alert" key={type} role="alert">
          <CircleAlert size={16} />
          {labels[type]}生成失败
          {!readOnly && (
            <button disabled={busy || t.state !== 'failed'} onClick={() => act('retry', { type })}>
              重试{labels[type]}
            </button>
          )}
        </div>
      ))}
      {interrupt && !failed.length && (
        <div className="rp-alert" role="alert">
          {t.state === 'blocked' ? '技术标目录未通过评审' : bid.error || '运行中断'}
          {!readOnly && (
            <button disabled={busy} onClick={() => act('retry')}>
              重试
            </button>
          )}
        </div>
      )}
      {data && (
        <div className="rp-tools">
          <div className="rp-tabs">
            {[...Object.keys(docs), ...(data.nodes ? ['outline'] : [])].map((k) => (
              <button key={k} aria-pressed={tab === k} onClick={() => select(k)}>
                {labels[k]}
              </button>
            ))}
          </div>
          {data.history.length > 0 && (
            <select
              aria-label="报告版本"
              value={history}
              onChange={(e) => {
                view(e.target.value)
                setData(null)
              }}
            >
              <option value="">当前版本</option>
              {data.history.map((x) => (
                <option key={x.id} value={x.id}>
                  {new Date(x.updated).toLocaleString()}
                </option>
              ))}
            </select>
          )}
          {docs[tab] && (
            <>
              <button disabled={exporting} onClick={() => download('docx')}>
                下载 Word
              </button>
              <button disabled={exporting} onClick={() => download('md')}>
                下载 Markdown
              </button>
            </>
          )}
          {!readOnly && !history && ready && (
            <button
              className="primary"
              disabled={busy || !docs.requirements || !docs.scoring || data.revision !== t.revision}
              onClick={() => act('generateOutline')}
            >
              生成技术标目录
              <ArrowRight size={16} />
            </button>
          )}
        </div>
      )}
      {data && t.state === 'running' && (
        <div className="rp-busy" role="status">
          <Spinner />
          {outlineRunning
            ? '正在生成技术标目录'
            : !docs.requirements
              ? '正在生成采购要求'
              : !docs.scoring
                ? '正在生成评分标准'
                : '正在完成分析'}
        </div>
      )}
      {loadError ? (
        <div className="rp-alert" role="alert">
          {loadError}
          <button onClick={() => reload((r) => r + 1)}>重新加载</button>
        </div>
      ) : (
        !data &&
        (available || t.state === 'running') && (
          <Processing
            label={available ? '正在加载报告' : '正在分析招标文件' + (t.progress ? ' · ' + t.progress : '')}
          />
        )
      )}
      {data && (
        <div className="rp-scroll" key={tab + history}>
          {tab === 'outline' ? (
            <Outline
              nodes={data.complianceOutline?.nodes || data.nodes}
              coverage={data.complianceOutline?.coverageSummary}
              records={[...data.draft.requirements, ...data.draft.factors]}
              inspect={(r) => inspect(r.refs)}
              showRaw={(ref) => inspect([ref])}
            />
          ) : (
            <Report blocks={docs[tab]} source={inspect} />
          )}
        </div>
      )}
      {source && (
        <Modal title="招标文件原文" close={() => show(null)} wide>
          <div className="rp-original">
            {source.map((r) => (
              <section key={r.id}>
                <strong>
                  {[r.path, r.page && '第 ' + r.page + ' 页', r.id].filter(Boolean).join(' · ')}
                </strong>
                <p>{r.raw || r.text}</p>
              </section>
            ))}
          </div>
        </Modal>
      )}
    </>
  )
}
