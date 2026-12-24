import React, { useEffect, useState } from 'react'
import {
  Search,
  ListTree,
  BookOpen,
  Download,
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
  SquarePen,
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
    if (meta.hosted)
      api('release')
        .then((r) => {
          if (r.id !== 'default') setRelease(r)
        })
        .catch((e) => setError(e.message))
  }, [meta.hosted])
  async function upload(f) {
    if (!f) return
    if (!/\.(md|markdown)$/i.test(f.name)) {
      setError('请选择 Markdown 文件')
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
    <Modal close={close} title="新建标书项目">
      <div className="stack">
        <label
          className="drop"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault()
            upload(e.dataTransfer.files[0])
          }}
        >
          <FileUp size={28} />
          <b>{file || '点击上传或拖入招标文件'}</b>
          <small>{file ? markdown.length + ' 字 · 点击重新选择' : 'Markdown 格式 · UTF-8 编码'}</small>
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
            placeholder="也可以直接粘贴 Markdown 内容"
          />
        </label>
        {release && (
          <label>
            模型配置
            <select
              value={useRelease ? 'published' : 'manual'}
              onChange={(e) => selectRelease(e.target.value === 'published')}
            >
              <option value="manual">手动选择</option>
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
              create({ markdown, name, ...(useRelease ? { release: release.id } : { config: c }) })
            }
          >
            创建并切分 <ArrowRight />
          </button>
        </div>
      </div>
    </Modal>
  )
}
function Correction({ p, request, meta, close, start, busy }) {
  const { stage, node } = request
  const [c, set] = useState(config(meta, p.configs?.[stage] || p.config)),
    [feedback, update] = useState(request.feedback || ''),
    [through, setThrough] = useState('assess')
  return (
    <Modal close={close} title={node ? '局部重写 · ' + node : labels[stage] + ' Agent'}>
      <div className="stack">
        <p className="notice">
          {node
            ? '仅重写所选章节或评分子项，复用未变更的正文，合并后重新复核。'
            : '从当前步骤创建新版本，保留此前的业务版本。'}
        </p>
        <label>
          修改意见
          <textarea
            value={feedback}
            rows={4}
            onChange={(e) => update(e.target.value)}
            placeholder="选填，例如补充冷链异常处置流程"
          />
        </label>
        <Provider meta={meta} stage={stage} c={c} change={set} />
        {c.provider === 'offline' && <small>离线模式固定使用示例规则，不会按自然语言修改内容。</small>}
        {stage !== 'assess' && (
          <label>
            运行范围
            <select value={through} onChange={(e) => setThrough(e.target.value)}>
              <option value="assess">从此步继续至标书评估，遇到评审问题暂停</option>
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
              start({ stage, config: c, feedback, node, through })
            }}
          >
            确认运行
          </Save>
        </div>
      </div>
    </Modal>
  )
}
export function Bench({ navigate, p, meta, start, busy, openVersion }) {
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
    issues = p.results.assess?.issues || p.results.review?.issues || []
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
    if (stage === 'write') return current?.chapters.find((n) => n.node === expanded)?.refs.includes(id)
    return false
  }
  function choose(s) {
    setStage(s)
    setExpanded('N1')
  }
  const matches = p.sections.filter((s) => (s.raw + s.tag + s.id).toLowerCase().includes(q.toLowerCase()))
  useEffect(() => {
    if (p.pending?.stage) setStage(p.pending.stage)
    else if (p.status === 'blocked' && busy) setStage(p.results.assess ? 'assess' : 'review')
    else if (p.status === 'done' && busy) setStage('assess')
  }, [p.pending?.stage])
  const show =
    stage === 'outline'
      ? '标书目录'
      : stage === 'analyze'
        ? '招标要求'
        : stage === 'review'
          ? '目录评审意见'
          : stage === 'write'
            ? '标书正文'
            : '标书评估报告'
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
          {meta?.local && p.status === 'done' && (
            <a className="button" href={'/api/projects/' + p.id + '/draft.docx'} download>
              <Download />
              Word
            </a>
          )}
          {p.active.write && (
            <a className="button" href={'/api/projects/' + p.id + '/draft.md'} download>
              <Download /> 导出初稿
            </a>
          )}
          {running ? (
            <button disabled>
              <Spinner /> {labels[p.pending?.stage] || '正在运行'} {p.progress.length || ''}
            </button>
          ) : p.status === 'blocked' ? (
            <button className="primary" onClick={() => choose(p.results.assess ? 'assess' : 'review')}>
              <AlertCircle />
              查看 {issues.length} 条问题
            </button>
          ) : p.status === 'done' ? (
            <button className="primary" onClick={() => choose('assess')}>
              <CheckCircle2 />
              查看评估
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
              {!running &&
                (current || stage === step) &&
                !(stage === 'write' && !p.results.review?.passed) && (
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
            {current &&
              stage === 'write' &&
              current.chapters.map((c, i) => (
                <div className="node" key={c.node}>
                  <div className="between row">
                    <button
                      className="nodeName"
                      onClick={() => setExpanded(expanded === c.node ? '' : c.node)}
                    >
                      <span className="number">{String(i + 1).padStart(2, '0')}</span>
                      <b>{c.title}</b>
                      <ChevronDown className={expanded === c.node ? 'up' : ''} />
                    </button>
                    <button
                      className="text"
                      disabled={running}
                      onClick={() => setRequest({ stage, node: c.node })}
                    >
                      <SquarePen />
                      局部重写
                    </button>
                  </div>
                  {expanded === c.node && (
                    <div className="body">
                      <Tags list={c.refs} onSelect={goto} />
                      {c.units?.map((u) => (
                        <details key={u.id} className="req">
                          <summary>
                            {u.id}　{u.title} · {u.lines.length} 处依据
                          </summary>
                          <button
                            className="mini"
                            disabled={running}
                            onClick={() => setRequest({ stage, node: u.id })}
                          >
                            <SquarePen />
                            只重写此项
                          </button>
                          <p className="mono">{u.callId}</p>
                          {p.results.analyze.index.rows
                            .filter((a) => u.lines.includes(a.line))
                            .map((a) => (
                              <button key={a.line} className="mapitem" onClick={() => goto(a.source)}>
                                {a.role} · 第 {a.line} 行　{a.text.slice(0, 100)}
                              </button>
                            ))}
                        </details>
                      ))}
                      <p className="raw">{c.body}</p>
                    </div>
                  )}
                </div>
              ))}
            {current && ['review', 'assess'].includes(stage) && (
              <>
                <div className={current.passed ? 'notice' : 'warning'}>
                  {current.passed
                    ? '已通过本次检查'
                    : '发现 ' + current.issues.length + ' 条需修正的问题，等待人工触发。'}
                  {current.pending?.length > 0 && ' 另有 ' + current.pending.length + ' 章含待补充项。'}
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
                            node: (item.target === 'write' && item.node) || undefined,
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
                {current.manual?.length > 0 && (
                  <>
                    <h4>待人工补充</h4>
                    {current.manual.map((i, j) => (
                      <p className="notice" key={j}>
                        {i.node} · {i.message}
                        <br />
                        {i.suggestion}
                      </p>
                    ))}
                  </>
                )}
                {current.checks?.length > 0 && (
                  <>
                    <h4>评分与合规检查</h4>
                    {current.checks.map((c, i) => (
                      <div className="req" key={i}>
                        <div className="flex">
                          <b>{c.criterion}</b>
                          <Tags list={[c.source]} onSelect={goto} />
                        </div>
                        <p>{c.finding}</p>
                      </div>
                    ))}
                  </>
                )}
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
