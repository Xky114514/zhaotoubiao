import React, { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Building2,
  Check,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CircleHelp,
  CircleX,
  Compass,
  FileText,
  FolderOpen,
  KeyRound,
  MapPin,
  Star,
  Upload,
  Award,
  CalendarDays,
  RefreshCw,
  BadgeCheck,
  BookOpen,
  Download,
} from 'lucide-react'
import { Modal, Spinner } from './common'
import { TenderDesk } from './tender-desk'
import './portfolio.css'

const states = {
  pass: ['适合', CircleCheck],
  pending: ['有条件适合', CircleHelp],
  fail: ['不适合', CircleX],
}
const taskLabel = {
  queued: '排队中',
  running: '分析中',
  paused: '已暂停',
  confirm: '待生成目录',
  pending: '待确认',
  done: '目录已生成',
  failed: '分析中断',
  blocked: '待复核',
}
const order = { pass: 0, pending: 1, fail: 2 }
const active = (b) => b && ['queued', 'running'].includes(b.status)
const clock = (ts) =>
  new Date(ts).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
const lastCompany = 'bid-company-v1'
function Decision({ state }) {
  const [text, Icon] = states[state]
  return (
    <span className={'pf-decision ' + state}>
      <Icon />
      {text}
    </span>
  )
}
function Source({ item }) {
  return item.url ? (
    <a href={item.url} target="_blank" rel="noreferrer">
      公告来源
      <ArrowUpRight />
    </a>
  ) : null
}
function StarButton({ item, star, busy }) {
  const label = (item.star ? '取消收藏' : '收藏') + item.facts.title
  return (
    <button
      className="pf-star"
      disabled={busy}
      title={item.star ? '取消收藏' : '收藏'}
      aria-label={label}
      aria-pressed={item.star}
      onClick={() => star(item)}
    >
      <Star fill={item.star ? 'currentColor' : 'none'} />
    </button>
  )
}
function NoticeList({ items, selected, choose, ...props }) {
  return (
    <div className="pf-list" aria-label="推荐项目">
      {items.map((x) => (
        <div key={x.id} className={'pf-row' + (x.id === selected ? ' chosen' : '')}>
          <button className="pf-pick" aria-pressed={x.id === selected} onClick={() => choose(x.id)}>
            <Decision state={x.fit.state} />
            <strong>{x.facts.title}</strong>
            <span className="pf-sub">
              <span>{x.facts.place || '地区待核实'}</span>
              <i />
              {x.facts.budget || '预算待核实'}
              {x.partial && (
                <>
                  <i />
                  仅公告
                </>
              )}
            </span>
          </button>
          <StarButton item={x} {...props} />
        </div>
      ))}
    </div>
  )
}

function NoticeDetail({ item, task, open, read, busy, star, upload, back }) {
  const { facts: f, fit } = item
  const Icon = states[fit.state][1]
  return (
    <article className="pf-detail" key={item.ref}>
      <div className="pf-mobile">
        <button onClick={back}>
          <ArrowLeft />
          全部推荐
        </button>
        <StarButton {...{ item, star, busy }} />
      </div>
      <div className="pf-title">
        <h2>{f.title}</h2>
        <button className="pf-light" onClick={() => read(item)} disabled={busy}>
          <FileText />
          {item.partial ? '公告摘要' : '招标原文'}
        </button>
      </div>
      <div className="pf-meta">
        <span>
          <MapPin />
          {f.place || '地区待核实'}
        </span>
        <span>预算 {f.budget || '待核实'}</span>
        <span>
          <CalendarDays />
          {f.deadline || '截止时间待核实'}
          {f.deadline && ' 截止'}
        </span>
      </div>
      <div className={'pf-result ' + fit.state}>
        <Icon />
        <div>
          <strong>
            {states[fit.state][0]}
            {fit.state === 'pending' ? ' · 待核实' : ''}
          </strong>
          <p>{fit.reason}</p>
        </div>
        {task ? (
          <button className="pf-cta" onClick={() => open(item, task)}>
            查看进度
            <ArrowRight />
          </button>
        ) : item.expired ? (
          <span>已截止</span>
        ) : item.partial ? (
          <button className="pf-cta" onClick={() => upload(item)} disabled={busy}>
            补充正文
            <Upload />
          </button>
        ) : (
          fit.state !== 'fail' && (
            <button className="pf-cta" onClick={() => open(item)} disabled={busy}>
              启动做标
              <ArrowRight />
            </button>
          )
        )}
      </div>
      <h3>适配依据</h3>
      <div className="pf-checks">
        {fit.checks.map(({ label, state, text, quote }, i) => {
          const Mark = states[state][1]
          const row = (
            <>
              <Mark className={state} />
              <b>{label}</b>
              <span>{text}</span>
            </>
          )
          return quote ? (
            <details key={i}>
              <summary>
                {row}
                <ChevronDown />
              </summary>
              <blockquote>{quote}</blockquote>
            </details>
          ) : (
            <div className="pf-check" key={i}>
              {row}
            </div>
          )
        })}
      </div>
      <h3>拆标摘要</h3>
      <dl>
        <dt>采购品类</dt>
        <dd>{f.categories.join('、') || '待核实'}</dd>
        <dt>资格门槛</dt>
        <dd>{f.gates.join(' ') || '未提取到明确条款，待核实'}</dd>
        <dt>评分重点</dt>
        <dd>{f.scoring.join('、') || '待补充评分标准'}</dd>
      </dl>
      <Source item={item} />
    </article>
  )
}

