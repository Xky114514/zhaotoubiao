import { TenderDesk } from './tender-desk'
import { Portfolio } from './portfolio'
import React, { useState, useEffect, useRef } from 'react'
import {
  ArrowUpRight,
  Plus,
  History,
  FileText,
  CloudUpload,
  Check,
  AlertCircle,
  LockKeyhole,
  ArrowRight,
  FileCheck2,
  RotateCw,
  KeyRound,
} from 'lucide-react'
import { Modal, Spinner, fmt, stages } from './common'
import './customer.css'
import example from '../samples/delivery.md?raw'
function Brand() {
  return (
    <div className="customer-brand">
      <img src="/mark.svg" width="34" height="34" />
      标研工坊
    </div>
  )
}
function Art() {
  return (
    <svg viewBox="0 0 360 162" aria-hidden="true" className="heroart">
      <defs>
        <linearGradient id="green" x2=".8" y2="1">
          <stop stopColor="#39aa88" />
          <stop offset="1" stopColor="#08654f" />
        </linearGradient>
        <linearGradient id="paper" x2="1" y2="1">
          <stop stopColor="white" />
          <stop offset="1" stopColor="#f5fbf9" />
        </linearGradient>
        <filter id="shadow" x="-60%" width="220%" y="-60%" height="240%">
          <feDropShadow dx="0" dy="8" stdDeviation="7" floodColor="#164939" floodOpacity=".13" />
        </filter>
      </defs>
      <g fill="none" stroke="#94cbb8" strokeWidth="1" strokeDasharray="4 5">
        <path d="M20 102 C -10 48 118 73 149 90 S348 128 342 64 C336 20 271 38 256 57" />
        <path d="M55 120 C99 152 302 130 287 68" />
      </g>
      <g fill="#b2decf">
        <circle cx="77" cy="70" r="4" />
        <circle cx="287" cy="111" r="4" />
        <circle cx="324" cy="40" r="3" />
      </g>
      <g transform="rotate(-16 160 85)" filter="url(#shadow)">
        <rect x="102" y="28" width="88" height="109" rx="9" fill="#e3f4ee" stroke="#a2d5c2" />
        <path
          d="M115 49h40m-40 10h55m-55 10h55m-55 10h55"
          stroke="#8dbdaa"
          strokeWidth="3"
          strokeLinecap="round"
        />
      </g>
      <g transform="rotate(14 207 83)" filter="url(#shadow)">
        <rect x="170" y="22" width="88" height="110" rx="9" fill="url(#green)" />
        <path d="M227 38h18m-18 8h18m-18 8h18" stroke="#c1edde" strokeWidth="2" strokeLinecap="round" />
      </g>
      <g transform="rotate(-3 178 80)" filter="url(#shadow)">
        <path
          d="M140 12H209L231 34V129Q231 139 221 139H140Q130 139 130 129V22Q130 12 140 12"
          fill="url(#paper)"
          stroke="#b2d8cb"
        />
        <path d="M208 12V28Q208 35 215 35H231" fill="#d1ebe2" />
        <rect x="145" y="32" width="25" height="6" rx="2" fill="#21816a" />
        <path
          d="M146 53H213M146 63H213M146 73H193M146 104H175M146 114H190"
          stroke="#b1cec4"
          strokeWidth="4"
          strokeLinecap="round"
        />
        <path d="M146 90H182" stroke="#298568" strokeWidth="5" strokeLinecap="round" />
      </g>
      <circle
        cx="227"
        cy="114"
        r="23"
        fill="url(#green)"
        stroke="#f7fcfa"
        strokeWidth="4"
        filter="url(#shadow)"
      />
      <path
        d="M218 114l6 6 13-14"
        stroke="white"
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
      <path
        d="M82 20q2 11 13 13-11 2-13 13-2-11-13-13 11-2 13-13M284 13q1 7 8 8-7 1-8 8-1-7-8-8 7-1 8-8"
        fill="#db9f35"
      />
    </svg>
  )
}
const hosted = import.meta.env.VITE_PREVIEW === '1'
const noLogin = hosted ? import.meta.env.VITE_PREVIEW_NO_LOGIN : import.meta.env.VITE_LOCAL_NO_LOGIN === '1'
const storage = 'tender-analysis-v1'
const steps = ['queued', ...stages]
const names = ['正在排队', '读标分析', '拟定目录', '审核目录']
async function request(data) {
  if (hosted && data.company) {
    if (data.action === 'status') data = { ...data, advance: true }
    if (data.content?.length > 3500000) {
      const upload = crypto.randomUUID()
      const { content, ...meta } = data
      const parts = Math.ceil(content.length / 3500000)
      for (let index = 0; index < parts; index++) {
        await send({
          action: 'filePart',
          company: data.company,
          upload,
          index,
          content: content.slice(index * 3500000, (index + 1) * 3500000),
        })
      }
      data = { ...meta, upload, parts }
    }
    if (data.action === 'downloadDocument') {
      const first = await send(data)
      let part = first,
        index = 0
      while (part.more) {
        part = await send({ ...data, index: ++index })
        first.content += part.content
      }
      return first
    }
  }
  return send(data)
}
async function send(data) {
  const token = !noLogin && sessionStorage.getItem('client-key')
  const r = await fetch('/v1/bids', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: JSON.stringify(data),
  })
  if (!r.ok) throw Error((await r.json().catch(() => ({}))).error || '服务暂时不可用，请稍后重试')
  return r.json()
}
export function AnalysisResult({ result }) {
  const { requirements, nodes } = result
  const lookup = new Map(requirements.map((r) => [r.id, r]))
  return (
    <div className="analysis-result">
      <h4>
        <FileCheck2 size={18} />
        投标目录 · {nodes.length} 项
      </h4>
      <p className="muted">共提取 {requirements.length} 条要求。展开目录项查看要求和原文摘录。</p>
      {nodes.map((n) => (
        <details key={n.id}>
          <summary>
            <b>
              {n.id}　{n.title}
            </b>
            　{n.requirements.length} 条要求
          </summary>
          {n.requirements.map((id) => {
            const r = lookup.get(id)
            return (
              <div key={id}>
                <small>
                  {r.kind} · 原文 {r.source}
                </small>
                <p>{r.text}</p>
                {r.quote !== r.text && <blockquote>{r.quote}</blockquote>}
              </div>
            )
          })}
        </details>
      ))}
    </div>
  )
}
export function Customer() {
  if (/^#task=[\da-f-]{36}$/i.test(location.hash)) return <LegacyCustomer />
  return <Portfolio request={request} noLogin={hosted || noLogin} />
}
function LegacyCustomer() {
  const linkedTask = useRef(hosted ? null : /^#task=([\da-f-]{36})$/i.exec(location.hash)?.[1])
  const [past, setPast] = useState(() => JSON.parse(localStorage.getItem(storage) || '[]'))
  const [bid, setBid] = useState(null),
    [id, pick] = useState(() => linkedTask.current || localStorage.getItem('current-analysis'))
  const [busy, setBusy] = useState(false),
    [error, fail] = useState(''),
    [modal, setModal] = useState(''),
    [drag, setDrag] = useState(false)
  const ref = useRef(null)
  const [credential, setCredential] = useState(() => sessionStorage.getItem('client-key'))
  const waiting = bid?.engine === 4 && !['queued', 'running'].includes(bid.status)
  const complete = bid?.status === 'done',
    halt = ['failed', 'blocked'].includes(bid?.status)
  function change(next) {
    if (linkedTask.current) {
      linkedTask.current = null
      window.history.replaceState(null, '', location.pathname + location.search)
    }
    fail('')
    setBid(null)
    pick(next)
    if (next) localStorage.setItem('current-analysis', next)
    else localStorage.removeItem('current-analysis')
    setModal('')
  }
  useEffect(() => {
    if (!id || waiting || complete || bid?.status === 'failed') return
    if (hosted && !noLogin && !credential) {
      setModal('key')
      return
    }
    let active = true,
      timer
    async function load() {
      try {
        const state = await request({ action: 'status', id, advance: hosted })
        if (active) {
          if (linkedTask.current === state.id && state.id === id) {
            linkedTask.current = null
            window.history.replaceState(null, '', location.pathname + location.search)
            localStorage.setItem('current-analysis', id)
            const next = [
              { id, filename: state.filename, time: Date.now() },
              ...past.filter((x) => x.id !== id),
            ].slice(0, 30)
            localStorage.setItem(storage, JSON.stringify(next))
            setPast(next)
          }
          setBid(state)
          fail('')
        }
      } catch (e) {
        if (active) fail(e.message)
      }
      if (active) timer = setTimeout(load, 2000)
    }
    load()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [id, waiting, complete, bid?.status === 'failed', credential])
  async function upload(f) {
    setDrag(false)
    if (!f || busy) return
    if (hosted && !noLogin && !credential) {
      setModal('key')
      fail('请先填写客户凭证，再选择文件上传。')
      return
    }
    setBusy(true)
    fail('')
    try {
      if (!/\.md$/i.test(f.name) || f.size > 4e6) throw Error('请选择不超过 100 万字符的 .md 文件')
      const buffer = await f.arrayBuffer()
      const markdown = new TextDecoder('utf-8', { fatal: true }).decode(buffer)
      if (!markdown.trim() || markdown.length > 1e6) throw Error('文件内容为空或超过 100 万字符')
      const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buffer))).join('-')
      const saved = JSON.parse(localStorage.getItem('analysis-submit') || '{}')
      const key = saved.digest === digest ? saved.key : crypto.randomUUID()
      localStorage.setItem('analysis-submit', JSON.stringify({ digest, key }))
      const data = await request({ action: 'submit', scope: 'document', filename: f.name, markdown, key })
      localStorage.removeItem('analysis-submit')
      const next = [
        { id: data.id, filename: f.name, time: Date.now() },
        ...past.filter((x) => x.id !== data.id),
      ].slice(0, 30)
      localStorage.setItem(storage, JSON.stringify(next))
      setPast(next)
      change(data.id)
      setBid(data)
    } catch (e) {
      fail(e instanceof TypeError ? '无法读取文件或连接服务，请确认文件编码为 UTF-8 后重试。' : e.message)
    } finally {
      setBusy(false)
    }
  }
  async function retry() {
    setBusy(true)
    fail('')
    try {
      setBid(await request({ action: 'retry', id }))
    } catch (e) {
      fail(e.message)
    } finally {
      setBusy(false)
    }
  }
  const current = steps.indexOf(bid?.stage)
  const desk = bid?.engine === 4
  const [dirty, markDirty] = useState(false)
  function leave(next) {
    if (dirty && !window.confirm('离开将丢失未保存的修改，确定离开？')) return
    markDirty(false)
    change(next)
  }
  return (
    <div className={desk ? 'customer customer-desk' : 'customer customer-start'}>
      <div className="customer-top">
        <Brand />
        {desk && (
          <div className="customer-file">
            <FileText size={16} />
            <span title={bid.filename}>{bid.filename}</span>
            {bid.offline && <em>离线演示</em>}
          </div>
        )}
        <div className="flex customer-tools">
          {id && (
            <button className="plain" disabled={busy} onClick={() => leave(null)}>
              <Plus />
              新任务
            </button>
          )}
          {!noLogin && (
            <button
              className="plain"
              title="客户凭证"
              aria-label="客户凭证"
              disabled={dirty}
              onClick={() => setModal('key')}
            >
              <KeyRound />
              {hosted && !id && '客户凭证'}
            </button>
          )}
          <button onClick={() => setModal('history')}>
            <History />
            历史任务
          </button>
        </div>
      </div>
      <div className={bid?.engine === 4 ? 'desk-wrap' : 'conversation ' + (id ? 'hasjob' : '')}>
        {!id ? (
          <>
            <Art />
            <h1>上传招标文件</h1>
            <p className="intro">查看采购要求和评分标准，按需生成技术标目录。</p>
            <div
              className={'dropbox ' + (drag ? 'hover' : '')}
              onDragOver={(e) => {
                e.preventDefault()
                setDrag(true)
              }}
              onDragLeave={() => setDrag(false)}
              onDrop={(e) => {
                e.preventDefault()
                if (e.dataTransfer.files.length !== 1) fail('每次仅支持一个 Markdown 文件')
                else upload(e.dataTransfer.files[0])
              }}
              onClick={() => ref.current.click()}
            >
              <div className="drop-inner">
                <span className="cloud">
                  <CloudUpload />
                </span>
                <div>
                  <strong>将招标文件拖到这里</strong>
                  <small>支持单个 Markdown（.md）文件，最多 100 万字符</small>
                </div>
                <input
                  ref={ref}
                  type="file"
                  onClick={(e) => e.stopPropagation()}
                  hidden
                  accept=".md"
                  disabled={busy}
                  onChange={(e) => {
                    upload(e.target.files[0])
                    e.target.value = ''
                  }}
                />
                <button className="primary" disabled={busy}>
                  {busy ? <Spinner /> : <Plus />}
                  {busy ? '上传中' : '选择文件'}
                </button>
              </div>
            </div>
            <button
              disabled={busy}
              className="text sample"
              onClick={() => upload(new File([example], '学校食材配送示例.md', { type: 'text/markdown' }))}
            >
              <FileText />
              试用示例文件
              <ArrowUpRight />
            </button>
            <div className="customer-note">
              <LockKeyhole size={14} />
              {hosted && !noLogin ? '首次上传请先填写客户凭证。' : ''}
              模型模式会将必要材料发送至配置的网关。
            </div>
          </>
        ) : bid?.engine === 4 ? (
          <TenderDesk onDirty={markDirty} key={id} bid={bid} request={request} update={setBid} />
        ) : (
          <>
            <div className="client-file">
              <FileText />
              {bid?.filename || '正在读取任务'}
            </div>
            <div className="assistant-bubble">
              <img src="/mark.svg" width="32" height="32" />
              <div className="answer">
                <h3>
                  {!bid
                    ? '正在恢复进度'
                    : complete
                      ? '分析完成，目录评审通过'
                      : halt
                        ? '本次分析尚未完成'
                        : names[current] || '正在处理'}
                </h3>
                <small>任务编号　{id}</small>
                {bid?.offline && <p className="amber">离线演示，仅供流程验证</p>}
                {bid && (
                  <div className="progress-steps">
                    {names.slice(1).map((label, i) => (
                      <div
                        key={label}
                        className={
                          complete || i + 1 < current ? 'step-done' : i + 1 === current ? 'step-live' : ''
                        }
                      >
                        <span>
                          {complete || i + 1 < current ? (
                            <Check size={13} />
                          ) : i + 1 === current && !halt ? (
                            <Spinner />
                          ) : (
                            i + 1
                          )}
                        </span>
                        {label}
                      </div>
                    ))}
                  </div>
                )}
                {complete ? (
                  <AnalysisResult result={bid.result} />
                ) : halt ? (
                  <>
                    <p>{bid.error}</p>
                    {bid.status === 'failed' && (
                      <button onClick={retry} disabled={busy}>
                        <RotateCw />
                        从断点重试
                      </button>
                    )}
                  </>
                ) : (
                  <p className="muted">
                    {hosted
                      ? '请保持页面打开。关闭后可从历史任务继续分析。'
                      : '可离开此页面，稍后在历史任务中查看结果。'}
                  </p>
                )}
              </div>
            </div>
          </>
        )}
        {error && (
          <p className="customer-error">
            <AlertCircle size={16} />
            {error}
          </p>
        )}
      </div>
      {!desk && <div className="customer-foot">标研工坊　招标分析助手</div>}
      {modal === 'history' && (
        <Modal title="历史任务" close={() => setModal('')}>
          <div className="stack smallgap">
            {!past.length && <p className="muted">当前浏览器还没有分析记录。</p>}
            {past.map((x) => (
              <button className="between" key={x.id} onClick={() => leave(x.id)}>
                {x.filename}
                <small>{fmt(x.time)}</small>
              </button>
            ))}
          </div>
        </Modal>
      )}
      {!noLogin && modal === 'key' && (
        <Modal title="客户访问凭证" close={() => setModal('')}>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault()
              const token = e.currentTarget.elements.token.value.trim()
              sessionStorage.setItem('client-key', token)
              if (hosted) {
                setCredential(token)
                fail('')
                setModal('')
                return
              }
              localStorage.removeItem(storage)
              localStorage.removeItem('analysis-submit')
              setPast([])
              change(null)
            }}
          >
            <label>
              {hosted
                ? '请输入管理员提供的客户凭证，凭证仅在本次浏览器会话使用。'
                : '本机演示可留空，凭证仅在本次浏览器会话使用。'}
              <input
                type="password"
                pattern={hosted ? '[^ ]+' : undefined}
                required={hosted}
                name="token"
                autoComplete="off"
              />
            </label>
            <button className="primary">应用</button>
          </form>
        </Modal>
      )}
    </div>
  )
}
export function Login() {
  const [error, setError] = useState('')
  return (
    <div className="customer login">
      <form
        className="card padded stack"
        onSubmit={async (e) => {
          e.preventDefault()
          const key = e.currentTarget.elements.key.value.trim()
          const res = await fetch(import.meta.env.VITE_PREVIEW === '1' ? '/api/session' : '/admin/session', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ key }),
          })
          if (res.ok) location.reload()
          else setError('密钥无效，请核对后重试')
        }}
      >
        <Brand />
        <h1>研发管理后台</h1>
        <label>
          管理员密钥
          <input name="key" type="password" required autoFocus placeholder="请输入管理员密钥" />
        </label>
        <small>
          {import.meta.env.VITE_PREVIEW === '1'
            ? '请使用云端工作区管理员密钥。'
            : '默认密钥保存在项目的 .local/admin.key 文件中。自定义部署请使用管理员配置的密钥。'}
        </small>
        {error && <p className="amber">{error}</p>}
        <button className="primary">
          进入工作空间
          <ArrowRight />
        </button>
        <a href="/" className="brand">
          返回客户入口
        </a>
      </form>
    </div>
  )
}
