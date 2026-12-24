import React, { useEffect, useState } from 'react'
import {
  FileSearch,
  Network,
  ListChecks,
  PenLine,
  ClipboardCheck,
  X,
  LoaderCircle,
  Play,
  Copy,
  Check,
} from 'lucide-react'
export const stages = ['analyze', 'outline', 'review', 'write', 'assess']
export const labels = {
  analyze: '招标分析',
  outline: '目录生成',
  review: '目录评审',
  write: '正文生成',
  assess: '标书评估',
  e2e: '端到端测评',
}
export const icons = [FileSearch, Network, ListChecks, PenLine, ClipboardCheck]
export const stateNames = {
  queued: '排队中',
  checkpoint: '断点已保存',
  done: '已完成',
  running: '运行中',
  paused: '等待继续',
  ready: '待运行',
  failed: '运行中断',
  blocked: '待修正',
}
export const fmt = (s) =>
  new Date(s).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
export const pretty = (x) => JSON.stringify(x, null, 2)
export const short = (id) => id?.slice(0, 8)
export async function api(path, body) {
  const response = await fetch(
    '/api/' + path,
    body === undefined
      ? {}
      : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
  )
  const data = await response.json()
  if (!response.ok) throw Error(data.error || '请求失败')
  return data
}
export async function poll(t, progress) {
  while (t.status === 'running') {
    await new Promise((ok) => setTimeout(ok, 850))
    t = t.advance ? await api('tasks/' + t.id + '/advance', {}) : await api('tasks/' + t.id)
    if (progress) await progress()
  }
  if (t.status === 'failed') throw Error(t.error)
  return t.resultId
}
export const Spinner = () => <LoaderCircle className="spin" size={16} />
export function Modal({ title, close, wide, children }) {
  useEffect(() => {
    const esc = (e) => {
      if (e.key === 'Escape') close()
    }
    document.addEventListener('keydown', esc)
    return () => document.removeEventListener('keydown', esc)
  }, [close])
  return (
    <div
      className="back"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div role="dialog" aria-label={title} className={'modal ' + (wide ? 'wide' : '')}>
        <div className="between modalHead">
          <h3>{title}</h3>
          <button aria-label="关闭" className="icon" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}
export function Json({ value, title = '查看 JSON', open = false }) {
  const [copied, set] = useState(false)
  if (!value) return null
  return (
    <details open={open}>
      <summary>{title}</summary>
      <div className="json">
        <button
          className="icon"
          aria-label="复制 JSON"
          onClick={() =>
            navigator.clipboard.writeText(pretty(value)).then(() => {
              set(true)
              setTimeout(() => set(false), 1400)
            })
          }
        >
          {copied ? <Check /> : <Copy />}
        </button>
        <pre>{pretty(value)}</pre>
      </div>
    </details>
  )
}
export function Provider({ meta, c, change, stage, compact = false }) {
  const online = c.provider !== 'offline'
  return (
    <div className="stack smallgap">
      <div className="flex controls">
        <label>
          推理方式
          <select
            value={c.provider}
            onChange={(e) =>
              change({
                ...c,
                provider: e.target.value,
                model: c.model === 'rules-v1' ? meta.modelDefault : c.model,
                prompt: '',
              })
            }
          >
            <option value="offline">离线规则 · 仅验证流程</option>
            <option value="anthropic" disabled={!meta.availability.anthropic}>
              Anthropic 兼容
            </option>
            <option value="openai" disabled={!meta.availability.openai}>
              OpenAI 兼容
            </option>
          </select>
        </label>
        {online && (
          <label>
            模型名称
            <input value={c.model} onChange={(e) => change({ ...c, model: e.target.value })} />
          </label>
        )}
      </div>
      {online && <small>将通过已配置的模型网关发送运行所需的材料。</small>}
      {!compact && online && (
        <>
          <label>
            补充 Prompt
            {c.template && <small>沿用历史版本基础提示词</small>}
            <textarea
              rows={3}
              placeholder="保留原输出格式，补充本次实验的策略或约束"
              value={c.prompt || ''}
              onChange={(e) => change({ ...c, prompt: e.target.value })}
            />
          </label>
          {meta.prompts[stage] && (
            <details>
              <summary>基础 Prompt</summary>
              <p>{c.template || meta.prompts[stage]}</p>
            </details>
          )}
        </>
      )}
    </div>
  )
}
export const config = (meta, c) => ({
  model: c?.model || meta.modelDefault,
  provider: c?.provider || 'offline',
  prompt: c?.prompt || '',
  ...(c?.template ? { template: c.template } : {}),
  ...(c?.temperature != null ? { temperature: c.temperature } : {}),
})
export const Tags = ({ list, onSelect }) => (
  <div className="flex wrap refs">
    {list?.map((id) => (
      <button
        className="ref"
        onClick={(e) => {
          e.stopPropagation()
          onSelect(id)
        }}
        key={id}
      >
        {id}
      </button>
    ))}
  </div>
)
export const Status = ({ status }) => (
  <span className={'status ' + status}>
    <i />
    {stateNames[status]}
  </span>
)
export function StageSelect({ value, change, all = false }) {
  return (
    <select aria-label="选择 Agent" value={value} onChange={(e) => change(e.target.value)}>
      {[...stages, ...(all ? ['e2e'] : [])].map((id) => (
        <option key={id} value={id}>
          {labels[id]}
          {id === 'e2e' ? '' : ' Agent'}
        </option>
      ))}
    </select>
  )
}
export function Save({ disabled, busy, children = '开始运行', click, secondary = false }) {
  return (
    <button disabled={busy || disabled} className={secondary ? '' : 'primary'} onClick={click}>
      {busy ? <Spinner /> : <Play size={15} />} {busy ? '运行中…' : children}
    </button>
  )
}
export function Version({ v, rerun, restore, close }) {
  const diff = v.previous || null
  const [old, setOld] = useState(null),
    [compare, setCompare] = useState(false)
  useEffect(() => {
    if (diff) api('versions/' + diff).then(setOld)
  }, [diff])
  return (
    <Modal
      wide
      title={labels[v.stage] + ' · ' + (v.project ? '版本 ' + v.version : '独立运行')}
      close={close}
    >
      <div className="stack">
        <div className="between wrap">
          <div>
            <b>{v.config.model}</b> · {fmt(v.started)} · {v.config.promptVersion}
          </div>
          <div className="flex wrap">
            <button onClick={() => rerun(v)}>载入调试</button>
            {v.project && restore && <button onClick={() => restore(v)}>恢复到此版本</button>}
          </div>
        </div>
        {v.feedback && <p className="notice">修改意见　{v.feedback}</p>}
        {old && <button onClick={() => setCompare(!compare)}>{compare ? '关闭对比' : '对比上一版本'}</button>}
        {old && compare ? (
          <div className="columns diff">
            {[old, v].map((r) => (
              <div key={r.id}>
                <b>
                  V{r.version} · {r.config.model}
                </b>
                <Json value={r.output} title="输出" open />
              </div>
            ))}
          </div>
        ) : (
          <Json value={v.output} title="业务结果" open />
        )}
      </div>
    </Modal>
  )
}
