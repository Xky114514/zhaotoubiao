import { TenderDesk } from './tender-desk'
import React, { useEffect, useState } from 'react'
import {
  Search,
  ListTree,
  BookOpen,
  RefreshCw,
  ChevronDown,
  ChevronRight,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
  ArrowUpRight,
  History,
  FileUp,
  SlidersHorizontal,
  ScanText,
  Link2,
  Activity,
  Database,
} from 'lucide-react'
import {
  api,
  labels,
  config,
  stages,
  icons,
  Status,
  Spinner,
  Tags,
  Modal,
  Provider,
  Save,
  fmt,
  PageHeader,
  EmptyState,
} from './common'
export function Create({ meta, create, close, busy }) {
  const [name, setName] = useState(''),
    [markdown, setText] = useState(''),
    [c, setC] = useState(config(meta, { provider: meta.availability.anthropic ? 'anthropic' : 'offline' })),
    [release, setRelease] = useState(null),
    [useRelease, selectRelease] = useState(false),
    [file, setFile] = useState(''),
    [error, setError] = useState('')
  useEffect(() => {
    api('release')
      .then((r) => {
        if (r.id !== 'default') setRelease(r)
      })
      .catch((e) => setError(e.message))
  }, [meta.hosted])
  async function upload(f) {
    if (!f) return
    if (!/\.(md|markdown)$/i.test(f.name)) {
      setError('请选择 Markdown 文件（.md）')
      return
    }
    const text = await f.text()
    if (!text.trim() || text.length > 1e6) {
      setError('仅支持非空且不超过一百万字符的 Markdown')
      return
    }
    setFile(f.name)
    setName(f.name.replace(/\.(md|markdown)$/i, ''))
    setText(text)
    setError('')
  }
  return (
    <Modal close={close} title="新建试验项目">
      <div className="stack">
        <label
          className="drop"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault()
            upload(e.dataTransfer.files[0])
          }}
        >
          <FileUp size={26} />
          <b>{file || '点击上传或拖入招标 Markdown 文件'}</b>
          <small>{file ? markdown.length.toLocaleString() + ' 字 · 点击重新选择' : '仅支持 .md / .markdown · UTF-8'}</small>
          <input type="file" hidden accept=".md,.markdown" onChange={(e) => upload(e.target.files[0])} />
        </label>
        {error && <p className="warning">{error}</p>}
        <label>
          项目名称
          <input placeholder="请输入项目名称" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          招标原文
          <textarea
            rows={5}
            value={markdown}
            onChange={(e) => setText(e.target.value)}
            placeholder="也可直接粘贴 Markdown 原文"
          />
        </label>
        {release && (
          <label>
            模型配置
            <select
              value={useRelease ? 'published' : 'manual'}
              onChange={(e) => selectRelease(e.target.value === 'published')}
            >
              <option value="manual">手动选择模型</option>
              <option value="published">使用已发布版本 · {release.name}</option>
            </select>
          </label>
        )}
        {!useRelease && <Provider c={c} change={setC} meta={meta} compact />}
        <div className="end">
          <button onClick={close}>取消</button>
          <button
            className="primary"
            disabled={busy || !name.trim() || !markdown.trim()}
            onClick={() =>
              create({ engine: 4, markdown, name, ...(useRelease ? { release: release.id } : { config: c }) })
            }
          >
            创建并分析 <ArrowRight />
          </button>
        </div>
      </div>
    </Modal>
  )
}
function Correction({ p, request, meta, close, start, busy }) {
  const { stage } = request
  const [c, set] = useState(config(meta, p.configs?.[stage] || p.config)),
    [feedback, update] = useState(request.feedback || ''),
    [through, setThrough] = useState('review')
  return (
    <Modal close={close} title={labels[stage] + ' Agent'}>
      <div className="stack">
        <p className="notice">从当前步骤创建新版本，保留此前的业务版本。</p>
        <label>
          修改意见
          <textarea
            value={feedback}
            rows={4}
            onChange={(e) => update(e.target.value)}
            placeholder="选填，例如核对冷链运输的时限要求"
          />
        </label>
        <Provider meta={meta} stage={stage} c={c} change={set} />
        {c.provider === 'offline' && <small>离线模式固定使用示例规则，不会按自然语言修改内容。</small>}
        {stage !== 'review' && (
          <label>
            运行范围
            <select value={through} onChange={(e) => setThrough(e.target.value)}>
              <option value="review">从此步继续至目录评审</option>
              <option value={stage}>仅运行当前 Agent</option>
            </select>
          </label>
        )}
        <div className="end">
          <button onClick={close}>取消</button>
          <Save
            busy={busy}
            click={() => {
              close()
              start({ stage, config: c, feedback, through })
            }}
          >
            确认运行
          </Save>
        </div>
      </div>
    </Modal>
  )
}
export function Bench(props) {
  return props.p.engine === 4 ? <AnalysisBench key={props.p.id} {...props} /> : <ClassicBench {...props} />
}
function AnalysisBench({ p, projects = [], select, navigate, goTo, meta, openVersion, refresh }) {
  const [bid, update] = useState(null),
    [error, fail] = useState(''),
    [showVersions, setShowVersions] = useState(false)
  const trial = p.tenant === 'admin:trial' && meta.role === 'admin'
  const request = (body) => api('projects/' + p.id + '/tender', body)
  useEffect(() => {
    if (bid && !['queued', 'running'].includes(bid.status)) {
      refresh(p.id).catch((e) => fail(e.message))
    }
  }, [bid?.seq])
  const polling = !bid || ['queued', 'running'].includes(bid.status)
  useEffect(() => {
    if (!polling) return
    let active = true,
      timer
    async function load() {
      try {
        const x = await request({ action: 'status', advance: trial && meta.hosted })
        if (active) {
          update(x)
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
  }, [polling, p.id])

  return (
    <div className="stack studio">
      <PageHeader
        title="分析工作台"
        badge={
          <span className={'badge ' + (trial ? 'trial' : 'info')}>
            {trial ? '内部试验 · 可操作' : '客户任务 · 只读'}
          </span>
        }
        tip={
          trial
            ? '内部试验项目，可在工作台模拟确认报告、生成目录，并沉淀为测评样本。'
            : '客户上传任务为只读视图，避免误改动客户侧状态；如需复现可前往执行链路查看输入。'
        }
      >
        {projects.length > 1 && select && (
          <select
            className="wb-select"
            aria-label="切换项目"
            value={p.id}
            onChange={(e) => select(e.target.value)}
          >
            {projects.map((pr) => (
              <option key={pr.id} value={pr.id}>
                {pr.name}
              </option>
            ))}
          </select>
        )}
        <button disabled={!p.history?.length} onClick={() => setShowVersions(true)}>
          <History size={15} />
          历史版本 ({p.history?.length || 0})
        </button>
        {p.status === 'done' && goTo && (
          <button onClick={() => goTo('datasets', { datasetProjectId: p.id })}>
            <Database size={15} />
            沉淀为样本
          </button>
        )}
        <button onClick={() => navigate('detail')}>
          <Activity size={15} />
          执行链路
        </button>
      </PageHeader>

      {error && <p className="warning">{error}</p>}
      {!bid && !error && (
        <div className="card padded">
          <Spinner />
        </div>
      )}
      {bid && <TenderDesk {...{ bid, request, update }} readOnly={!trial} />}

      {showVersions && (
        <Modal title={`历史版本 · ${p.name}`} close={() => setShowVersions(false)}>
          {p.history?.length ? (
            <table className="gridtable">
              <thead>
                <tr>
                  <th>标包 / 环节</th>
                  <th>版本</th>
                  <th>模型</th>
                  <th>时间</th>
                  <th></th>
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
                      <button
                        className="mini"
                        onClick={() => {
                          setShowVersions(false)
                          openVersion(v.id)
                        }}
                      >
                        详情
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <EmptyState title="暂无历史版本" />
          )}
        </Modal>
      )}
    </div>
  )
}
function ClassicBench({ navigate, p, meta, start, busy, openVersion }) {
  const [versions, showVersions] = useState(false)
  const [stage, setStage] = useState(p.active.outline ? 'outline' : 'analyze'),
    [request, setRequest] = useState(null),
    [focus, setFocus] = useState(p.sections[0]?.id),
    [q, setQ] = useState(''),
    [expanded, setExpanded] = useState('N1'),
    [all, showAll] = useState(false)
  const current = p.results[stage],
    version = p.history.find((v) => v.id === p.active[stage])
  const running = p.status === 'running' || busy,
    step = stages.find((id) => !p.active[id]),
    issues = p.results.review?.issues || []
  function goto(id) {
    setQ('')
    setFocus(id)
    setTimeout(
      () => document.getElementById('src-' + id)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }),
      60,
    )
  }
  const linked = (id) => {
    if (stage === 'outline') return current?.nodes.find((n) => n.id === expanded)?.refs.includes(id)
    return false
  }
  function choose(s) {
    setStage(s)
    setExpanded('N1')
  }
  const matches = p.sections.filter((s) => (s.raw + s.tag + s.id).toLowerCase().includes(q.toLowerCase()))
  useEffect(() => {
    if (p.pending?.stage) setStage(p.pending.stage)
    else if (['blocked', 'done'].includes(p.status) && busy) setStage('review')
  }, [p.pending?.stage, p.status, busy])
  const show = { analyze: '招标要求', outline: '投标目录', review: '目录评审意见' }[stage]
  return (
    <>
      <div className="between wrap project-title">
        <div>
          <div className="flex wrap">
            <h1>{p.name}</h1>
            {p.fixture && <span className="badge gray">模拟项目</span>}
          </div>
          <div className="flex muted wrap sub">
            <Status status={p.status} />
            <span className="dot" /> {p.sections.length} 个原文章节
            <span className="dot" /> {p.results.analyze?.requirements.length ?? 0} 条要求{' '}
            <span className="dot" /> 更新于 {fmt(p.updated)}
          </div>
        </div>
        <div className="flex wrap">
          <button disabled={running || !p.history.length} onClick={() => showVersions(true)}>
            <History />
            版本
          </button>
          {meta?.local && <button onClick={() => navigate('detail')}>执行记录</button>}
          {running ? (
            <button disabled>
              <Spinner /> {labels[p.pending?.stage] || '正在运行'} {p.progress.length || ''}
            </button>
          ) : p.status === 'blocked' ? (
            <button className="primary" onClick={() => choose('review')}>
              <AlertCircle />
              查看 {issues.length} 条问题
            </button>
          ) : p.status === 'done' ? (
            <button className="primary" onClick={() => choose('review')}>
              <CheckCircle2 />
              查看评审
            </button>
          ) : (
            <Save click={() => start({ resume: ['failed', 'checkpoint'].includes(p.status) })}>
              {p.status === 'ready'
                ? '运行全流程'
                : ['failed', 'checkpoint'].includes(p.status)
                  ? '从断点继续'
                  : '继续运行'}
            </Save>
          )}
        </div>
      </div>
      {p.error && (
        <div className="warning">
          {p.error} · 已保存 {p.progress.length} 个分步结果
        </div>
      )}
      <div className="pipeline">
        {stages.map((s, i) => {
          const Icon = icons[i],
            done = p.results[s],
            active = p.pending?.stage === s && running,
            blocked = done?.passed === false
          return (
            <React.Fragment key={s}>
              {i > 0 && <ChevronRight className="separator" size={15} />}
              <button className={'step ' + (s === stage ? 'chosen' : '')} onClick={() => choose(s)}>
                <span className="stepIcon">
                  <Icon size={21} />
                </span>
                <span>
                  <b>{labels[s]}</b>
                  <small className={blocked ? 'amber' : ''}>
                    {active ? (
                      <>
                        <Spinner /> 运行中
                      </>
                    ) : blocked ? (
                      <>
                        <AlertCircle />
                        待修正
                      </>
                    ) : done ? (
                      <>
                        <CheckCircle2 /> {s === 'review' ? '已通过' : '已完成'}
                      </>
                    ) : (
                      <span className="muted">等待运行</span>
                    )}
                  </small>
                </span>
              </button>
            </React.Fragment>
          )
        })}
      </div>
      <div className="desk">
        <section className="card pane source">
          <div className="panelHead between">
            <div className="flex">
              <BookOpen className="brand" />
              <h3>招标原文</h3>
              <span className="count">{p.sections.length}</span>
            </div>
            <button className="text" onClick={() => showAll(!all)}>
              {all ? '折叠全部' : '展开全部'}
            </button>
          </div>
          <div className="search">
            <Search size={16} />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              aria-label="查找原文"
              placeholder="搜索章节、标签或原文"
            />
          </div>
          <div className="scroll sources">
            {matches.length === 0 && <p className="empty">未找到匹配的原文</p>}
            {matches.map((s) => (
              <div key={s.id} id={'src-' + s.id} className={'src ' + (focus === s.id ? 'highlight' : '')}>
                <button className="srcTitle" onClick={() => setFocus(focus === s.id ? '' : s.id)}>
                  <span className="mono">{s.id}</span>
                  <b>{s.title}</b>
                  {linked(s.id) && <Link2 size={14} />}
                  <ChevronDown className={focus === s.id || all ? 'up' : ''} />
                </button>
                <div className="flex tagLine">
                  <span
                    className={
                      'badge tone' +
                      [
                        '项目概况',
                        '资格审查',
                        '采购需求',
                        '商务条款',
                        '评分办法',
                        '无效投标',
                        '材料与格式',
                      ].indexOf(s.tag)
                    }
                  >
                    {s.tag}
                  </span>
                  <small>
                    第 {s.line} 行 · {s.via}
                    {s.via.length === 2 ? '匹配' : ''}
                  </small>
                </div>
                {(focus === s.id || all) && <p className="raw">{s.body || '此标题下无直属正文'}</p>}
              </div>
            ))}
          </div>
        </section>
        <section className="card pane result">
          <div className="panelHead between wrap">
            <div className="flex">
              <ListTree className="brand" />
              <h3>{show}</h3>
              {version && (
                <button className="ver" title="查看版本详情" onClick={() => openVersion(version.id)}>
                  V{version.version} <History size={13} />
                </button>
              )}
            </div>
            <div className="flex">
              {version && (
                <span className="model">{version.model === 'rules-v1' ? '离线规则' : version.model}</span>
              )}
              {!running && (current || stage === step) && (
                <button className="mini" onClick={() => setRequest({ stage })}>
                  {current ? <RefreshCw /> : <SlidersHorizontal />}
                  {current ? '重新运行' : '配置运行'}
                </button>
              )}
            </div>
          </div>
          <div className="scroll output">
            {!current && (
              <div className="empty">
                <ScanText size={36} />
                <h3>{p.pending?.stage === stage && running ? '正在执行' + show : '暂无' + show}</h3>
                <p>
                  {running
                    ? '进度和结果将自动更新'
                    : step === stage
                      ? '运行当前步骤或启动完整流程。'
                      : '先完成上游步骤即可查看。'}
                </p>
              </div>
            )}
            {current && stage === 'analyze' && current.index && (
              <details className="req">
                <summary>
                  原文索引 · {current.index.fields.length} 个字段 · {current.index.rows.length} 条原文
                </summary>
                {current.index.fields.map((f) => (
                  <details key={f.id}>
                    <summary>
                      {f.group} / {f.name} · {f.lines.length} 处 · {f.status}
                    </summary>
                    <p>{f.verify}</p>
                    {current.index.rows
                      .filter((a) => a.keys.includes(f.id))
                      .map((a) => (
                        <button className="mapitem" key={a.line} onClick={() => goto(a.source)}>
                          {a.role} · 第 {a.page} 页 · 第 {a.line} 行　{a.text.slice(0, 75)}
                        </button>
                      ))}
                  </details>
                ))}
              </details>
            )}
            {current &&
              stage === 'analyze' &&
              current.requirements.map((r) => (
                <div className="req" key={r.id}>
                  <div className="flex">
                    <span className="mono">{r.id}</span>
                    <b>{r.kind}</b>
                    <Tags list={[r.source]} onSelect={goto} />
                  </div>
                  <p>{r.text}</p>
                  <blockquote>{r.quote}</blockquote>
                </div>
              ))}
            {current && stage === 'outline' && (
              <>
                <div className="between note">
                  <span>
                    共 {current.nodes.length} 章 ·{' '}
                    {new Set(current.nodes.flatMap((n) => n.requirements)).size} 条关联要求
                  </span>
                  <span className="flex">
                    <Link2 size={14} />
                    点击编号定位原文
                  </span>
                </div>
                {current.nodes.map((n, i) => (
                  <div key={n.id} className={'node ' + (expanded === n.id ? 'selected' : '')}>
                    <div className="row between">
                      <button
                        className="nodeName"
                        onClick={() => {
                          setExpanded(expanded === n.id ? '' : n.id)
                          if (expanded !== n.id && n.refs.length) goto(n.refs[0])
                        }}
                      >
                        <span className="number">{String(i + 1).padStart(2, '0')}</span>
                        <b>{n.title}</b>
                        <ChevronDown className={expanded === n.id ? 'up' : ''} />
                      </button>
                      <Tags list={n.refs} onSelect={goto} />
                    </div>
                    {expanded === n.id && (
                      <div className="mapping">
                        {n.requirements.map((id) => {
                          const r = p.results.analyze.requirements.find((r) => r.id === id)
                          return (
                            r && (
                              <button key={id} className="mapitem" onClick={() => goto(r.source)}>
                                <span className="mono">{id}</span>
                                <span>{r.text}</span>
                              </button>
                            )
                          )
                        })}
                      </div>
                    )}
                  </div>
                ))}
              </>
            )}
            {current && stage === 'review' && (
              <>
                <div className={current.passed ? 'notice' : 'warning'}>
                  {current.passed
                    ? '已通过本次检查'
                    : '发现 ' + current.issues.length + ' 条需修正的问题，等待人工触发。'}
                </div>
                {current.issues.map((item, i) => (
                  <div className="req" key={i}>
                    <div className="between">
                      <div className="flex">
                        <b>{labels[item.target]} Agent</b>
                        <span className="mono">{item.node}</span>
                        <Tags list={[item.source]} onSelect={goto} />
                      </div>
                      <button
                        disabled={running}
                        className="mini"
                        onClick={() =>
                          setRequest({
                            stage: item.target,
                            feedback: item.message + '\n' + item.suggestion,
                          })
                        }
                      >
                        触发修正 <ArrowUpRight />
                      </button>
                    </div>
                    <p>{item.message}</p>
                    <blockquote>{item.suggestion}</blockquote>
                  </div>
                ))}
              </>
            )}
          </div>
          {version && (
            <div className="panelFoot between">
              <span>
                {labels[stage]} · V{version.version}
              </span>
              <button className="text" onClick={() => openVersion(version.id)}>
                查看业务版本 <ArrowUpRight />
              </button>
            </div>
          )}
        </section>
      </div>
      {versions && (
        <Modal title="项目版本" close={() => showVersions(false)}>
          {p.history.map((v) => (
            <button
              key={v.id}
              className="line between"
              onClick={() => {
                showVersions(false)
                openVersion(v.id)
              }}
            >
              {labels[v.stage]} · V{v.version} {p.active[v.stage] === v.id ? '（当前）' : ''}
              <small>{fmt(v.updated)} ↗</small>
            </button>
          ))}
        </Modal>
      )}
      {request && <Correction {...{ meta, request, p, busy, start }} close={() => setRequest(null)} />}
    </>
  )
}