function CompanyForm({ data, submit, busy, sync, imported, upload }) {
  const fields = imported?.fields || {}
  const p = { ...data.profile, ...fields },
    r = { ...data.profile.resources, ...fields }
  function save(e) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const fields = {}
    for (const [k, v] of form) {
      const original = ['refrigeratedVehicles', 'chilled', 'warehouseAreaSqm'].includes(k)
        ? data.profile.resources[k]
        : data.profile[k]
      const prev =
        typeof original === 'boolean'
          ? original
            ? 'yes'
            : 'no'
          : Array.isArray(original)
            ? original.join('、')
            : String(original ?? '')
      if (prev === v) continue
      if (['categories', 'regions'].includes(k)) fields[k] = v.split(/[、,，\s]+/).filter(Boolean)
      else if (k === 'temperatureLog' || k === 'chilled') fields[k] = v === '' ? null : v === 'yes'
      else if (['refrigeratedVehicles', 'warehouseAreaSqm', 'registeredCapitalWan'].includes(k))
        fields[k] = v === '' ? null : Number(v)
      else fields[k] = v
    }
    submit(fields)
  }
  return (
    <form className="pf-profile" onSubmit={save}>
      <div className="pf-profile-head">
        <b>{p.companyName}</b>
        <span>{data.profileSource}</span>
        <button type="button" className="pf-light" onClick={upload} disabled={busy}>
          <Upload />
          上传企业材料
        </button>
        {data.company === 'business' && !imported && (
          <button type="button" className="pf-light" onClick={sync} disabled={busy}>
            <RefreshCw />
            同步资料
          </button>
        )}
      </div>
      {imported && (
        <p role="status" className="pf-import">
          《{imported.filename}》已存入知识库。
          {Object.keys(fields).length
            ? '已预填可识别的字段，请核对后保存。'
            : '未识别到可填写的字段，可手动补充。'}
        </p>
      )}
      <p>
        {p.qualifications?.join('、') || '资质待核实'}
        <br />
        已登记业绩 {p.performanceCount ?? 0} 项{' '}
        {data.profile.licenseExpiry && ' · 食品经营许可证有效期至 ' + data.profile.licenseExpiry}
      </p>
      <div className="pf-form-grid">
        {p.canFillLicense && (
          <label>
            食品经营许可证有效期
            <input type="date" name="licenseExpiry" defaultValue={p.licenseExpiry} />
          </label>
        )}
        <label>
          注册资本（万元）
          <input
            type="number"
            name="registeredCapitalWan"
            min="0"
            step="any"
            defaultValue={p.registeredCapitalWan}
          />
        </label>
        <label>
          仓库面积（㎡）
          <input type="number" name="warehouseAreaSqm" min="0" step="any" defaultValue={r.warehouseAreaSqm} />
        </label>
        <label>
          配送区域
          <input name="regions" placeholder="用顿号分隔" defaultValue={p.regions?.join('、')} />
        </label>
        <label>
          供应品类
          <input name="categories" placeholder="用顿号分隔" defaultValue={p.categories?.join('、')} />
        </label>
        <label>
          最早送达时间
          <input type="time" name="arrival" defaultValue={p.arrival} />
        </label>
        <label>
          冷藏车数量
          <input
            type="number"
            min="0"
            max="100000"
            name="refrigeratedVehicles"
            defaultValue={r.refrigeratedVehicles}
          />
        </label>
        {[
          ['chilled', '冷藏配送', r.chilled],
          ['temperatureLog', '随车温度记录', p.temperatureLog],
        ].map(([key, label, v]) => (
          <label key={key}>
            {label}
            <select name={key} defaultValue={v == null ? '' : v ? 'yes' : 'no'}>
              <option value="">待核实</option>
              <option value="yes">可以提供</option>
              <option value="no">无法提供</option>
            </select>
          </label>
        ))}
        <label>
          联系人
          <input name="contact" maxLength="80" defaultValue={p.contact} />
        </label>
        <label>
          联系偏好
          <input name="preference" maxLength="80" defaultValue={p.preference} />
        </label>
      </div>
      <button className="pf-cta" disabled={busy}>
        保存并更新推荐
      </button>
    </form>
  )
}

