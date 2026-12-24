import React, { useState, useEffect } from 'react'
import {
  Copy,
  ChevronDown,
  Play,
  Download,
  ArrowUpRight,
  ChevronRight,
  ArrowLeft,
  FileText,
  PanelLeftOpen,
  Timer,
} from 'lucide-react'
import { api, pretty, Json, labels } from './common'
import { kinds, states, duration, number, exception } from './trace-data'
import { Glyph, StatusIcon } from './trace-icons'
const fields = {
  project: '项目',
  unit: '评分子项',
  node: '编写章节',
  task: '编写要求',
  index: '原文索引',
  conflicts: '冲突项',
  checks: '检查结果',
  manual: '人工确认',
  matrix: '响应矩阵',
  pending: '待补充',
  passed: '审核通过',
  previous: '上一版正文',
  paragraphs: '段落',
  refs: '引用编号',
  required: '指定目录',
  quote: '原文摘录',
  tag: '分类',
  approval: '目录评审',
  sections: '原文章节',
  requirements: '需求清单',
  nodes: '目录节点',
  body: '正文',
  title: '标题',
  text: '内容',
  raw: '原文',
  source: '来源',
  line: '行号',
  summary: '摘要',
  issues: '问题',
  score: '评分',
  result: '结果',
  reason: '原因',
  suggestion: '建议',
  chapters: '章节',
  content: '内容',
  name: '名称',
  feedback: '反馈',
  evidence: '证据',
  items: '条目',
  type: '类型',
  description: '说明',
  output: '输出',
  input: '输入',
  status: '状态',
  message: '消息',
  id: '编号',
}
function Readable({ value }) {
  const [limit, more] = useState(30)
  if (value == null || typeof value !== 'object')
    return (
      <div className="rt-text">
        {typeof value === 'boolean' ? (value ? '是' : '否') : String(value ?? '—')}
      </div>
    )
  const entries = Object.entries(value)
  return entries.length ? (
    <>
      {entries.slice(0, limit).map(([key, item]) => {
        const array = Array.isArray(value)
        const title = array ? Number(key) + 1 : fields[key] || key
        if (item && typeof item === 'object') return <Branch key={key} title={title} item={item} />
        return (
          <div className="rt-field" key={key}>
            <small title={key}>{title}</small>
            <Readable value={item} />
          </div>
        )
      })}
      {entries.length > limit && (
        <button onClick={() => more(limit + 30)}>显示更多（剩余 {entries.length - limit} 项）</button>
      )}
    </>
  ) : (
    <small>无内容</small>
  )
}
function Branch({ title, item }) {
  const [open, toggle] = useState(false)
  const hint = [item.title, item.name, item.label, item.text, item.id, item.message, item.raw].find(
    (x) => typeof x === 'string',
  )
  return (
    <div className="rt-branch">
      <button aria-expanded={open} onClick={() => toggle(!open)}>
        <ChevronDown size={14} />
        <b>{title}</b>
        <span>{hint?.slice(0, 100)}</span>
        <small>{Object.keys(item).length} 项</small>
      </button>
      {open && (
        <div>
          <Readable value={item} />
        </div>
      )}
    </div>
  )
}
function Payload({ value }) {
  const [raw, flip] = useState(false),
    [copied, report] = useState('')
  if (value == null) return <p className="empty">暂无记录</p>
  const content = () => (typeof value === 'string' ? value : pretty(value))
  return (
    <>
      <div className="rt-row rt-controls">
        <button aria-pressed={!raw} onClick={() => flip(false)}>
          阅读
        </button>
        <button aria-pressed={raw} onClick={() => flip(true)}>
          原文
        </button>
        <button
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(content())
              report('已复制')
            } catch {
              report('复制失败')
            }
            setTimeout(() => report(''), 1600)
          }}
        >
          <Copy />
          {copied || '复制'}
        </button>
      </div>
      {raw ? <pre>{content()}</pre> : <Readable value={value} />}
    </>
  )
}

