import React, { useEffect, useState, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Plus,
  PanelsTopLeft,
  Boxes,
  HelpCircle,
  FlaskConical,
  ChevronRight,
  PanelLeft,
  Monitor,
  X,
  Search,
  ExternalLink,
  ListFilter,
  Database,
  Settings,
  Layers,
  AlertTriangle,
  LogOut,
  CheckCircle2,
} from 'lucide-react'
import { api, poll, Version, Spinner } from './common'
import { Create, Bench } from './workbench'
import { Debug, Guide, GuideModal } from './lab'
import './style.css'
import { Customer, Login } from './customer'
import { Studio } from './studio'
import './studio.css'

const navGroups = [
  {
    label: '运营监控',
    items: [
      ['tasks', '任务中心', ListFilter],
      ['work', '分析工作台', PanelsTopLeft],
    ],
  },
  {
    label: '研发调优',
    items: [
      ['config', '模型与 Prompt', Layers],
      ['debug', 'Agent 调试', Boxes],
    ],
  },
  {
    label: '质量闭环',
    items: [
      ['datasets', '数据集管理', Database],
      ['eval', '测评中心', FlaskConical],
      ['issues', '问题库', AlertTriangle],
    ],
  },
  {
    label: '系统治理',
    items: [['settings', '系统设置', Settings]],
  },
]
const navItems = navGroups.flatMap((g) => g.items.map(([id, name, Icon]) => ({ id, name, Icon, group: g.label })))