function Work({ data, busy, star, open, choose, upload, showTask, legacy }) {
  const waiting = data.items.filter(
    (x) => x.star && !data.tasks.some((t) => t.id === x.id && t.ref === x.ref),
  )
  return (
    <div className="pf-work">
      <section>
        <div className="pf-title">
          <h2>做标项目</h2>
          <button className="pf-light" onClick={() => upload()}>
            <Upload />
            上传标书
          </button>
        </div>
        {data.tasks.map((t) => (
          <div className="pf-project" key={t.bid}>
            <FileText />
            <div>
              <strong>{t.title}</strong>
              <p>
                {taskLabel[t.status] || t.status} · {clock(t.updated)} 更新
              </p>
            </div>
            <button onClick={() => showTask(t.bid)}>
              进入项目
              <ChevronRight />
            </button>
          </div>
        ))}
        {waiting.map((x) => (
          <div className="pf-project" key={x.id}>
            <StarButton {...{ item: x, star, busy }} />
            <div>
              <strong>{x.facts.title}</strong>
              <p>{x.expired ? '已截止' : x.fit.reason}</p>
            </div>
            {!x.expired && !x.partial && x.fit.state !== 'fail' ? (
              <button className="pf-cta" onClick={() => open(x)} disabled={busy}>
                启动做标
                <ArrowRight />
              </button>
            ) : (
              <button onClick={() => choose(x.id)}>
                查看判定
                <ChevronRight />
              </button>
            )}
          </div>
        ))}
        {!waiting.length && !data.tasks.length && (
          <div className="pf-empty">
            <FolderOpen />
            <h3>还没有做标项目</h3>
            <p>在推荐中收藏项目，或直接启动做标。</p>
            <button onClick={() => choose()}>
              查看推荐
              <ArrowRight />
            </button>
          </div>
        )}
        {legacy.length > 0 && (
          <details className="pf-legacy">
            <summary>原上传分析记录</summary>
            {legacy.map((t) => (
              <button key={t.id} onClick={() => showTask(t.id, true)}>
                {t.filename}
                <ChevronRight />
              </button>
            ))}
          </details>
        )}
      </section>
      <section>
        <h2>中标结果</h2>
        {!data.awards.length && <p>暂无结果</p>}
        {data.awards.map((x) => (
          <div className="pf-project" key={x.id}>
            <Award />
            <div>
              <strong>{x.facts.title}</strong>
              <p>
                中标单位　{x.award.winner}　{x.award.amount}
              </p>
              <p>
                {x.award.date} ·{' '}
                {x.award.url ? (
                  <a href={x.award.url} target="_blank" rel="noreferrer">
                    {x.award.source}
                    <ArrowUpRight />
                  </a>
                ) : (
                  x.award.source
                )}
              </p>
            </div>
            {x.award.winner === data.profile.companyName && (
              <span className="pf-win">
                <BadgeCheck />
                本企业中标
              </span>
            )}
          </div>
        ))}
      </section>
    </div>
  )
}

