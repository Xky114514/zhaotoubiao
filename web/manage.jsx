import React, { useState, useEffect, useMemo } from 'react'
import {
  CheckCircle2,
  AlertTriangle,
  FlaskConical,
  Database,
  ShieldCheck,
  Coins,
  Sliders,
  Plus,
  Trash2,
  ArrowUpRight,
  Search,
  Inbox,
  Rocket,
  Bug,
} from 'lucide-react'
import {
  api,
  labels,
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
  PageHeader,
  EmptyState,
  ConfirmModal,
  Tip,
} from './common'

/* ============================================================================
 * 1. 系统设置 (运行策略 | 模型计价 | 审计日志)
 * ============================================================================ */
function Settings({ s, save, meta }) {
  const [tab, setTab] = useState('policy')
  const [policy, set] = useState(s.policy)
  const [model, setModel] = useState(Object.keys(s.policy.rates || {})[0] || s.release.configs.analyze.model)
  const [delModel, setDelModel] = useState('')
  const [auditQ, setAuditQ] = useState('')
  const [auditResult, setAuditResult] = useState('')

  useEffect(() => {
    set(s.policy)
  }, [s.policy])

  const dirty = JSON.stringify(policy) !== JSON.stringify(s.policy)
  const rateEntries = Object.entries(policy.rates || {})
  const rate = policy.rates?.[model] || { currency: 'CNY' }

  function updateRate(patch) {
    if (!model.trim()) return
    set({ ...policy, rates: { ...policy.rates, [model.trim()]: { ...rate, ...patch } } })
  }

  const auditRows = useMemo(() => {
    const list = Array.isArray(s.audit) ? s.audit : []
    return list.filter((row) => {
      if (auditResult === 'ok' && row.allowed === false) return false
      if (auditResult === 'deny' && row.allowed !== false) return false
      if (auditQ.trim()) {
        const hay = [row.who, row.action, row.target].join(' ').toLowerCase()
        if (!hay.includes(auditQ.trim().toLowerCase())) return false
      }
      return true
    })
  }, [s.audit, auditQ, auditResult])

  return (
    <>
      <PageHeader
        title="系统设置"
        badge={dirty ? <span className="badge warn">有未保存修改</span> : null}
        tip="集中管理任务运行策略、各模型 Token 计价标准以及管理后台访问审计日志。"
      >
        {tab !== 'audit' && (
          <button
            className="primary"
            disabled={!dirty}
            onClick={() => save('settings', policy, '系统设置已保存，对新任务生效')}
          >
            保存设置
          </button>
        )}
      </PageHeader>

      <div className="seg-tabs">
        <button className={tab === 'policy' ? 'on' : ''} onClick={() => setTab('policy')}>
          <Sliders size={14} /> 运行策略
        </button>
        <button className={tab === 'rates' ? 'on' : ''} onClick={() => setTab('rates')}>
          <Coins size={14} /> 模型计价 ({rateEntries.length})
        </button>
        <button className={tab === 'audit' ? 'on' : ''} onClick={() => setTab('audit')}>
          <ShieldCheck size={14} /> 审计日志 ({s.audit?.length || 0})
        </button>
      </div>

      {tab === 'policy' && (
        <section className="card padded stack">
          <div className="between wrap">
            <h3>{meta.hosted ? '云端任务限制策略' : '任务执行限制策略'}</h3>
            <small>时间、调用次数或预算设为 0 表示不限制</small>
          </div>
          <div className="form-grid-2">
            {Object.entries({
              rounds: '每次评审最多修正轮数',
              retries: '模型网关重试次数',
              minutes: '单任务最长运行时间（分钟）',
              maxCalls: '单任务最多模型调用次数',
              budget: '单任务预算上限',
            }).map(([k, label]) => (
              <label key={k}>
                {label}
                <input
                  type="number"
                  min="0"
                  value={policy[k] ?? 0}
                  onChange={(e) => set({ ...policy, [k]: +e.target.value })}
                />
              </label>
            ))}
            <label>
              <span className="flex smallgap">
                预算币种
                <Tip text="启用预算上限且存在未知单价的模型调用时，系统会自动暂停后续调用以防超支。" />
              </span>
              <select value={policy.currency} onChange={(e) => set({ ...policy, currency: e.target.value })}>
                <option value="CNY">CNY（人民币）</option>
                <option value="USD">USD（美元）</option>
              </select>
            </label>
          </div>
        </section>
      )}

      {tab === 'rates' && (
        <div className="columns">
          <section className="card padded stack">
            <div className="between wrap">
              <h3>已配置模型单价</h3>
              <button
                className="mini"
                onClick={() => {
                  setModel('')
                }}
              >
                <Plus size={13} /> 新增模型
              </button>
            </div>
            {rateEntries.length ? (
              <div className="tabscroll">
                <table className="gridtable selectable">
                  <thead>
                    <tr>
                      <th>模型名称</th>
                      <th>币种</th>
                      <th>输入 / 1M</th>
                      <th>输出 / 1M</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rateEntries.map(([name, r]) => (
                      <tr
                        key={name}
                        className={model === name ? 'selected-row' : ''}
                        onClick={() => setModel(name)}
                      >
                        <td className="mono">{name}</td>
                        <td>{r.currency || 'CNY'}</td>
                        <td>{r.input ?? '—'}</td>
                        <td>{r.output ?? '—'}</td>
                        <td>
                          <button
                            className="mini"
                            aria-label={'删除 ' + name}
                            onClick={(e) => {
                              e.stopPropagation()
                              setDelModel(name)
                            }}
                          >
                            <Trash2 size={13} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState icon={Coins} title="尚未配置模型单价" hint="在右侧添加模型计价后点击右上角保存。" />
            )}
          </section>

          <section className="card padded stack">
            <div className="between wrap">
              <h3>{policy.rates?.[model] ? '编辑模型单价' : '新增模型单价'}</h3>
              <small>单位：每百万 Token</small>
            </div>
            <label>
              模型名称
              <input
                list="models"
                placeholder="例如 claude-sonnet-4-6 / gpt-5.4"
                value={model}
                onChange={(e) => setModel(e.target.value)}
              />
            </label>
            <datalist id="models">
              {Object.keys(policy.rates || {}).map((k) => (
                <option key={k}>{k}</option>
              ))}
            </datalist>
            <label>
              币种
              <select value={rate.currency || 'CNY'} onChange={(e) => updateRate({ currency: e.target.value })}>
                <option value="CNY">CNY</option>
                <option value="USD">USD</option>
              </select>
            </label>
            <div className="form-grid-2">
              {Object.entries({ input: '输入单价', output: '输出单价', cache: '缓存读取', write: '缓存写入' }).map(
                ([k, label]) => (
                  <label key={k}>
                    {label}
                    <input
                      type="number"
                      step="any"
                      min="0"
                      placeholder="未配置"
                      value={rate[k] ?? ''}
                      onChange={(e) => updateRate({ [k]: e.target.value === '' ? null : +e.target.value })}
                    />
                  </label>
                ),
              )}
            </div>
          </section>
        </div>
      )}

      {tab === 'audit' && (
        <section className="card padded stack">
          <div className="between wrap">
            <div className="flex smallgap">
              <h3>访问审计记录</h3>
              <span className="count">{auditRows.length}</span>
            </div>
            <div className="flex wrap filters">
              <input
                aria-label="搜索审计日志"
                placeholder="搜索角色、动作、路径"
                value={auditQ}
                onChange={(e) => setAuditQ(e.target.value)}
              />
              <select
                aria-label="审计结果"
                value={auditResult}
                onChange={(e) => setAuditResult(e.target.value)}
              >
                <option value="">全部结果</option>
                <option value="ok">允许</option>
                <option value="deny">拒绝</option>
              </select>
            </div>
          </div>
          {auditRows.length ? (
            <div className="tabscroll">
              <table className="gridtable">
                <thead>
                  <tr>
                    <th>时间</th>
                    <th>角色 / 操作人</th>
                    <th>动作</th>
                    <th>目标路径</th>
                    <th>结果</th>
                  </tr>
                </thead>
                <tbody>
                  {auditRows.slice(0, 100).map((row, idx) => (
                    <tr key={row.id || idx}>
                      <td>{fmt(row.updated || row.created)}</td>
                      <td>
                        <span className="badge gray">{row.who || 'system'}</span>
                      </td>
                      <td className="mono">{row.action}</td>
                      <td className="mono">{row.target}</td>
                      <td>
                        <span className={'badge ' + (row.allowed === false ? 'err' : 'live')}>
                          {row.allowed === false ? '拒绝' : '允许'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState icon={ShieldCheck} title="暂无匹配的审计日志" />
          )}
          <Json title="查看原始审计 JSON" value={auditRows.slice(0, 100)} />
        </section>
      )}

      {delModel && (
        <ConfirmModal
          danger
          title={`移除模型单价「${delModel}」？`}
          message="移除后需点击“保存设置”生效；该模型的新调用将标记为费用未知。"
          confirmText="确认移除"
          onConfirm={() => {
            const rates = { ...policy.rates }
            delete rates[delModel]
            set({ ...policy, rates })
            if (model === delModel) setModel(Object.keys(rates)[0] || '')
          }}
          close={() => setDelModel('')}
        />
      )}
    </>
  )
}

/* ============================================================================
 * 2. 模型与 Prompt (Releases)
 * ============================================================================ */
function Releases({ s, reports, save, meta, act, navigate, goTo, navCtx, clearNavCtx, notify }) {
  const [cfg, set] = useState(s.release.configs),
    [stage, choose] = useState('a2'),
    [name, title] = useState(''),
    [response, show] = useState(''),
    [compare, select] = useState(''),
    [confirmAction, setConfirmAction] = useState(null)

  const focusId = navCtx?.configFocusId || ''

  useEffect(() => {
    if (navCtx?.configDraft) {
      const { stage: sKey, cfg: draftCfg } = navCtx.configDraft
      if (sKey) choose(sKey)
      if (draftCfg && sKey) {
        set((prev) => ({ ...prev, [sKey]: { ...(prev[sKey] || {}), ...draftCfg } }))
        notify?.(`已载入「${meta.roleNames?.[sKey] || sKey}」调试配置，请命名后保存为候选版本`)
      }
      clearNavCtx?.()
    }
  }, [navCtx?.configDraft])

  const fallback = stage === 'plan' ? 'outline' : 'analyze'
  const c = cfg[stage] || { ...cfg[fallback], template: meta.prompts[stage] }
  const update = (v) => set({ ...cfg, [stage]: v })
  const roleEntries = Object.entries(meta.roleNames || {})

  return (
    <>
      <PageHeader
        title="模型与 Prompt"
        badge={<span className="badge live">当前生效 · {s.release.name || '系统默认'}</span>}
        tip="按 Agent 角色分别配置模型、温度与提示词。采用方案二索引检索架构：目录 AI 索引选片 → 程序精准取片 → A2/A3 并行抽取与防飘移校验。"
      >
        <button onClick={() => navigate('settings')}>
          <Coins size={15} /> 模型计价
        </button>
      </PageHeader>

      <div className="flow-bar">
        <span className="fstep">
          <span className="fnum">1</span> 编辑各 Agent 配置
        </span>
        <span className="fsep">→</span>
        <span className="fstep">
          <span className="fnum">2</span> 保存为候选版本
        </span>
        <span className="fsep">→</span>
        <span className="fstep">
          <span className="fnum">3</span> 端到端测评验证（≥2 样本）
        </span>
        <span className="fsep">→</span>
        <span className="fstep">
          <span className="fnum">4</span> 确认发布上线
        </span>
      </div>

      <div className="columns">
        <section className="card padded stack">
          <div className="between wrap">
            <h3>编辑候选配置</h3>
            <div className="seg-tabs">
              {roleEntries.map(([id, label]) => (
                <button key={id} className={stage === id ? 'on' : ''} onClick={() => choose(id)}>
                  {label}
                </button>
              ))}
            </div>
          </div>

          <Provider c={c} change={update} meta={meta} stage={stage} compact />

          <div className="form-grid-2">
            <label>
              <span className="flex smallgap">
                采样温度（0–1）
                <Tip text="食材配送结构化抽取建议设为 0 以保证字段与表格稳定输出，留空则使用默认 0。" />
              </span>
              <input
                type="number"
                min="0"
                max="1"
                step=".1"
                value={c.temperature ?? ''}
                placeholder="默认 0（推荐）"
                onChange={(e) =>
                  update({ ...c, temperature: e.target.value === '' ? undefined : +e.target.value })
                }
              />
            </label>
            <label>
              网关连通性测试
              <button
                disabled={c.provider === 'offline'}
                onClick={() =>
                  act(async () => {
                    const r = await api('probe', {
                      provider: c.provider,
                      model: c.model,
                      temperature: c.temperature,
                    })
                    show(`连接正常 · ${r.ms} ms`)
                    notify?.(`模型连通测试通过 (${r.ms} ms)`)
                  })
                }
              >
                测试连接 {response ? `(${response})` : ''}
              </button>
            </label>
          </div>

          <label>
            <span className="flex smallgap">
              {['a2', 'a3'].includes(stage) ? '正文抽取 Prompt' : '基础 Prompt'}
              {['a2', 'a3'].includes(stage) && (
                <Tip text="系统先按文档多级标题生成目录索引，由 AI 选出目标分片，再将命中原文送入该 Prompt 进行结构化抽取。" />
              )}
            </span>
            <textarea
              rows={9}
              value={c.template || meta.prompts[stage] || ''}
              onChange={(e) => update({ ...c, template: e.target.value })}
            />
          </label>
          <label>
            补充策略指令（可选）
            <textarea
              rows={2}
              placeholder="追加临时规则或行业约束，不覆盖基础 Prompt"
              value={c.prompt || ''}
              onChange={(e) => update({ ...c, prompt: e.target.value })}
            />
          </label>

          <div className="flex wrap" style={{ alignItems: 'flex-end' }}>
            <label style={{ flex: 1 }}>
              候选版本名称
              <input value={name} onChange={(e) => title(e.target.value)} placeholder="例如：食材配送评分表强化版" />
            </label>
            <button
              className="primary"
              disabled={!name.trim()}
              onClick={() => {
                save('releases', { name, configs: cfg }, '候选版本已保存，可前往测评中心验证')
                title('')
              }}
            >
              保存候选版本
            </button>
          </div>
        </section>

        <section className="card padded stack">
          <div className="between wrap">
            <h3>版本发布记录 ({s.releases.length})</h3>
            {s.release.id !== 'default' && (
              <button
                className="mini"
                onClick={() =>
                  setConfirmAction({
                    title: '恢复系统默认配置？',
                    message: '新发起的标书分析任务将回退到系统内置默认模型与 Prompt，不影响历史任务结果。',
                    confirmText: '确认恢复默认',
                    danger: true,
                    run: () => save('activate', { id: 'default' }, '已恢复系统默认配置'),
                  })
                }
              >
                恢复系统默认
              </button>
            )}
          </div>

          {!s.releases.length && (
            <EmptyState
              icon={Rocket}
              title="暂无自定义候选版本"
              hint="在左侧编辑并命名保存后，即可进入端到端测评与灰度发布。"
            />
          )}

          {s.releases.map((v) => {
            const isLive = s.release.id === v.id
            const tests = reports.filter((r) => r.release === v.id && r.stage === 'e2e')
            return (
              <div
                key={v.id}
                className={'stack smallgap release ' + (focusId === v.id ? 'focused' : '')}
              >
                <div className="between wrap">
                  <div className="flex wrap smallgap">
                    <b>{v.name}</b>
                    {isLive && <span className="badge live">当前生效</span>}
                    <span className="badge gray mono">{short(v.id)}</span>
                  </div>
                  <small>{fmt(v.created)}</small>
                </div>
                <div className="flex wrap smallgap">
                  <button className="mini" onClick={() => select(compare === v.id ? '' : v.id)}>
                    {compare === v.id ? '收起对比' : '配置对比'}
                  </button>
                  <button
                    className="mini"
                    onClick={() => {
                      set(v.configs)
                      notify?.(`已载入「${v.name}」到编辑器`)
                    }}
                  >
                    载入编辑
                  </button>
                  <button className="mini" onClick={() => goTo('eval', { evalReleaseId: v.id })}>
                    <FlaskConical size={13} /> 去测评
                  </button>
                  {tests.map((r) => (
                    <button
                      className={'mini ' + (isLive ? '' : 'primary')}
                      key={r.id}
                      disabled={isLive}
                      onClick={() =>
                        setConfirmAction({
                          title: `发布版本「${v.name}」？`,
                          message: `将依据端到端测评报告 ${short(r.id)}（得分 ${r.score ?? '失败'}）把线上默认版本切换为「${v.name}」。仅影响后续新建任务。`,
                          confirmText: '确认发布上线',
                          danger: false,
                          run: () => save('activate', { id: v.id, report: r.id }, `已发布上线：${v.name}`),
                        })
                      }
                    >
                      <Rocket size={13} /> {isLive ? '已上线' : `发布 · 测评 ${r.score ?? '失败'}`}
                    </button>
                  ))}
                </div>
                {compare === v.id && (
                  <div className="io">
                    <Json open title={`当前生效 (${meta.roleNames?.[stage] || stage})`} value={s.release.configs[stage]} />
                    <Json open title={`所选版本 (${meta.roleNames?.[stage] || stage})`} value={v.configs[stage]} />
                  </div>
                )}
              </div>
            )
          })}
        </section>
      </div>

      {confirmAction && (
        <ConfirmModal
          title={confirmAction.title}
          message={confirmAction.message}
          confirmText={confirmAction.confirmText}
          danger={confirmAction.danger}
          onConfirm={confirmAction.run}
          close={() => setConfirmAction(null)}
        />
      )}
    </>
  )
}

/* ============================================================================
 * 3. 数据集管理 (Datasets)
 * ============================================================================ */
function Datasets({ ds, p, projects = [], act, save, navCtx, clearNavCtx }) {
  const [item, set] = useState(null),
    [previewTab, setPreviewTab] = useState('expected'),
    [q, setQ] = useState(''),
    [kind, setKind] = useState(''),
    [draft, edit] = useState(null),
    [text, type] = useState(''),
    [confirmed, confirm] = useState(false)

  const eligibleProjects = useMemo(
    () => projects.filter((pr) => (pr.engine === 4 ? pr.status === 'done' : pr.status === 'done')),
    [projects],
  )

  const [sourceProj, setSourceProj] = useState(
    navCtx?.datasetProjectId || (p?.status === 'done' ? p.id : eligibleProjects[0]?.id || p?.id || ''),
  )

  useEffect(() => {
    if (navCtx?.datasetProjectId) {
      setSourceProj(navCtx.datasetProjectId)
      clearNavCtx?.()
    }
  }, [navCtx?.datasetProjectId])

  const filteredDs = useMemo(
    () =>
      ds.filter((d) => {
        const tag = d.engine === 4 ? 'v4' : d.builtin ? 'builtin' : 'frozen'
        if (kind && kind !== tag) return false
        if (q.trim() && !`${d.name} ${d.id}`.toLowerCase().includes(q.trim().toLowerCase())) return false
        return true
      }),
    [ds, q, kind],
  )

  const selectedProjObj = projects.find((pr) => pr.id === sourceProj) || (sourceProj === p?.id ? p : null)
  const canExtract = !!selectedProjObj && selectedProjObj.status === 'done'

  return (
    <>
      <PageHeader
        title="数据集管理"
        badge={<span className="count">{ds.length} 份样本</span>}
        tip="维护冻结的标准测试样本供测评中心回归验证。支持从任意已完成的历史项目提取候选标注并人工核对入库。"
      />

      <div className="columns">
        <section className="card padded stack">
          <div className="between wrap">
            <h3>标准样本库</h3>
            <div className="flex smallgap filters">
              <input
                aria-label="搜索样本"
                placeholder="搜索样本名称"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
              <select aria-label="样本类型" value={kind} onChange={(e) => setKind(e.target.value)}>
                <option value="">全部类型</option>
                <option value="v4">分包参考</option>
                <option value="builtin">内置模拟</option>
                <option value="frozen">人工冻结</option>
              </select>
            </div>
          </div>

          <div className="sample-list">
            {filteredDs.map((d) => (
              <button
                className={'sample-item ' + (item?.id === d.id ? 'on' : '')}
                key={d.id}
                onClick={() =>
                  act(async () => {
                    set(await api('datasets/' + d.id))
                    setPreviewTab('expected')
                  })
                }
              >
                <span>{d.name}</span>
                <span className="flex smallgap">
                  <span className={'badge ' + (d.engine === 4 ? 'info' : d.builtin ? 'gray' : 'live')}>
                    {d.engine === 4 ? '分包参考' : d.builtin ? '内置模拟' : '已冻结'}
                  </span>
                  <small className="mono">{short(d.revision)}</small>
                </span>
              </button>
            ))}
            {!filteredDs.length && <EmptyState icon={Database} title="无匹配样本" />}
          </div>

          {item && (
            <div className="stack smallgap" style={{ paddingTop: 10, borderTop: '1px solid var(--line)' }}>
              <div className="between wrap">
                <b>{item.name}</b>
                <div className="seg-tabs">
                  <button
                    className={previewTab === 'expected' ? 'on' : ''}
                    onClick={() => setPreviewTab('expected')}
                  >
                    参考答案
                  </button>
                  {item.markdown && (
                    <button
                      className={previewTab === 'markdown' ? 'on' : ''}
                      onClick={() => setPreviewTab('markdown')}
                    >
                      招标原文
                    </button>
                  )}
                  {item.fixtures && (
                    <button
                      className={previewTab === 'fixtures' ? 'on' : ''}
                      onClick={() => setPreviewTab('fixtures')}
                    >
                      固定输入
                    </button>
                  )}
                </div>
              </div>
              {previewTab === 'expected' && <Json value={item.expected} title="参考答案结构" open />}
              {previewTab === 'markdown' && <Json value={item.markdown} title="招标原文 Markdown" open />}
              {previewTab === 'fixtures' && <Json value={item.fixtures} title="各步骤固定输入" open />}
            </div>
          )}
        </section>

        <section className="card padded stack">
          <div className="between wrap">
            <h3>从项目沉淀新样本</h3>
            <Tip text="独立选择任意已完成项目，提取原文快照与候选标注；经人工核对确认后冻结为回归样本。" />
          </div>

          <label>
            来源项目（仅已完成项目可提取）
            <select value={sourceProj} onChange={(e) => setSourceProj(e.target.value)}>
              {!projects.length && <option value="">暂无可用项目</option>}
              {projects.map((pr) => (
                <option key={pr.id} value={pr.id} disabled={pr.status !== 'done'}>
                  {pr.name} {pr.status === 'done' ? '（已完成）' : `（${pr.status}）`}
                </option>
              ))}
            </select>
          </label>

          <button
            disabled={!canExtract}
            onClick={() =>
              act(async () => {
                const c = await api('projects/' + sourceProj + '/candidate')
                edit(c)
                type(pretty(c.expected))
                confirm(false)
              })
            }
          >
            提取候选标注
          </button>

          {draft ? (
            <>
              <Json title="核对原文章节快照" value={draft.sections} />
              <label>
                人工核对参考答案（JSON）
                <textarea className="code" rows={11} value={text} onChange={(e) => type(e.target.value)} />
              </label>
              <label className="check">
                <input type="checkbox" checked={confirmed} onChange={(e) => confirm(e.target.checked)} />
                已确认数据脱敏、授权合规且标注准确
              </label>
              <button
                className="primary"
                disabled={!confirmed}
                onClick={() =>
                  act(async () => {
                    await save('datasets', { ...draft, expected: JSON.parse(text), confirmed }, '已冻结为标准样本')
                    edit(null)
                    confirm(false)
                  })
                }
              >
                冻结并入库
              </button>
            </>
          ) : (
            <EmptyState
              icon={Database}
              title="等待提取"
              hint={canExtract ? '点击“提取候选标注”开始核对并入库。' : '请先在上方选择一个已完成的项目。'}
            />
          )}
        </section>
      </div>
    </>
  )
}

/* ============================================================================
 * 4. 测评中心 (Evaluations)
 * ============================================================================ */
function Evaluations({ s, ds, reports, meta, busy, act, load, goTo, navCtx, clearNavCtx, notify }) {
  const [stage, choose] = useState('e2e'),
    [c, change] = useState(config(meta)),
    [selected, pick] = useState(() => ds.slice(0, 2).map((d) => d.id)),
    [baseline, base] = useState(''),
    [release, setRelease] = useState(navCtx?.evalReleaseId || ''),
    [report, set] = useState(null),
    [calls, show] = useState(null)

  useEffect(() => {
    if (navCtx?.evalReleaseId) {
      setRelease(navCtx.evalReleaseId)
      choose('e2e')
      clearNavCtx?.()
    }
  }, [navCtx?.evalReleaseId])

  useEffect(() => {
    if (!selected.length && ds.length) {
      pick(ds.slice(0, 2).map((d) => d.id))
    }
  }, [ds.length])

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
    notify?.('测评实验已完成')
  }

  const releaseMap = useMemo(
    () => Object.fromEntries((s.releases || []).map((r) => [r.id, r.name])),
    [s.releases],
  )

  return (
    <>
      <PageHeader
        title="测评中心"
        badge={<span className="count">{reports.length} 份实验</span>}
        tip="固定数据集对比不同候选版本、模型与 Prompt 的准确率、回归变化与 P50/P95 延迟。端到端测评通过后可直接前往发布。"
      />

      <div className="columns">
        <section className="card padded stack">
          <h3>发起测评实验</h3>
          <label>
            测评阶段
            <StageSelect
              value={stage}
              all
              change={(v) => {
                choose(v)
                base('')
              }}
            />
          </label>
          <label>
            待测配置
            <select value={release} onChange={(e) => setRelease(e.target.value)}>
              <option value="">自定义模型配置</option>
              {s.releases.map((r) => (
                <option value={r.id} key={r.id}>
                  候选版本 · {r.name}
                </option>
              ))}
            </select>
          </label>
          {!release && <Provider meta={meta} c={c} change={change} stage={stage} />}

          <div className="stack smallgap">
            <div className="between">
              <b style={{ fontSize: 13 }}>
                测评样本 ({selected.length}/{ds.length})
              </b>
              <div className="flex smallgap">
                <button className="text" onClick={() => pick(ds.map((d) => d.id))}>
                  全选
                </button>
                <button className="text" onClick={() => pick([])}>
                  清空
                </button>
              </div>
            </div>
            <div className="check-list">
              {ds.map((d) => (
                <label className="check" key={d.id}>
                  <input
                    type="checkbox"
                    checked={selected.includes(d.id)}
                    onChange={(e) =>
                      pick(e.target.checked ? [...selected, d.id] : selected.filter((k) => k !== d.id))
                    }
                  />
                  <span>{d.name}</span>
                </label>
              ))}
            </div>
          </div>

          <label>
            基线对比（可选）
            <select value={baseline} onChange={(e) => base(e.target.value)}>
              <option value="">不对比基线</option>
              {reports
                .filter((r) => r.stage === stage)
                .map((r) => (
                  <option value={r.id} key={r.id}>
                    {short(r.id)} · {releaseMap[r.release] || r.config?.model} · {r.score ?? '失败'} · {fmt(r.updated)}
                  </option>
                ))}
            </select>
          </label>

          <Save click={() => act(run)} disabled={!selected.length} busy={busy}>
            运行测评（{selected.length} 份样本）
          </Save>
        </section>

        <section className="card padded stack">
          <div className="between wrap">
            <h3>实验历史与报告</h3>
            {report?.stage === 'e2e' && report?.release && report.failures === 0 && (
              <button
                className="primary mini"
                onClick={() => goTo('config', { configFocusId: report.release })}
              >
                <Rocket size={13} /> 前往发布此版本
              </button>
            )}
          </div>

          {reports.length ? (
            <div className="tabscroll" style={{ maxHeight: 240 }}>
              <table className="gridtable selectable">
                <thead>
                  <tr>
                    <th>阶段</th>
                    <th>版本 / 模型</th>
                    <th>综合得分</th>
                    <th>失败</th>
                    <th>时间</th>
                  </tr>
                </thead>
                <tbody>
                  {reports.map((r) => (
                    <tr
                      key={r.id}
                      className={report?.id === r.id ? 'selected-row' : ''}
                      onClick={() => {
                        show(null)
                        act(async () => set(await api('evaluations/' + r.id)))
                      }}
                    >
                      <td>{labels[r.stage] || r.stage}</td>
                      <td>{releaseMap[r.release] || r.config?.model || short(r.id)}</td>
                      <td>
                        <span className={'badge ' + (r.score == null ? 'err' : r.score >= 80 ? 'live' : 'warn')}>
                          {r.score ?? '失败'}
                        </span>
                      </td>
                      <td>{r.failures ?? 0}</td>
                      <td>{fmt(r.updated)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState icon={FlaskConical} title="暂无测评记录" hint="在左侧选择样本与配置后即可运行首次测评。" />
          )}

          {report && (
            <div className="stack smallgap" style={{ paddingTop: 12, borderTop: '1px solid var(--line)' }}>
              <div className="between wrap">
                <div className="flex wrap smallgap">
                  <b>
                    {labels[report.stage]} · 得分 {report.score ?? '无效'}
                  </b>
                  {report.delta != null && (
                    <span className={'badge ' + (report.delta < 0 ? 'err' : 'live')}>
                      变化 {report.delta > 0 ? '+' + report.delta : report.delta}
                    </span>
                  )}
                </div>
                <small>
                  {report.cases.length} 份样本 · 失败 {report.failures} · P50/P95{' '}
                  {report.latency?.join(' / ')} ms
                </small>
              </div>

              {report.cases.map((x) => (
                <div key={x.dataset} className="stack smallgap release">
                  <div className="between wrap">
                    <b>
                      {x.name} · {x.score ?? '失败'}
                    </b>
                    {x.run && (
                      <button className="mini" onClick={() => act(async () => show(await api('runs/' + x.run)))}>
                        查看调用记录
                      </button>
                    )}
                  </div>
                  {x.error && <p className="amber">{x.error}</p>}
                  <table className="gridtable">
                    <thead>
                      <tr>
                        <th>指标</th>
                        <th>得分</th>
                        <th>较基线</th>
                      </tr>
                    </thead>
                    <tbody>
                      {Object.entries(x.metrics || {}).map(([k, v]) => (
                        <tr key={k}>
                          <td>{k}</td>
                          <td>{v.total ? v.score + '%' : '不适用'}</td>
                          <td className={v.delta < 0 ? 'amber' : ''}>{v.delta ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <div className="flex wrap smallgap">
                    <Json value={x.metrics} title="逐项明细" />
                    <Json title="用量与费用" value={x.usage} />
                    <Json value={x.results} title="各步输入输出" />
                  </div>
                </div>
              ))}
              {calls && <Json open value={calls} title="测评模型调用明细" />}
            </div>
          )}
        </section>
      </div>
    </>
  )
}

/* ============================================================================
 * 5. 问题库 (Issues)
 * ============================================================================ */
function renderMarked(text) {
  if (!text) return null
  const parts = String(text).split(/(<mark>.*?<\/mark>)/gi)
  return parts.map((part, idx) => {
    const m = part.match(/^<mark>(.*?)<\/mark>$/i)
    return m ? (
      <mark key={idx} className="issue-mark">
        {m[1]}
      </mark>
    ) : (
      <React.Fragment key={idx}>{part.replace(/<\/?mark>/gi, '')}</React.Fragment>
    )
  })
}

function IssueCard({ i, save, goTo, openVersion, act, rerun }) {
  const [item, set] = useState({ state: i.state || '待处理', owner: i.owner || '', note: i.note || '' })
  const stateTone = item.state === '已复核' ? 'live' : item.state === '修复中' ? 'info' : 'warn'
  return (
    <section className="card issue-card stack">
      <div className="between wrap">
        <div className="flex wrap issue-meta">
          <span className={'badge ' + stateTone}>{item.state}</span>
          {i.level && <span className="badge err">{i.level}</span>}
          {i.lot && <span className="badge gray">包 {i.lot}</span>}
          <b>
            {labels[i.stage] || i.stage} → {labels[i.target] || i.target}
          </b>
          {i.node && <span className="mono">{i.node}</span>}
          {i.source && <span className="mono">{i.source}</span>}
        </div>
        <div className="flex smallgap">
          <small>{fmt(i.updated)}</small>
          {i.version && (
            <button className="mini" onClick={() => openVersion(i.version)}>
              查看现场
            </button>
          )}
          {i.version && (
            <button
              className="mini"
              onClick={() => act(async () => rerun(await api('versions/' + i.version)))}
            >
              去调试 <ArrowUpRight size={13} />
            </button>
          )}
          {i.project && (
            <button className="mini" onClick={() => goTo('datasets', { datasetProjectId: i.project })}>
              转为样本
            </button>
          )}
        </div>
      </div>

      <p>{renderMarked(i.message)}</p>
      {i.suggestion && <p className="muted">建议：{renderMarked(i.suggestion)}</p>}

      <div className="issue-form">
        <select aria-label="问题状态" value={item.state} onChange={(e) => set({ ...item, state: e.target.value })}>
          {['待处理', '修复中', '已复核'].map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <input
          aria-label="责任人"
          placeholder="责任人"
          value={item.owner}
          onChange={(e) => set({ ...item, owner: e.target.value })}
        />
        <input
          aria-label="复核依据"
          placeholder="填写修复说明或复核依据"
          value={item.note}
          onChange={(e) => set({ ...item, note: e.target.value })}
        />
        <button className="primary mini" onClick={() => save('issues/' + i.id, item, '问题状态已更新')}>
          保存
        </button>
      </div>
    </section>
  )
}

function IssuesPage({ issues, save, goTo, openVersion, act, rerun }) {
  const [q, setQ] = useState('')
  const [stateFilter, setStateFilter] = useState('')
  const [levelFilter, setLevelFilter] = useState('')
  const [pageIdx, setPageIdx] = useState(1)
  const pageSize = 20

  const counts = useMemo(
    () => ({
      all: issues.length,
      open: issues.filter((x) => (x.state || '待处理') === '待处理').length,
      fixing: issues.filter((x) => x.state === '修复中').length,
      done: issues.filter((x) => x.state === '已复核').length,
    }),
    [issues],
  )
  const levels = useMemo(() => [...new Set(issues.map((x) => x.level).filter(Boolean))], [issues])
  const filtered = useMemo(
    () =>
      issues.filter((x) => {
        if (stateFilter && (x.state || '待处理') !== stateFilter) return false
        if (levelFilter && x.level !== levelFilter) return false
        if (q.trim()) {
          const hay = [x.message, x.suggestion, x.owner, x.node, x.source, x.lot].join(' ').toLowerCase()
          if (!hay.includes(q.trim().toLowerCase())) return false
        }
        return true
      }),
    [issues, q, stateFilter, levelFilter],
  )

  return (
    <>
      <PageHeader
        title="问题库"
        badge={<span className="count">{issues.length}</span>}
        tip="沉淀目录评审与抽检中发现的漏项、错项和格式漂移问题，支持跟踪闭环、一键载入调试或转为回归样本。"
      />

      <div className="metrics">
        {[
          ['全部问题', counts.all, Bug, '累计归档'],
          ['待处理', counts.open, AlertTriangle, '需定位与修复'],
          ['修复中', counts.fixing, Sliders, 'Prompt / 规则调优中'],
          ['已复核', counts.done, CheckCircle2, '已验证闭环'],
        ].map(([name, val, Icon, desc]) => (
          <div className="card" key={name}>
            <div className="between">
              {name}
              <Icon size={16} />
            </div>
            <strong>{val}</strong>
            <small>{desc}</small>
          </div>
        ))}
      </div>

      <section className="card padded stack">
        <div className="between wrap">
          <h3>问题列表 ({filtered.length})</h3>
          <div className="flex wrap filters">
            <input
              aria-label="搜索问题"
              placeholder="搜索问题描述、责任人、节点"
              value={q}
              onChange={(e) => {
                setQ(e.target.value)
                setPageIdx(1)
              }}
            />
            <select
              aria-label="筛选状态"
              value={stateFilter}
              onChange={(e) => {
                setStateFilter(e.target.value)
                setPageIdx(1)
              }}
            >
              <option value="">全部状态</option>
              <option value="待处理">待处理</option>
              <option value="修复中">修复中</option>
              <option value="已复核">已复核</option>
            </select>
            {levels.length > 0 && (
              <select
                aria-label="筛选级别"
                value={levelFilter}
                onChange={(e) => {
                  setLevelFilter(e.target.value)
                  setPageIdx(1)
                }}
              >
                <option value="">全部级别</option>
                {levels.map((lv) => (
                  <option key={lv} value={lv}>
                    {lv}
                  </option>
                ))}
              </select>
            )}
            {(q || stateFilter || levelFilter) && (
              <button
                className="mini"
                onClick={() => {
                  setQ('')
                  setStateFilter('')
                  setLevelFilter('')
                  setPageIdx(1)
                }}
              >
                重置
              </button>
            )}
          </div>
        </div>

        {!filtered.length ? (
          <EmptyState
            icon={Inbox}
            title={issues.length ? '没有匹配的问题' : '当前无待处理问题'}
            hint={
              issues.length
                ? '请尝试放宽筛选条件。'
                : '当目录评审或质量检查发现偏差时，问题会自动归档到此处形成闭环跟踪。'
            }
          />
        ) : (
          <>
            <div className="stack">
              {filtered
                .slice(
                  (Math.min(pageIdx, Math.max(1, Math.ceil(filtered.length / pageSize))) - 1) * pageSize,
                  Math.min(pageIdx, Math.max(1, Math.ceil(filtered.length / pageSize))) * pageSize,
                )
                .map((i) => (
                  <IssueCard
                    key={i.id}
                    i={i}
                    save={save}
                    goTo={goTo}
                    openVersion={openVersion}
                    act={act}
                    rerun={rerun}
                  />
                ))}
            </div>
            {filtered.length > pageSize && (
              <div className="pager">
                <span>
                  第 {Math.min(pageIdx, Math.ceil(filtered.length / pageSize))} /{' '}
                  {Math.ceil(filtered.length / pageSize)} 页 · 共 {filtered.length} 条
                </span>
                <div className="flex smallgap">
                  <button
                    className="mini"
                    disabled={pageIdx <= 1}
                    onClick={() => setPageIdx((n) => Math.max(1, n - 1))}
                  >
                    上一页
                  </button>
                  <button
                    className="mini"
                    disabled={pageIdx >= Math.ceil(filtered.length / pageSize)}
                    onClick={() => setPageIdx((n) => Math.min(Math.ceil(filtered.length / pageSize), n + 1))}
                  >
                    下一页
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </section>
    </>
  )
}

/* ============================================================================
 * Container: Manage
 * ============================================================================ */
export function Manage(props) {
  const { page, act, notify } = props
  const [data, set] = useState(null),
    [err, setErr] = useState('')
  async function load() {
    const [s, reports, ds, issues] = await Promise.all(
      ['settings', 'evaluations', 'datasets', 'issues'].map((k) => api(k)),
    )
    set({ s, reports, ds, issues })
  }
  useEffect(() => {
    load().catch((e) => setErr(e.message))
  }, [])
  const save = (path, body, msg) =>
    act(async () => {
      await api(path, body)
      await load()
      notify?.(msg, 'ok')
    })
  if (!data) return err ? <p className="warning">{err}</p> : <Spinner />
  const Page = {
    settings: Settings,
    datasets: Datasets,
    config: Releases,
    eval: Evaluations,
    issues: IssuesPage,
  }[page]
  return (
    <div className="stack studio">
      {Page ? <Page {...props} {...data} load={load} save={save} /> : null}
    </div>
  )
}
