import React, { useState, useEffect } from 'react'
import {
  api,
  labels,
  stages,
  fmt,
  pretty,
  short,
  Json,
  Provider,
  StageSelect,
  Save,
  poll,
  Spinner,
  config,
} from './common'
function Settings({ s, save, meta }) {
  const [policy, set] = useState(s.policy),
    [model, name] = useState(s.release.configs.analyze.model)
  const rate = policy.rates[model] || { currency: 'CNY' }
  function price(p) {
    set({ ...policy, rates: { ...policy.rates, [model]: { ...rate, ...p } } })
  }
  return (
    <>
      <h1>系统设置</h1>
      <div className="columns">
        <section className="card padded stack">
          <h3>{meta.hosted ? '云端新项目限制' : '客户任务限制'}</h3>
          {meta.hosted && (
            <small>云端分段执行，每次处理一个章节。并发和自动修正轮数仅适用于客户任务队列。</small>
          )}
          {Object.entries({
            parallel: '并发章节',
            rounds: '每次评审最多修正轮数',
            retries: '网关重试次数',
            minutes: '最长运行时间（分钟）',
            maxCalls: '最多模型调用次数',
            budget: '预算上限',
          }).map(([k, v]) => (
            <label key={k}>
              {v}
              <input
                type="number"
                min="0"
                value={policy[k]}
                onChange={(e) => set({ ...policy, [k]: +e.target.value })}
              />
            </label>
          ))}
          <label>
            预算币种
            <select value={policy.currency} onChange={(e) => set({ ...policy, currency: e.target.value })}>
              <option>CNY</option>
              <option>USD</option>
            </select>
          </label>
          <small>时间、调用或预算设为 0 时不限。启用预算且存在未知费用时暂停后续调用。</small>
        </section>
        <section className="card padded stack">
          <h3>模型单价</h3>
          <small>每百万 Token，缓存计价缺失时保留未知费用。</small>
          <label>
            模型名称
            <input list="models" value={model} onChange={(e) => name(e.target.value)} />
          </label>
          <datalist id="models">
            {Object.keys(policy.rates).map((k) => (
              <option key={k}>{k}</option>
            ))}
          </datalist>
          <label>
            币种
            <select value={rate.currency} onChange={(e) => price({ currency: e.target.value })}>
              <option>CNY</option>
              <option>USD</option>
            </select>
          </label>
          {Object.entries({ input: '输入', output: '输出', cache: '缓存读取', write: '缓存写入' }).map(
            ([k, v]) => (
              <label key={k}>
                {v}
                <input
                  type="number"
                  step="any"
                  min="0"
                  placeholder="未知"
                  value={rate[k] ?? ''}
                  onChange={(e) => price({ [k]: e.target.value === '' ? null : +e.target.value })}
                />
              </label>
            ),
          )}
          <button
            onClick={() => {
              let rates = { ...policy.rates }
              delete rates[model]
              set({ ...policy, rates })
            }}
          >
            移除该模型价格
          </button>
        </section>
      </div>
      <div className="end">
        <button className="primary" onClick={() => save('settings', policy, '已保存，新建项目生效')}>
          保存设置
        </button>
      </div>
      <section className="card padded">
        <h3>访问审计</h3>
        <Json title="最近 100 次操作" value={s.audit} />
      </section>
    </>
  )
}
function Releases({ s, reports, save, meta, act, navigate }) {
  const [cfg, set] = useState(s.release.configs),
    [stage, choose] = useState('analyze'),
    [name, title] = useState(''),
    [response, show] = useState(''),
    [compare, select] = useState('')
  const c = cfg[stage],
    update = (v) => set({ ...cfg, [stage]: v })
  return (
    <>
      <div className="between wrap">
        <h1>模型与 Prompt</h1>
        <button onClick={() => navigate('settings')}>配置单价</button>
      </div>
      <div className="columns">
        <section className="card padded stack">
          <h3>编辑候选版本</h3>
          <StageSelect value={stage} change={choose} />
          <Provider c={c} change={update} meta={meta} stage={stage} compact />
          <label>
            采样温度（0–1）
            <input
              type="number"
              min="0"
              max="1"
              step=".1"
              value={c.temperature ?? ''}
              placeholder="网关默认"
              onChange={(e) =>
                update({ ...c, temperature: e.target.value === '' ? undefined : +e.target.value })
              }
            />
          </label>
          <label>
            基础 Prompt
            <textarea
              rows={9}
              value={c.template || meta.prompts[stage]}
              onChange={(e) => update({ ...c, template: e.target.value })}
            />
          </label>
          <label>
            补充要求
            <textarea rows={3} value={c.prompt} onChange={(e) => update({ ...c, prompt: e.target.value })} />
          </label>
          <button
            disabled={c.provider === 'offline'}
            onClick={() =>
              act(async () => {
                const r = await api('probe', {
                  provider: c.provider,
                  model: c.model,
                  temperature: c.temperature,
                })
                show('连接成功，耗时 ' + r.ms + ' ms')
              })
            }
          >
            测试模型连接
          </button>
          {response && <span>{response}</span>}
          <label>
            版本名称
            <input value={name} onChange={(e) => title(e.target.value)} placeholder="例如　加强时限核验" />
          </label>
          <button
            className="primary"
            disabled={!name.trim()}
            onClick={() => save('releases', { name, configs: cfg }, '候选已保存，请前往测评中心验证')}
          >
            保存五个 Agent 的候选配置
          </button>
        </section>
        <section className="card padded stack">
          <h3>版本管理</h3>
          <p>当前版本　{s.release.name || '系统默认'}</p>
          <small>选择版本对比配置。通过至少两个样本的端到端测评后方可发布，切换只影响新任务。</small>
          {s.release.id !== 'default' && (
            <button onClick={() => save('activate', { id: 'default' }, '已恢复系统默认配置')}>
              恢复系统默认配置
            </button>
          )}
          {s.releases.map((v) => {
            const tests = reports.filter((r) => r.release === v.id && r.stage === 'e2e')
            return (
              <div key={v.id} className="stack smallgap release">
                <b>
                  {v.name}　
                  <small>
                    {short(v.id)}　{fmt(v.created)}
                  </small>
                </b>
                <div className="flex wrap">
                  <button onClick={() => select(compare === v.id ? '' : v.id)}>对比</button>
                  <button onClick={() => set(v.configs)}>载入编辑</button>
                  <button onClick={() => navigate('eval')}>测评</button>
                </div>
                {tests.map((r) => (
                  <button
                    className="mini"
                    key={r.id}
                    disabled={s.release.id === v.id}
                    onClick={() => save('activate', { id: v.id, report: r.id }, '已切换发布版本')}
                  >
                    发布或回滚　{short(r.id)} · {r.score ?? '失败'}
                  </button>
                ))}
                {compare === v.id && (
                  <div className="io">
                    <Json open title="已发布" value={s.release.configs[stage]} />
                    <Json open title="所选版本" value={v.configs[stage]} />
                  </div>
                )}
              </div>
            )
          })}
        </section>
      </div>
    </>
  )
}
function Datasets({ ds, p, act, save }) {
  const [item, set] = useState(null),
    [draft, edit] = useState(null),
    [text, type] = useState(''),
    [confirmed, confirm] = useState(false)
  return (
    <>
      <h1>数据集管理</h1>
      <div className="columns">
        <section className="card padded stack">
          <h3>固定样本　{ds.length}</h3>
          {ds.map((d) => (
            <button
              className="between"
              key={d.id}
              onClick={() => act(async () => set(await api('datasets/' + d.id)))}
            >
              {d.name}
              <small>
                {d.builtin ? '模拟' : '已冻结'} · {short(d.revision)}
              </small>
            </button>
          ))}
          {item && (
            <>
              <p>{item.name}</p>
              <Json value={item.expected} title="参考答案" open />
              <Json value={item.fixtures} title="固定输入" />
              <Json value={item.markdown} title="原文" />
            </>
          )}
        </section>
        <section className="card padded stack">
          <h3>从项目创建</h3>
          <p>{p.name}</p>
          <small>请在工作台选择已完成目录评审和写作的项目。原文和输入快照会随样本保存。</small>
          <button
            disabled={!p.active.write}
            onClick={() =>
              act(async () => {
                const c = await api('projects/' + p.id + '/candidate')
                edit(c)
                type(pretty(c.expected))
                confirm(false)
              })
            }
          >
            提取候选标注
          </button>
          {draft && (
            <>
              <Json title="核对原文" value={draft.sections} />
              <label>
                人工核对参考答案
                <textarea className="code" rows={12} value={text} onChange={(e) => type(e.target.value)} />
              </label>
              <label className="check">
                <input type="checkbox" checked={confirmed} onChange={(e) => confirm(e.target.checked)} />
                确认资料已授权、已脱敏并完成核对
              </label>
              <button
                className="primary"
                disabled={!confirmed}
                onClick={() =>
                  act(async () =>
                    save('datasets', { ...draft, expected: JSON.parse(text), confirmed }, '已冻结固定样本'),
                  )
                }
              >
                冻结新版本
              </button>
            </>
          )}
        </section>
      </div>
    </>
  )
}
function Evaluations({ s, ds, reports, meta, busy, act, load }) {
  const [stage, choose] = useState('e2e'),
    [c, change] = useState(config(meta)),
    [selected, pick] = useState(['demo-campus', 'demo-maintenance']),
    [baseline, base] = useState(''),
    [release, use] = useState(''),
    [report, set] = useState(null),
    [calls, show] = useState(null)
  async function run() {
    const id = await poll(
      await api('evaluations', {
        stage,
        config: release ? {} : c,
        datasets: selected,
        baseline: baseline || undefined,
        release: release || undefined,
      }),
    )
    await load()
    set(await api('evaluations/' + id))
    show(null)
  }
  return (
    <>
      <h1>测评中心</h1>
      <div className="columns">
        <section className="card padded stack">
          <h3>创建实验</h3>
          <StageSelect
            value={stage}
            all
            change={(v) => {
              choose(v)
              base('')
            }}
          />
          <label>
            执行配置
            <select value={release} onChange={(e) => use(e.target.value)}>
              <option value="">自定义实验</option>
              {s.releases.map((r) => (
                <option value={r.id} key={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
          {!release && <Provider meta={meta} c={c} change={change} stage={stage} />}
          <h3>固定样本</h3>
          {ds.map((d) => (
            <label className="check" key={d.id}>
              <input
                type="checkbox"
                checked={selected.includes(d.id)}
                onChange={(e) =>
                  pick(e.target.checked ? [...selected, d.id] : selected.filter((k) => k !== d.id))
                }
              />
              {d.name}
            </label>
          ))}
          <label>
            对比基线
            <select value={baseline} onChange={(e) => base(e.target.value)}>
              <option value="">不对比</option>
              {reports
                .filter((r) => r.stage === stage)
                .map((r) => (
                  <option value={r.id} key={r.id}>
                    {short(r.id)}　{r.config.model}　{fmt(r.updated)}
                  </option>
                ))}
            </select>
          </label>
          <Save click={() => act(run)} disabled={!selected.length} busy={busy}>
            运行测评
          </Save>
        </section>
        <section className="card padded stack">
          <h3>实验报告</h3>
          <select
            value={report?.id || ''}
            onChange={(e) => {
              const v = e.target.value
              show(null)
              if (v) act(async () => set(await api('evaluations/' + v)))
              else set(null)
            }}
          >
            <option value="">选择历史报告</option>
            {reports.map((r) => (
              <option key={r.id} value={r.id}>
                {labels[r.stage]} / {short(r.id)} / {r.score ?? '失败'} / {fmt(r.updated)}
              </option>
            ))}
          </select>
          {report ? (
            <>
              <h3>
                {labels[report.stage]}　{report.score ?? '无效'}{' '}
                {report.delta != null ? '　变化 ' + report.delta : ''}
              </h3>
              <small>
                {report.config.model}　{report.cases.length} 份　失败 {report.failures} 份　P50 / P95　
                {report.latency?.join(' / ')} ms
              </small>
              {report.cases.map((x) => (
                <div key={x.dataset}>
                  <b>
                    {x.name}　{x.score ?? '失败'}
                  </b>
                  <p className="amber">{x.error}</p>
                  <table className="gridtable">
                    <tbody>
                      {Object.entries(x.metrics).map(([k, v]) => (
                        <tr key={k}>
                          <td>{k}</td>
                          <td>{v.total ? v.score + '%' : '不适用'}</td>
                          <td className={v.delta < 0 ? 'amber' : ''}>{v.delta ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <Json value={x.metrics} title="逐项明细" />
                  <Json title="用量与费用" value={x.usage} />
                  <Json value={x.results} title="各步输入输出" />
                  {x.run && (
                    <button onClick={() => act(async () => show(await api('runs/' + x.run)))}>
                      调用记录
                    </button>
                  )}
                </div>
              ))}
              <Json open value={calls} title="测评调用" />
            </>
          ) : (
            <p className="muted">选择已有实验，或在左侧发起测评。</p>
          )}
        </section>
      </div>
    </>
  )
}
function Issue({ i, save, go, openVersion }) {
  const [item, set] = useState({ state: i.state || '待处理', owner: i.owner || '', note: i.note || '' })
  return (
    <section className="card padded stack">
      <div className="between wrap">
        <b>
          {labels[i.stage]} → {labels[i.target]}　{i.node}　{i.source}
        </b>
        <small>{fmt(i.updated)}</small>
      </div>
      <p>{i.message}</p>
      <p className="muted">{i.suggestion}</p>
      <div className="flex wrap">
        <select value={item.state} onChange={(e) => set({ ...item, state: e.target.value })}>
          {['待处理', '修复中', '已复核'].map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <input
          placeholder="责任人"
          value={item.owner}
          onChange={(e) => set({ ...item, owner: e.target.value })}
        />
        <input
          placeholder="复核依据"
          value={item.note}
          onChange={(e) => set({ ...item, note: e.target.value })}
        />
        <button onClick={() => save('issues/' + i.id, item, '已保存问题状态')}>保存</button>
        <button onClick={() => openVersion(i.version)}>查看现场</button>
        {i.project && <button onClick={() => go(i.project, 'datasets')}>转为样本</button>}
      </div>
    </section>
  )
}
export function Manage(props) {
  const { page, act } = props
  const [data, set] = useState(null),
    [note, say] = useState('')
  async function load() {
    const [s, reports, ds, issues] = await Promise.all(
      ['settings', 'evaluations', 'datasets', 'issues'].map((k) => api(k)),
    )
    set({ s, reports, ds, issues })
  }
  useEffect(() => {
    load().catch((e) => say(e.message))
  }, [])
  const save = (path, body, msg) =>
    act(async () => {
      await api(path, body)
      await load()
      say(msg)
    })
  if (!data) return note || <Spinner />
  const Page = { settings: Settings, datasets: Datasets, config: Releases, eval: Evaluations }[page]
  return (
    <div className="stack studio">
      {note && <p className="notice">{note}</p>}
      {Page ? (
        <Page {...props} {...data} load={load} save={save} />
      ) : (
        <>
          <h1>问题库</h1>
          {!data.issues.length && <p>暂无评审问题。</p>}
          {data.issues.map((i) => (
            <Issue {...props} key={i.id} i={i} save={save} />
          ))}
        </>
      )}
    </div>
  )
}