function Task({ task, request, back }) {
  const [bid, setBid] = useState(null),
    [error, fail] = useState('')
  const call = (payload) => request({ ...payload, company: task.company })
  useEffect(() => {
    if (bid && !active(bid)) return
    let live = true,
      timer
    async function tick() {
      try {
        const state = await call({ action: 'status', id: task.id })
        if (live) {
          setBid(state)
          fail('')
        }
        if (!active(state)) return
      } catch (e) {
        if (live) fail(e.message)
      }
      if (live) timer = setTimeout(tick, 1700)
    }
    tick()
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [bid?.status])
  return (
    <div className="customer customer-desk">
      <div className="customer-top">
        <button className="plain" onClick={back}>
          <ArrowLeft />
          做标与中标
        </button>
        <div className="customer-file">
          <FileText />
          <span>{bid?.filename}</span>
          {bid?.offline && <em>离线演示</em>}
        </div>
        <strong>{bid?.origin?.company}</strong>
      </div>
      {error && (
        <p role="alert" className="customer-error">
          {error}
        </p>
      )}
      <div className="desk-wrap">
        {bid ? <TenderDesk bid={bid} request={call} update={setBid} onDirty={() => {}} /> : <Spinner />}
      </div>
    </div>
  )
}

export function Portfolio({ request, noLogin }) {
  const [data, setData] = useState(null),
    [busy, lock] = useState(false),
    [error, fail] = useState('')
  const [menu, toggle] = useState(false),
    [modal, show] = useState(''),
    [text, setText] = useState('')
  const [task, setTask] = useState(null),
    [tab, setTab] = useState('feed'),
    [selected, select] = useState(''),
    [mobile, setMobile] = useState(false)
  const [legacy, setLegacy] = useState([])
  const [files, setFiles] = useState([]),
    [imported, setImported] = useState(null)
  const file = useRef(null),
    target = useRef(null),
    menuRef = useRef(null)
  const company = data?.company
  async function run(fn) {
    if (busy) return
    lock(true)
    fail('')
    toggle(false)
    try {
      await fn()
    } catch (e) {
      fail(e.message)
    } finally {
      lock(false)
    }
  }
  const update = (payload, after) =>
    run(async () => {
      const result = await request({ company, ...payload })
      setData(result)
      localStorage.setItem(lastCompany, result.company)
      after?.(result)
    })
  function switchCompany(key) {
    update({ action: 'board', company: key }, (res) => {
      setImported(null)
      setFiles([])
      if (item && res.items.some((x) => x.id === item.id && !x.expired)) {
        select(item.id)
      } else {
        select('')
        setMobile(false)
      }
      if (key === 'business' && (!res.profile.regions?.length || !res.profile.contact)) show('profile')
    })
  }
  useEffect(() => {
    const key = localStorage.getItem(lastCompany) || 'yue'
    switchCompany(key)
    const click = (e) => {
      if (!menuRef.current?.contains(e.target)) toggle(false)
    }
    const esc = (e) => {
      if (e.key === 'Escape') toggle(false)
    }
    document.addEventListener('pointerdown', click)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', click)
      document.removeEventListener('keydown', esc)
    }
  }, [])
  useEffect(() => {
    if (!data?.nextRun || busy || task || modal) return
    // Only read the published pool; the server owns scheduling and collection.
    const due = data.nextRun
    let live = true,
      timer
    async function refresh() {
      try {
        const fresh = await request({ action: 'board', company })
        if (!live) return
        if (fresh.at >= due || fresh.failed) {
          setData(fresh)
          return
        }
      } catch {
        /* Retry reading after a transient disconnect. */
      }
      if (live) timer = setTimeout(refresh, 30000)
    }
    timer = setTimeout(refresh, Math.max(0, due - Date.now() + 2000))
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [company, data?.nextRun, busy, task, modal])
  const polling = tab === 'work' && !task && !busy && data?.tasks.some(active)
  useEffect(() => {
    if (!polling) return
    let live = true
    const id = setInterval(
      () =>
        request({ action: 'board', company })
          .then((res) => {
            if (live) setData(res)
          })
          .catch(() => {}),
      3000,
    )
    return () => {
      live = false
      clearInterval(id)
    }
  }, [polling, company])
  useEffect(() => {
    if (tab !== 'work' || company !== 'yue' || !localStorage.getItem('tender-analysis-v1')) {
      setLegacy([])
      return
    }
    let live = true
    request({ action: 'history' })
      .then((list) => {
        if (live) setLegacy(list.filter((t) => t.engine === 4))
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [tab, company])
  function navigate(next) {
    setTab(next)
    setMobile(false)
    toggle(false)
    fail('')
  }
  function choose(id) {
    navigate('feed')
    select(id || '')
    setMobile(!!id)
  }
  function showTask(id, old = false) {
    setTask({ id, company: old ? undefined : company })
    navigate('work')
  }
  function open(item, existing) {
    if (existing) return showTask(existing.bid)
    run(async () => {
      const res = await request({ action: 'startBid', company, id: item.id, ref: item.ref })
      showTask(res.bid)
    })
  }
  function upload(item) {
    target.current = item
    file.current.accept = '.md,.txt,.docx,.pdf' + (item === 'company' ? ',.jpg,.jpeg,.png' : '')
    file.current.click()
  }
  function receive(e) {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    run(async () => {
      if (!f.size || f.size > 10 * 1024 * 1024) throw Error('文件为空或超过 10 MB')
      const content = await new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result.split(',')[1])
        reader.onerror = () => reject(Error('读取文件失败'))
        reader.readAsDataURL(f)
      })
      if (target.current === 'company') {
        const meta = await request({ action: 'uploadCompany', company, filename: f.name, content })
        setImported(meta)
        show('profile')
        return
      }
      const next = await request({
        action: 'uploadNotice',
        company,
        filename: f.name,
        content,
        id: target.current?.id,
      })
      setData(next)
      show('')
      choose(next.selected)
    })
  }
  function library() {
    run(async () => {
      setFiles(await request({ action: 'library', company }))
      show('library')
    })
  }
  function readEntry(entry, action) {
    run(async () => {
      const doc = await request({
        action: action === 'download' ? 'downloadDocument' : 'readDocument',
        company,
        id: entry.id,
      })
      if (action === 'download') {
        const a = document.createElement('a')
        a.href = URL.createObjectURL(new Blob([Uint8Array.from(atob(doc.content), (c) => c.charCodeAt(0))]))
        a.download = doc.filename
        a.click()
        setTimeout(() => URL.revokeObjectURL(a.href), 2000)
      } else if (action === 'apply') {
        setImported(doc)
        show('profile')
      } else {
        setText(doc.text)
        show('libraryText')
      }
    })
  }
  function read(item) {
    run(async () => {
      const res = await request({ action: 'noticeText', company, id: item.id, ref: item.ref })
      setText(res.markdown)
      show('source')
    })
  }
  function star(x) {
    update({ action: 'star', id: x.id, star: !x.star })
  }
  const items = (data?.items || [])
    .filter((x) => !x.expired)
    .sort((a, b) => order[a.fit.state] - order[b.fit.state])
  const item = data?.items.find((x) => x.id === selected) || items[0]
  if (task)
    return (
      <Task
        key={task.id}
        task={task}
        request={request}
        back={() => {
          setTask(null)
          update({ action: 'board' })
        }}
      />
    )
  const feed = tab === 'feed'
  const props = { busy, star, choose, upload, open }
  return (
    <div className="pf">
      <header className="pf-head">
        <div className="pf-bar">
          <div className="pf-brand">
            <img src="/mark.svg" width="32" height="32" alt="" />
            标研工坊
          </div>
          <nav aria-label="主导航">
            <button aria-current={feed ? 'page' : undefined} onClick={() => navigate('feed')}>
              <Compass />
              推荐与拆标
            </button>
            <button aria-current={!feed ? 'page' : undefined} onClick={() => navigate('work')}>
              <FolderOpen />
              做标与中标
            </button>
          </nav>
          <div className="pf-account" ref={menuRef}>
            <button className="pf-switch" onClick={() => toggle(!menu)} aria-expanded={menu} disabled={busy}>
              <Building2 />
              {data?.profile.companyName || '选择企业'}
              {company !== 'business' && <small>模拟</small>}
              <ChevronDown />
            </button>
            {menu && (
              <div className="pf-menu">
                {(data?.companies || [{ id: 'yue', name: '粤鲜供应链' }]).map((c) => (
                  <button key={c.id} onClick={() => switchCompany(c.id)}>
                    {c.name}
                    {company === c.id && <Check />}
                  </button>
                ))}
                {data && (
                  <button
                    onClick={() => {
                      toggle(false)
                      setImported(null)
                      show('profile')
                    }}
                  >
                    企业资料
                    <ChevronRight />
                  </button>
                )}
                {data && (
                  <button onClick={library}>
                    知识库
                    <BookOpen />
                  </button>
                )}
                {!noLogin && (
                  <button
                    onClick={() => {
                      toggle(false)
                      show('key')
                    }}
                  >
                    客户凭证
                    <KeyRound />
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </header>
      <main>
        <input type="file" ref={file} hidden onChange={receive} />
        {error && !modal && (
          <div className="pf-error" role="alert">
            {error}
            <button onClick={() => switchCompany(company || 'yue')}>重试</button>
            {!noLogin && <button onClick={() => show('key')}>客户凭证</button>}
          </div>
        )}
        {!data && !error && (
          <div className="pf-empty">
            <Spinner />
          </div>
        )}
        {data && (
          <>
            <div className="pf-caption">
              <h1>{feed ? '标讯推荐' : '做标与中标'}</h1>
              <span>
                {data.source === 'demo' ? '示例标讯' : '标讯库'}
                {data.at && ' · ' + clock(data.at) + ' 更新'}
              </span>
            </div>
            {data.failed && (
              <p className="pf-error" role="status">
                本次采集失败。{data.at ? '当前展示上次成功保存的标讯。' : '暂时没有可用的标讯。'}
              </p>
            )}
            {feed ? (
              <>
                {item ? (
                  <div className={'pf-layout' + (mobile ? ' pf-drill' : '')}>
                    <NoticeList {...props} items={items} selected={item.id} />
                    <NoticeDetail
                      {...props}
                      item={item}
                      task={data.tasks.find((t) => t.id === item.id && t.ref === item.ref)}
                      back={() => setMobile(false)}
                      read={read}
                    />
                  </div>
                ) : (
                  <div className="pf-empty">暂无可投标讯</div>
                )}
                <div className="pf-bottom">
                  <button className="pf-light" onClick={() => upload()} disabled={busy}>
                    <Upload />
                    手动上传标书
                  </button>
                </div>
              </>
            ) : (
              <Work {...props} data={data} showTask={showTask} legacy={legacy} />
            )}
          </>
        )}
      </main>
      {modal && (
        <Modal
          title={
            {
              profile: '企业资料',
              key: '客户访问凭证',
              source: '标讯原文',
              library: '知识库 · ' + data?.profile.companyName,
              libraryText: '文档正文',
            }[modal]
          }
          wide={['source', 'library', 'libraryText'].includes(modal)}
          close={() => {
            show('')
            fail('')
          }}
        >
          {modal === 'source' && <pre className="pf-raw">{text}</pre>}
          {modal === 'libraryText' && (
            <>
              <button className="pf-light" onClick={library}>
                <ArrowLeft />
                知识库
              </button>
              <pre className="pf-raw">{text}</pre>
            </>
          )}
          {modal === 'library' && (
            <div className="pf-library">
              <div>
                <button disabled={busy} onClick={() => upload('company')}>
                  <Upload />
                  上传企业材料
                </button>
                <button disabled={busy} onClick={() => upload()}>
                  <Upload />
                  上传招标文件
                </button>
              </div>
              <p>
                上传后自动保存原件。支持 PDF、DOCX、TXT 和 Markdown，企业材料也支持 JPG、PNG。每份最多 10 MB。
              </p>
              {!files.length && <div className="pf-empty">该企业还没有上传文档</div>}
              {files.map((x) => (
                <div key={x.id} className="pf-entry">
                  <div>
                    <strong>{x.filename}</strong>
                    <small>
                      {x.kind === 'company' ? '企业材料' : '招标文件'} · {clock(x.updated)}
                      {!x.readable && ' · 仅原件'}
                    </small>
                  </div>
                  {x.kind === 'company' ? (
                    <button disabled={busy} onClick={() => readEntry(x, 'apply')}>
                      补充画像
                    </button>
                  ) : (
                    data.items.some((t) => t.id === x.notice && t.ref === x.ref) && (
                      <button
                        onClick={() => {
                          show('')
                          choose(x.notice)
                        }}
                      >
                        查看拆标
                      </button>
                    )
                  )}
                  {x.readable && (
                    <button disabled={busy} onClick={() => readEntry(x, 'view')}>
                      查看正文
                    </button>
                  )}
                  <button disabled={busy} onClick={() => readEntry(x, 'download')}>
                    <Download />
                    原件
                  </button>
                </div>
              ))}
            </div>
          )}
          {modal === 'profile' && (
            <CompanyForm
              key={JSON.stringify([data.profile, imported])}
              data={data}
              imported={imported}
              upload={() => upload('company')}
              busy={busy}
              submit={(profile) => update({ action: 'saveProfile', profile }, () => show(''))}
              sync={() => update({ action: 'syncProfile' })}
            />
          )}
          {modal === 'key' && (
            <form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault()
                sessionStorage.setItem('client-key', e.currentTarget.elements.token.value.trim())
                location.reload()
              }}
            >
              <input name="token" placeholder="仅本次会话使用" type="password" />
              <button className="pf-cta">应用</button>
            </form>
          )}
          {busy && (
            <p role="status">
              <Spinner /> 正在处理
            </p>
          )}
          {error && (
            <p className="pf-error" role="alert">
              {error}
            </p>
          )}
        </Modal>
      )}
    </div>
  )
}
