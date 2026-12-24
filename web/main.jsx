import React, { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Plus,
  PanelsTopLeft,
  Boxes,
  BookOpen,
  FlaskConical,
  FileText,
  ChevronRight,
  PanelLeft,
  Monitor,
  X,
  SquareTerminal,
} from 'lucide-react'
import { api, poll, Version, Spinner } from './common'
import { Create, Bench } from './workbench'
import { Debug, Guide } from './lab'
import './style.css'
import { Customer, Login } from './customer'
import { Studio } from './studio'
import { ListFilter, Database, Settings, Layers, AlertTriangle, LogOut } from 'lucide-react'
import './studio.css'

const nav = [
  ['tasks', '任务中心', ListFilter],
  ['work', '生成工作台', PanelsTopLeft],
  ['debug', 'Agent 调试', Boxes],
  ['config', '模型与 Prompt', Layers],
  ['datasets', '数据集管理', Database],
  ['eval', '测评中心', FlaskConical],
  ['issues', '问题库', AlertTriangle],
  ['settings', '系统设置', Settings],
  ['guide', '接入说明', SquareTerminal],
]
function App() {
  const [page, setPage] = useState('tasks'),
    [query, setQuery] = useState({ text: '', state: '' }),
    [meta, setMeta] = useState(null),
    [projects, list] = useState([]),
    [p, setP] = useState(null),
    [error, alert] = useState(''),
    [busy, setBusy] = useState(false),
    [creating, create] = useState(false),
    [ver, setV] = useState(null),
    [debug, setD] = useState(null),
    [menu, toggle] = useState(false),
    [collapsed, collapse] = useState(false),
    [showNav, setNav] = useState(false)
  const navPage = page === 'detail' ? 'tasks' : page
  const select = async (id) => {
    const item = await api('projects/' + id)
    setP(item)
    localStorage.setItem('bid-project', id)
    return item
  }
  async function refresh(id) {
    const projects = await api('projects')
    list(projects)
    const key =
      projects.find((pr) => pr.id === (id || localStorage.getItem('bid-project')))?.id || projects[0]?.id
    if (key) return select(key)
  }
  useEffect(() => {
    Promise.all([
      api('meta').then(async (meta) => {
        if (!meta.hosted && !meta.role) meta.role = (await api('settings')).role
        setMeta(meta)
      }),
      refresh(),
    ]).catch((e) => alert(e.message))
  }, [])
  useEffect(() => {
    if (page === 'detail' || p?.status !== 'running' || busy) return
    const t = setInterval(() => select(p.id).catch((e) => alert(e.message)), 1500)
    return () => clearInterval(t)
  }, [p?.id, p?.status, busy, page])
  function navigate(id) {
    setPage(id)
    window.scrollTo(0, 0)
    toggle(false)
    alert('')
    if (id === 'debug') setD(null)
  }
  async function act(fn) {
    if (busy) return
    setBusy(true)
    alert('')
    try {
      await fn()
    } catch (e) {
      alert(e.message)
    } finally {
      setBusy(false)
    }
  }
  function openVersion(id) {
    act(async () => setV(await api('versions/' + id)))
  }
  function start(body) {
    act(async () => {
      try {
        const task = await api('projects/' + p.id + '/run', { ...body, basedOn: p.updated })
        await poll(task, () => select(p.id))
      } finally {
        await refresh(p.id)
      }
    })
  }
  function restore(v) {
    if (!window.confirm('将当前项目恢复至该版本。后续版本仍保留在运行记录中。')) return
    act(async () => {
      await api('projects/' + v.project + '/restore', { version: v.id })
      await refresh(v.project)
      setV(null)
      navigate('work')
    })
  }
  function rerun(v) {
    navigate('debug')
    setD(v)
    setV(null)
  }
  const changeProject = (id) =>
    act(async () => {
      await select(id)
      navigate('work')
    })
  const props = {
    p,
    meta,
    act,
    busy,
    navigate,
    openVersion,
    start,
    query,
    setQuery,
    rerun,
    refresh,
    go: (id, page = 'detail') =>
      act(async () => {
        await select(id)
        navigate(page)
      }),
  }
  if (error === '请登录管理后台') return <Login />
  if (!p || !meta)
    return (
      <div className="splash">
        {error || (
          <>
            <Spinner /> 正在载入工作区
          </>
        )}
      </div>
    )
  return (
    <div
      className={
        'shell ' +
        (menu ? 'menu ' : '') +
        ((page === 'detail' ? !showNav : collapsed) ? 'collapsed' : '') +
        (page === 'detail' ? ' trace-page' : '')
      }
    >
      {menu && <div className="shade" onClick={() => toggle(false)} />}
      <aside>
        <div className="logo">
          <img width="35" height="35" src="/mark.svg" />
          <div>
            标研工坊<small>BID STUDIO</small>
          </div>
        </div>
        <button
          disabled={busy}
          className="add"
          onClick={() => {
            create(true)
            toggle(false)
          }}
        >
          <Plus />
          新建项目
        </button>
        <div className="navLabel">工作空间</div>
        <nav>
          {nav
            .filter(([id]) => id !== 'guide' && (!meta.hosted || ['tasks', 'work', 'debug'].includes(id)))
            .map(([id, name, Icon]) => (
              <button
                key={id}
                disabled={busy}
                className={navPage === id ? 'on' : ''}
                onClick={() => navigate(id)}
              >
                <Icon />
                {name}
              </button>
            ))}
        </nav>
        <div className="divider" />
        <div className="navLabel">最近项目</div>
        <div className="recent">
          {projects.map((pr) => (
            <button
              title={pr.name}
              key={pr.id}
              className={pr.id === p.id ? 'current' : ''}
              onClick={() => changeProject(pr.id)}
              disabled={busy}
            >
              <FileText />
              <span>{pr.name}</span>
            </button>
          ))}
        </div>
        <footer>
          <button disabled={busy} onClick={() => navigate('guide')}>
            <SquareTerminal /> 接入说明
          </button>
          <div className="local">
            <span>
              <Monitor />
            </span>
            <div>
              <b>{meta.hosted ? 'Vercel 工作区' : '本地工作区'}</b>
              <small>{meta.hosted ? '私有云端存储' : 'SQLite · 本机存储'}</small>
            </div>
          </div>
        </footer>
      </aside>
      <main>
        <header className="between">
          <div className="flex">
            <button
              className="icon"
              aria-label="切换侧栏"
              onClick={() =>
                window.innerWidth < 960
                  ? toggle(!menu)
                  : page === 'detail'
                    ? setNav(!showNav)
                    : collapse(!collapsed)
              }
            >
              <PanelLeft />
            </button>
            <span className="vbar" />
            <span className="crumb">工作空间</span>
            <ChevronRight size={14} />
            <b>{nav.find((n) => n[0] === navPage)[1]}</b>
          </div>
          <div className="flex">
            <span className="gateway">
              <i />
              {meta.availability.anthropic || meta.availability.openai ? '网关已配置' : '离线模式'}
            </span>
            <span className="vbar" />
            <button className="plain" disabled={busy} onClick={() => navigate('guide')}>
              <BookOpen />
              使用指南
            </button>
            {(!meta.hosted || meta.login) && (
              <button
                className="icon"
                title="退出登录"
                onClick={async () => {
                  await fetch(meta.hosted ? '/api/session' : '/admin/session', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ logout: true }),
                  })
                  location.reload()
                }}
              >
                <LogOut />
              </button>
            )}
          </div>
        </header>
        <div className="container">
          {page === 'work' ? (
            <Bench {...props} key={p.id} />
          ) : page === 'debug' ? (
            <Debug {...props} key={debug?.id || 'new'} version={debug} />
          ) : page === 'guide' ? (
            <Guide />
          ) : (
            <Studio {...props} page={page} key={page + '-' + p.id} />
          )}
        </div>
      </main>
      {creating && (
        <Create
          meta={meta}
          busy={busy}
          close={() => create(false)}
          create={(body) =>
            act(async () => {
              const pr = await api('projects', body)
              await refresh(pr.id)
              create(false)
              navigate('work')
            })
          }
        />
      )}
      {ver && <Version v={ver} rerun={rerun} restore={restore} close={() => setV(null)} />}
      {error && (
        <div className="toast">
          <span>{error}</span>
          <button aria-label="关闭提示" onClick={() => alert('')} className="icon">
            <X />
          </button>
        </div>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')).render(
  location.pathname.startsWith('/admin') || import.meta.env.VITE_PREVIEW === '1' ? <App /> : <Customer />,
)