const purpose = {
  analyze: '从招标原文提取可执行要求、评分条件和证明材料。',
  outline: '把招标要求映射到投标目录，关联原文依据。',
  review: '核对目录顺序和要求覆盖情况，决定是否可以开始编写。',
  write: '按评审通过的目录编写各章，汇总为一份可复核的初稿。',
  assess: '检查全文覆盖、事实依据和跨章节一致性，列出需要补充的材料。',
  input: '查看本次任务的原始材料。',
  delivery: '封存通过复核的正文与交付版本。',
  parallel: '同一组工作同时发起，全部结束后进入下一步。',
  chapter: '结合原文依据和章节要求生成正文，完成后交给正文生成步骤汇总。',
  decision: '根据复核结论决定是否退回修订。',
  model: '向模型发送编制材料，并解析返回结果。',
  program: '由本地程序执行规则或处理数据。',
  revision: '记录流程中的恢复、重排或版本变更。',
  subagent: '查看委派任务和执行结果。',
  human: '记录需要人工确认的内容和反馈。',
  mcp: '调用外部工具并获取处理结果。',
  retrieval: '从知识库检索与当前任务相关的资料。',
}
// Extension spans use the common input / output fields plus typed attributes.
export const extraFields = {
  subagent: { caller: '委派方', assignment: '委派任务', result: '返回结果' },
  human: { reason: '等待原因', feedback: '用户反馈', decision: '确认结果', waitMs: '等待时长（毫秒）' },
  mcp: { server: 'MCP 服务', tool: '工具名称', arguments: '调用参数', result: '返回结果', error: '工具错误' },
  retrieval: {
    collection: '知识库',
    query: '查询内容',
    matches: '召回片段与关联度',
    score: '相关性',
    citations: '引用来源',
  },
  input: { filename: '文件', instructions: '用户指令', supplement: '补充信息' },
  decision: { condition: '判断依据', result: '判断结果', route: '实际路径' },
}
function Facts({ items }) {
  return (
    <dl className="tr-facts">
      {items.map(([name, v]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{v ?? '未记录'}</dd>
        </div>
      ))}
    </dl>
  )
}
function InfoLink({ n, pick, hint }) {
  if (!n) return null
  return (
    <button className="tr-link" onClick={() => pick(n.id)}>
      <Glyph kind={n.kind} />
      <b>
        {n.title}
        {n.number ? ' V' + n.number : ''}
      </b>
      <small>{hint || n.result || states[n.status]}</small>
      <ChevronRight size={14} />
    </button>
  )
}
function Related({ title, ids, tree, pick }) {
  const [limit, setLimit] = useState(8)
  const rows = (ids || []).map((k) => tree.map.get(k)).filter(Boolean)
  if (!rows.length) return null
  return (
    <div className="tr-related">
      <h4>
        {title} <small>{rows.length}</small>
      </h4>
      {rows.slice(0, limit).map((x) => (
        <InfoLink key={x.id} n={x} pick={pick} />
      ))}
      {limit < rows.length && <button onClick={() => setLimit(limit + 30)}>显示更多</button>}
    </div>
  )
}
export function Preview({ n, tree, pick, detail, show }) {
  const task = n.kind === 'task',
    run = n.kind === 'run'
  const live = tree.active.filter((x) => !x.children.some((c) => c.status === 'running'))
  const message = task
    ? n.result ||
      (n.status === 'running' ? '正在' + (labels[tree.current.stage] || '执行任务') : states[n.status])
    : n.result || (n.status === 'running' ? '正在执行，等待结果' : states[n.status])
  const issues = n.kind === 'decision' ? detail?.input?.issues : detail?.parsed?.issues
  const fields = extraFields[n.kind]
  const parent = tree.map.get(n.parentId)
  return (
    <>
      <section className={'tr-outcome ' + (exception(n) ? 'problem' : '')}>
        <div className="tr-row">
          <StatusIcon status={n.status} />
          <strong>{message}</strong>
        </div>
        {n.error && n.error !== message && <p>{n.error}</p>}
        {task && (
          <div className="tr-totals">
            {[
              [n.requirements, '项要求'],
              [n.chapters, '章正文'],
              [n.pending, '项待补充'],
              [n.revisions, '次自动修订'],
            ]
              .filter(([v]) => v != null)
              .map(([v, label]) => (
                <div key={label}>
                  <b>{number(v)}</b>
                  {label}
                </div>
              ))}
          </div>
        )}
        {n.progress && (
          <>
            <progress value={n.progress.done} max={n.progress.total} />
            <small>
              已完成 {n.progress.done} / {n.progress.total} {n.progress.unit}
            </small>
          </>
        )}
        {!task && !run && <p>{n.kind === 'agent' ? purpose[n.stage] : purpose[n.kind]}</p>}
        {n.resolvedBy && <InfoLink n={tree.map.get(n.resolvedBy)} pick={pick} hint="查看后续处理" />}
        {n.verifiedBy && <InfoLink n={tree.map.get(n.verifiedBy)} pick={pick} hint="已复核通过" />}
      </section>
      {n.revised && (
        <>
          <h4>修订原因</h4>
          <p>{readFeedback(detail?.feedback || n.reason)}</p>
        </>
      )}
      {n.kind === 'decision' && detail?.parsed?.stage && (
        <p className="tr-note">
          退回至{labels[detail.parsed.stage]}　{detail.parsed.nodes?.join('、')}
        </p>
      )}
      {n.reuse && <p className="tr-note">本次复用已有内容，未新增模型调用。</p>}
      {fields && detail?.attributes && (
        <Facts
          items={Object.entries(fields)
            .filter(([k]) => detail.attributes[k] != null)
            .map(([k, v]) => [v, <Readable value={detail.attributes[k]} />])}
        />
      )}
      {issues?.length > 0 && (
        <>
          <h4>发现的问题 · {issues.length}</h4>
          {issues.slice(0, 4).map((x, i) => (
            <div className="tr-issue" key={i}>
              <b>{x.message}</b>
              <p>{x.suggestion}</p>
              <small>
                {labels[x.target]} {x.node} · {x.source}
              </small>
            </div>
          ))}
        </>
      )}
      {task && (
        <>
          <Related title="当前执行" ids={live.map((x) => x.id)} {...{ tree, pick }} />
          <Related
            title="退回与异常"
            ids={tree.rows
              .filter((x) => ['agent', 'decision', 'model'].includes(x.kind) && exception(x) && !x.resolvedBy)
              .map((x) => x.id)}
            {...{ tree, pick }}
          />
          {tree.rows
            .filter((x) => x.kind === 'decision' && x.action)
            .map((x) => (
              <button key={x.id} className="tr-decision" onClick={() => pick(x.id)}>
                <Glyph kind="decision" />
                <span>
                  <b>{x.reason || '评审退回'}</b>
                  <small>
                    {x.action}
                    {x.verifiedBy ? ' → 后续复核通过' : ''}
                  </small>
                </span>
                <ChevronRight size={15} />
              </button>
            ))}
          <Related
            title="修订记录"
            ids={tree.rows.filter((x) => x.kind === 'agent' && x.revised).map((x) => x.id)}
            {...{ tree, pick }}
          />
          <Related title="当前采用的步骤" ids={n.links} {...{ tree, pick }} />
          <Related title="运行记录" ids={tree.runs.map((x) => x.id)} {...{ tree, pick }} />
          {(tree.slow || tree.costly) && <h4>资源消耗</h4>}
          <InfoLink n={tree.slow} pick={pick} hint={'最耗时 · ' + duration(tree.slow?.ms)} />
          <InfoLink
            n={tree.costly}
            pick={pick}
            hint={'用量最高 · ' + number(tree.costly?.tokens) + ' Token'}
          />
        </>
      )}
      {!task && (
        <>
          {parent && parent.kind !== 'run' && (
            <>
              <h4>所属步骤</h4>
              <InfoLink n={parent} pick={pick} />
            </>
          )}
          <Related title="上游来源" ids={n.links} {...{ tree, pick }} />
          <Related
            title={n.kind === 'parallel' ? '并行任务' : '执行明细'}
            ids={n.children.map((c) => c.id)}
            {...{ tree, pick }}
          />
          <Related title="下游使用" ids={n.down.filter((id) => id !== 'task')} {...{ tree, pick }} />
          {!run && (
            <button className="tr-more" onClick={() => show('输入输出')}>
              查看输入与输出 <ArrowUpRight size={14} />
            </button>
          )}
        </>
      )}
    </>
  )
}
function readFeedback(s) {
  try {
    const v = JSON.parse(s)
    if (Array.isArray(v))
      return v.map((x) => [x.message, x.suggestion].filter(Boolean).join(' · ')).join('；')
  } catch {}
  return s || '未记录'
}
export function Inspector({
  t,
  n,
  tree,
  pick,
  p,
  link,
  openVersion,
  act,
  rerun,
  meta,
  back,
  hiddenLeft,
  toggleLeft,
}) {
  const [page, show] = useState('概览'),
    [detail, setDetail] = useState(null),
    [error, fail] = useState(''),
    [retry, again] = useState(0)
  const needs = page !== '概览' || n.issueCount || n.revised || (!!extraFields[n.kind] && !!n.parentId)
  useEffect(() => {
    if (!needs) return
    let valid = true
    fail('')
    const request = t.loadNode
      ? t.loadNode(n)
      : api('projects/' + p.id + '/trace/nodes/' + encodeURIComponent(n.id))
    request
      .then((d) => {
        if (valid) setDetail(d)
      })
      .catch((e) => {
        if (valid) fail(e.message)
      })
    return () => {
      valid = false
    }
  }, [n.id, n.status, n.result, needs, p.id, retry])
  const c = detail || {}
  const tabs = ['概览', '输入输出', '执行信息', ...(n.kind === 'model' ? ['提示词'] : []), '关联记录']
  const debug = ['admin', 'engineer'].includes(meta.role)
  const time = (s) => (s ? new Date(s).toLocaleString('zh-CN', { hour12: false }) : undefined)
  const elapsed = n.ms ?? (n.status === 'running' && n.started ? Date.now() - Date.parse(n.started) : null)
  const prev = tree.map.get(n.previous)
  const nxt = tree.rows.filter((v) => v.previous === n.id)
  const related = { tree, pick }
  const sections = c.input?.sections || c.parsed?.sections
  return (
    <div className="tr-inspector">
      <div className="tr-heading">
        <div className="tr-row">
          <button className="tr-back" onClick={back}>
            <ArrowLeft />
            链路
          </button>
          {hiddenLeft && (
            <button onClick={toggleLeft} title="展开执行链路">
              <PanelLeftOpen />
            </button>
          )}
          <Glyph kind={n.kind} size={19} />
          <h3 title={n.title}>
            {n.title}
            {n.kind === 'agent' ? ' Agent' : ''}
          </h3>
          <StatusIcon status={n.status} label />
        </div>
        <div className="tr-row tr-meta">
          <span>
            {kinds[n.kind]} {n.number ? 'V' + n.number : ''}
          </span>
          {n.model && <span>{n.model}</span>}
          {elapsed != null && (
            <span>
              <Timer size={13} />
              {duration(elapsed)}
            </span>
          )}
          {!!n.usage.models && (
            <span>
              {number(n.usage.tokens)} Token{n.usage.missing ? '（部分未知）' : ''}
            </span>
          )}
          {n.reuse && <span>{n.reuse}</span>}
        </div>
      </div>
      <div className="tr-tabs">
        {tabs.map((k) => (
          <button aria-pressed={page === k} key={k} onClick={() => show(k)}>
            {k}
          </button>
        ))}
      </div>
      <div className="tr-content" key={page}>
        {error && (
          <p className="notice">
            {error} <button onClick={() => again(retry + 1)}>重试</button>
          </p>
        )}
        {page === '概览' ? (
          <Preview {...{ n, tree, pick, detail, show }} />
        ) : !detail ? (
          !error && <small>加载记录中…</small>
        ) : (
          <>
            {page === '输入输出' && (
              <>
                {n.summary && <p className="tr-note">此程序仅记录了输入输出摘要。</p>}
                {n.error && <p className="notice">{c.error || n.error}</p>}
                <h4>输入</h4>
                <Payload value={c.input} />
                <h4>输出</h4>
                <Payload
                  value={
                    c.parsed ?? c.rawResponse ?? c.error ?? (n.status === 'running' ? '等待响应…' : null)
                  }
                />
              </>
            )}
            {page === '执行信息' && (
              <>
                <Facts
                  items={[
                    [n.approx ? '记录时间' : '开始时间', time(n.started)],
                    ['耗时', duration(elapsed)],
                    ['状态', states[n.status]],
                    ['运行批次', n.run],
                    ['记录编号', n.id],
                    ...(n.model
                      ? [
                          ['模型', n.model],
                          ['请求编号', c.requestId],
                          ['提示词版本', c.promptVersion],
                          ['重试次数', c.retry ?? 0],
                          ['输入 Token', c.tokens?.input],
                          ['输出 Token', c.tokens?.output],
                          ['缓存读取', c.tokens?.cache],
                          ['缓存写入', c.tokens?.write],
                          ['费用', c.cost == null ? null : (c.currency || '') + ' ' + c.cost],
                          ['计价依据', c.basis],
                        ]
                      : []),
                  ]}
                />
                {[
                  ['模型参数', c.config],
                  ['用量明细', c.usage],
                  ['计价快照', c.rate],
                  ['节点属性', c.attributes],
                ].map(([label, v]) => v && <Json key={label} title={label} value={v} />)}
              </>
            )}
            {page === '提示词' &&
              [
                ['系统提示词', c.system],
                ['完整请求', c.request],
                ['原始响应', c.rawResponse],
              ].map(([k, v]) => (
                <React.Fragment key={k}>
                  <h4>{k}</h4>
                  <Payload value={v} />
                </React.Fragment>
              ))}
            {page === '关联记录' && (
              <>
                {c.feedback && (
                  <>
                    <h4>修订原因</h4>
                    <p>{readFeedback(c.feedback)}</p>
                  </>
                )}
                {c.targets && <p>修订范围　{[c.targets].flat().join('、')}</p>}
                <Related title="上一版本" ids={[prev?.id]} {...related} />
                <Related title="后续版本" ids={nxt.map((x) => x.id)} {...related} />
                <Related title="上游来源" ids={n.links} {...related} />
                <Related title="下游使用" ids={n.down} {...related} />
                <Related title="关联执行" ids={n.children.map((x) => x.id)} {...related} />
                {sections?.length > 0 && (
                  <>
                    <h4>原文证据</h4>
                    <div className="tr-row wrap">
                      {sections.map(
                        (s, i) =>
                          s.id && (
                            <button key={i} onClick={() => link(s.id.split('-L')[0])}>
                              {s.id} {s.title}
                            </button>
                          ),
                      )}
                    </div>
                  </>
                )}
                <button className="tr-more" onClick={() => link('')}>
                  <FileText />
                  查看招标原文
                </button>
              </>
            )}
          </>
        )}
      </div>
      {(n.version || (n.delivery && meta.role === 'admin') || (n.call && debug)) && (
        <div className="tr-foot tr-row">
          {n.delivery && meta.role === 'admin' && (
            <a className="button" href={'/api/delivery/' + n.delivery} download>
              <Download />
              下载交付版本
            </a>
          )}
          {n.version && <button onClick={() => openVersion(n.version)}>查看步骤版本</button>}
          {n.call && debug && (
            <button
              onClick={() =>
                act(async () => {
                  const v =
                    detail ||
                    (await (t.loadNode ? t.loadNode(n) : api('projects/' + p.id + '/trace/nodes/' + n.id)))
                  rerun({
                    id: n.id,
                    stage: n.stage,
                    input: v.input,
                    output: v.parsed ?? v.rawResponse,
                    sourceCall: n.id,
                    config: v,
                    usage: v,
                  })
                })
              }
            >
              <Play />
              单独试跑
            </button>
          )}
          {n.version && debug && (
            <button onClick={() => act(async () => rerun(await api('versions/' + n.version)))}>
              调试整个步骤
            </button>
          )}
        </div>
      )}
    </div>
  )
}