function App() {
  const [page, setPage] = useState('tasks'),
    [query, setQuery] = useState({ text: '', state: '', source: '', day: '', cost: '' }),
    [meta, setMeta] = useState(null),
    [projects, list] = useState([]),
    [p, setP] = useState(null),
    [toast, setToast] = useState(null),
    [fatal, setFatal] = useState(''),
    [busy, setBusy] = useState(false),
    [creating, create] = useState(false),
    [ver, setV] = useState(null),
    [debug, setD] = useState(null),
    [navCtx, setNavCtx] = useState({}),
    [showGuide, setShowGuide] = useState(false),
    [projFilter, setProjFilter] = useState(''),
    [menu, toggle] = useState(false),
    [collapsed, collapse] = useState(false),
    [showNav, setNav] = useState(false)
  const toastTimer = useRef(null)

  const notify = (text, type = 'ok') => {
    if (toastTimer.current) clearTimeout(toastTimer.current)
    if (!text) {
      setToast(null)
      return
    }
    setToast({ text, type })
    toastTimer.current = setTimeout(() => setToast(null), type === 'err' ? 6000 : 3200)
  }
  const alert = (text) => {
    if (text === '请登录管理后台') {
      setFatal(text)
      return
    }
    notify(text, 'err')
  }

  const navPage = page === 'detail' ? 'tasks' : page
  const currentNav = navItems.find((n) => n.id === navPage) || { group: '工作空间', name: '任务中心' }

  const select = async (id) => {
    const item = await api('projects/' + id)
    setP(item)
    localStorage.setItem('bid-project', id)
    return item
  }
  async function refresh(id) {
    const rows = await api('projects')
    list(rows)
    const key =
      rows.find((pr) => pr.id === (id || localStorage.getItem('bid-project')))?.id || rows[0]?.id
    if (key) return select(key)
  }
  useEffect(() => {
    Promise.all([
      api('meta').then(async (m) => {
        if (!m.hosted && !m.role) m.role = (await api('settings')).role
        setMeta({ ...m, prompts: { ...m.prompts, ...m.rolePrompts } })
      }),
      refresh(),
    ]).catch((e) => {
      if (e.message === '请登录管理后台') setFatal(e.message)
      else setFatal(e.message)
    })
  }, [])
  useEffect(() => {
    if (page === 'detail' || p?.status !== 'running' || busy) return
    const t = setInterval(() => select(p.id).catch((e) => alert(e.message)), 1500)
    return () => clearInterval(t)
  }, [p?.id, p?.status, busy, page])

  function navigate(id, ctx = {}) {
    setNavCtx(ctx)
    setPage(id)
    window.scrollTo(0, 0)
    toggle(false)
    if (id === 'debug' && !ctx.keepDebug) setD(null)
  }
  const goTo = (id, ctx = {}) => navigate(id, ctx)

  async function act(fn) {
    if (busy) return
    setBusy(true)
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
    act(async () => {
      await api('projects/' + v.project + '/restore', { version: v.id })
      await refresh(v.project)
      setV(null)
      notify('已恢复至所选版本')
      navigate('work')
    })
  }
  function rerun(v) {
    if (v.config?.engine === 4 && v.project && v.stage === 'analyze') {
      navigate('detail')
      setV(null)
      notify('请在执行链路中选择 A2 / A3 / 目录生成节点进行单步重放', 'err')
      return
    }
    setD(v)
    setV(null)
    navigate('debug', { keepDebug: true })
  }
  const changeProject = (id) =>
    act(async () => {
      await select(id)
      toggle(false)
      if (['tasks', 'detail'].includes(page)) navigate('work')
      else notify('已切换当前项目上下文')
    })

  const filteredProjects = projects.filter(
    (pr) => !projFilter.trim() || pr.name.toLowerCase().includes(projFilter.trim().toLowerCase()),
  )

  const props = {
    p,
    projects,
    meta,
    act,
    busy,
    navigate,
    goTo,
    navCtx,
    clearNavCtx: () => setNavCtx({}),
    notify,
    openVersion,
    openCreate: () => create(true),
    start,
    query,
    setQuery,
    rerun,
    refresh,
    select: (id) => act(() => select(id)),
    go: (id, targetPage = 'detail', ctx = {}) =>
      act(async () => {
        await select(id)
        navigate(targetPage, ctx)
      }),
  }

  if (fatal === '请登录管理后台') return <Login />
  if (!p || !meta)
    return (
      <div className="splash">
        {fatal || (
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
          <img width="32" height="32" src="/mark.svg" alt="" />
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
          <Plus size={16} />
          新建试验项目
        </button>

        {navGroups.map((group) => (
          <div className="nav-group" key={group.label}>
            <div className="navLabel">{group.label}</div>
            <nav>
              {group.items.map(([id, name, Icon]) => (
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
          </div>
        ))}

        <div className="divider" />
        <div className="proj-head">
          <div className="navLabel">项目目录</div>
          <small>{projects.length}</small>
        </div>
        {projects.length > 4 && (
          <div className="proj-search">
            <Search size={13} />
            <input
              aria-label="筛选项目"
              placeholder="筛选项目..."
              value={projFilter}
              onChange={(e) => setProjFilter(e.target.value)}
            />
          </div>
        )}
        <div className="recent">
          {filteredProjects.map((pr) => (
            <button
              title={pr.name}
              key={pr.id}
              className={pr.id === p.id ? 'current' : ''}
              onClick={() => changeProject(pr.id)}
              disabled={busy}
            >
              <span className={'pdot ' + (pr.status || '')} />
              <span>{pr.name}</span>
            </button>
          ))}
          {!filteredProjects.length && <small style={{ padding: '6px 10px' }}>无匹配项目</small>}
        </div>
        <footer>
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
            <span className="crumb">{currentNav.group}</span>
            <ChevronRight size={14} />
            <b>{currentNav.name}</b>
            {['work', 'detail'].includes(page) && p?.name && (
              <>
                <ChevronRight size={14} />
                <span className="crumb" title={p.name}>
                  {p.name.length > 22 ? p.name.slice(0, 22) + '…' : p.name}
                </span>
              </>
            )}
          </div>
          <div className="flex">
            <span className="gateway">
              <i />
              {meta.availability.anthropic || meta.availability.openai ? '网关已就绪' : '离线模式'}
            </span>
            <span className="vbar" />
            <a className="button mini" target="_blank" rel="noreferrer" href="/">
              客户入口 <ExternalLink size={13} />
            </a>
            <button
              className="icon"
              title="使用指南与接入说明"
              aria-label="使用指南"
              onClick={() => setShowGuide(true)}
            >
              <HelpCircle />
            </button>
            {(meta.hosted ? meta.login : import.meta.env.VITE_LOCAL_NO_LOGIN !== '1') && (
              <button
                className="icon"
                title="退出登录"
                aria-label="退出登录"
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
              notify('已创建试验项目，正在分析')
              navigate('work')
            })
          }
        />
      )}
      {showGuide && <GuideModal close={() => setShowGuide(false)} />}
      {ver && <Version v={ver} rerun={rerun} restore={restore} close={() => setV(null)} />}
      {toast && (
        <div className={'toast ' + (toast.type || 'ok')} role="status">
          {toast.type === 'ok' ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
          <span>{toast.text}</span>
          <button aria-label="关闭提示" onClick={() => setToast(null)} className="icon">
            <X />
          </button>
        </div>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')).render(
  location.pathname.startsWith('/admin') ? <App /> : <Customer />,
)
