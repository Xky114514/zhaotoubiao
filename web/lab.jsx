import React, { useState, useEffect, useMemo } from 'react'
import { FileCode2, ArrowUpRight, Sparkles, CheckCircle2, AlertCircle } from 'lucide-react'
import {
  api,
  config,
  labels,
  pretty,
  short,
  Json,
  Provider,
  Save,
  poll,
  PageHeader,
  EmptyState,
  Modal,
} from './common'

const v4Templates = {
  a2: {
    lot: 'A',
    markdown:
      '## 一、项目概况\n项目名称：XX学校食堂食材配送服务项目\n服务期：1年\n服务范围：蔬菜、鲜肉、禽蛋、粮油、水产配送\n\n## 二、技术服务要求\n★1. 须配备至少5名在职配送人员（含项目负责人1名、食品安全员2名），均持有效健康证。\n★2. 鲜肉全程冷链运输（≤8℃），鲜肉与鸡蛋须分车配送。\n3. 每日上午6:00前送达指定食堂，临时加货2小时内送达。',
  },
  a3: {
    lot: 'A',
    markdown:
      '## 评标办法（综合评分法）\n价格部分：10%；技术部分：75%；商务部分：15%。\n| 序号 | 评审因素 | 权重(%) | 评分准则 |\n| --- | --- | --- | --- |\n| 1 | 配送服务方案 | 15 | 含货源、供货保障、品质监控等5项，每项12分最高60分；优40/良25/中10/差0 |\n| 2 | 应急方案 | 10 | 含物流、食安、灾害、退换货等预案，最高100分 |\n| 3 | 冷库容积 | 5 | 3000m³以上100分；2000-3000m³70分 |',
  },
  plan: {
    lot: 'A',
    requirements: '## 1. 项目基本信息\nXX学校食堂食材配送服务项目\n## 3. 分项服务技术细则\n### 3.1 人员配置\n### 3.2 冷链车辆与配送时效\n### 3.3 食品安全快检与溯源',
    scoring:
      '## 1. 技术评分总览\n技术部分 75%\n## 2. 技术评分点明细\n1. 配送服务方案 (15%)\n2. 质量保证方案 (15%)\n3. 应急方案 (10%)',
  },
}

export function Debug({ meta, version, busy, act, openVersion, p, goTo, notify }) {
  const roleEntries = Object.entries(meta.roleNames || {})
  const defaultStage = version?.config?.role || version?.stage || (roleEntries[0]?.[0] || 'a2')
  const isLegacyInit = !meta.roleNames?.[defaultStage]

  const [stage, setStage] = useState(defaultStage),
    [legacyMode, setLegacyMode] = useState(isLegacyInit),
    [c, setC] = useState(config(meta, version?.config)),
    [text, set] = useState(
      version
        ? pretty(version.input)
        : v4Templates[defaultStage]
          ? pretty(v4Templates[defaultStage])
          : '',
    ),
    [result, show] = useState(null),
    [sample, setSample] = useState(version ? 'custom' : v4Templates[defaultStage] ? 'template' : 'demo-campus'),
    [ds, setDs] = useState([])

  const replay =
    version?.sourceCall &&
    stage === (version.config?.role || version.stage) &&
    sample === 'custom' &&
    text === pretty(version.input)

  useEffect(() => {
    api('datasets')
      .then(setDs)
      .catch(() => {})
  }, [])

  useEffect(() => {
    let active = true
    if (sample === 'template' && v4Templates[stage]) {
      set(pretty(v4Templates[stage]))
      return
    }
    if (sample !== 'custom' && sample !== 'template') {
      api(sample === 'current' ? 'versions/' + p.active[stage] : 'datasets/' + sample)
        .then((d) => {
          if (active) set(pretty(sample === 'current' ? d.input : d.fixtures[stage]))
        })
        .catch(() => {})
    }
    return () => {
      active = false
    }
  }, [stage, sample])

  const jsonState = useMemo(() => {
    if (!text.trim()) return { ok: false, err: '请输入 JSON 载荷' }
    try {
      JSON.parse(text)
      return { ok: true, err: '' }
    } catch (e) {
      return { ok: false, err: e.message }
    }
  }, [text])

  function switchStage(next) {
    setStage(next)
    show(null)
    setC(config(meta, { ...c, prompt: '', template: undefined }))
    if (v4Templates[next]) {
      setSample('template')
      set(pretty(v4Templates[next]))
    } else {
      setSample('demo-campus')
      set('')
    }
  }

  async function go() {
    const input = JSON.parse(text)
    const id = await poll(
      await api(replay ? 'calls/' + version.sourceCall + '/replay' : 'agents/' + stage, { input, config: c }),
    )
    const next = await api('versions/' + id)
    show(next)
    notify?.('独立试跑完成')
  }

  const stageLabel = meta.roleNames?.[stage] || labels[stage] || stage

  return (
    <div className="stack studio">
      <PageHeader
        title="Agent 调试"
        tip="固定上游输入单独试跑单个 Agent，调试结果独立保存，不修改现有项目。试跑满意后可一键带入“模型与 Prompt”。"
      >
        {result && meta.roleNames?.[stage] && goTo && (
          <button
            className="primary"
            onClick={() => goTo('config', { configDraft: { stage, cfg: c } })}
          >
            带入模型与 Prompt <ArrowUpRight size={15} />
          </button>
        )}
        <button
          className="mini"
          onClick={() => {
            const nextLegacy = !legacyMode
            setLegacyMode(nextLegacy)
            switchStage(nextLegacy ? 'analyze' : roleEntries[0]?.[0] || 'a2')
          }}
        >
          {legacyMode ? '切回新版多 Agent' : '调试旧版 Agent'}
        </button>
      </PageHeader>

      <div className="between wrap">
        <div className="seg-tabs">
          {!legacyMode
            ? roleEntries.map(([id, name]) => (
                <button key={id} className={stage === id ? 'on' : ''} onClick={() => switchStage(id)}>
                  {name}
                </button>
              ))
            : ['analyze', 'outline', 'review'].map((id) => (
                <button key={id} className={stage === id ? 'on' : ''} onClick={() => switchStage(id)}>
                  {labels[id]}
                </button>
              ))}
        </div>
        {replay && <span className="badge info">单步重放模式 · 保持原调用输入</span>}
      </div>

      <div className="columns">
        <section className="card padded stack">
          <div className="between wrap">
            <h3>输入与模型配置</h3>
            <div className="flex smallgap">
              <select
                aria-label="输入模板"
                value={sample}
                onChange={(e) => setSample(e.target.value)}
                style={{ width: 'auto' }}
              >
                {v4Templates[stage] && <option value="template">食材配送示例输入</option>}
                {legacyMode &&
                  ds
                    .filter((d) => !d.engine)
                    .map((d) => (
                      <option value={d.id} key={d.id}>
                        样本 · {d.name}
                      </option>
                    ))}
                {!p.engine && p.active?.[stage] && <option value="current">当前项目 · 该步输入</option>}
                <option value="custom">自定义 JSON</option>
              </select>
            </div>
          </div>

          <Provider meta={meta} c={c} change={setC} stage={stage} />

          <label>
            <span className="between">
              <span>输入 JSON</span>
              {jsonState.ok ? (
                <small className="flex smallgap brand">
                  <CheckCircle2 size={13} /> JSON 格式有效
                </small>
              ) : (
                <small className="flex smallgap amber">
                  <AlertCircle size={13} /> {jsonState.err}
                </small>
              )}
            </span>
            <textarea
              rows={12}
              className="code"
              value={text}
              onChange={(e) => {
                set(e.target.value)
                setSample('custom')
              }}
            />
          </label>
          <Save busy={busy} disabled={!jsonState.ok} click={() => act(go)}>
            运行 {stageLabel}
          </Save>
        </section>

        <section className="card padded stack">
          <div className="between wrap">
            <h3>试跑结果</h3>
            {result && (
              <div className="flex smallgap">
                <button className="mini" onClick={() => openVersion(result.id)}>
                  版本详情
                </button>
                {meta.roleNames?.[stage] && goTo && (
                  <button
                    className="mini primary"
                    onClick={() => goTo('config', { configDraft: { stage, cfg: c } })}
                  >
                    <Sparkles size={13} /> 带入配置
                  </button>
                )}
              </div>
            )}
          </div>
          {result ? (
            <>
              <div className="flex wrap smallgap">
                <span className="badge gray mono">{result.config.model}</span>
                <span className="badge gray mono">{short(result.id)}</span>
                <span className="badge info">{result.usage?.tokens || 0} tokens</span>
                <span className="badge gray">{result.usage?.ms || 0} ms</span>
                <span className="badge gray">
                  {result.usage?.missing ? '费用未知' : JSON.stringify(result.usage?.costs || {})}
                </span>
              </div>
              <div className={version ? 'io' : ''}>
                {version && (
                  <div>
                    <small>
                      原始调用 · {version.usage?.ms ?? '—'} ms ·{' '}
                      {version.usage?.tokens?.total ?? version.usage?.tokens ?? '—'} tokens
                    </small>
                    <Json value={version.output} open title="原始输出" />
                  </div>
                )}
                <div>
                  <small>
                    试跑输出 · {result.usage?.ms} ms · {result.usage?.tokens} tokens
                  </small>
                  <Json value={result.output} open title="试跑输出" />
                </div>
              </div>
            </>
          ) : (
            <EmptyState
              icon={FileCode2}
              title="尚未运行"
              hint="在左侧确认输入 JSON 与模型后点击运行，结果将展示在此处。"
            />
          )}
        </section>
      </div>
    </div>
  )
}

export function GuideModal({ close }) {
  return (
    <Modal wide title="使用指南与接入说明" close={close}>
      <div className="stack">
        <div className="card padded stack smallgap">
          <h3>核心业务闭环</h3>
          <p>
            1. <b>运营监控</b>：在「任务中心」查看所有客户上传与内部试验任务；点击「追踪」定位单步调用，点击「报告」在「分析工作台」核验结果并一键沉淀为测评样本。
          </p>
          <p>
            2. <b>研发调优</b>：在「Agent 调试」中用示例或真实调用输入快速验证 Prompt；满意后一键带入「模型与 Prompt」保存为候选版本。
          </p>
          <p>
            3. <b>质量闭环</b>：在「数据集管理」冻结标准样本，在「测评中心」执行端到端回归测试，通过后直接跳转发布上线；评审发现的偏差统一在「问题库」跟踪闭环。
          </p>
        </div>
        <div className="card padded stack smallgap">
          <h3>命令行与自动化</h3>
          <pre>{'node cli.js agent outline --sample demo-campus\nnode cli.js eval e2e'}</pre>
        </div>
      </div>
    </Modal>
  )
}

export function Guide() {
  return (
    <div className="stack studio">
      <PageHeader title="使用指南与接入说明" />
      <section className="card padded stack">
        <h3>招标分析</h3>
        <p>
          <a className="brand" href="/" target="_blank" rel="noreferrer">
            打开客户入口 ↗
          </a>
          ，上传 UTF-8 Markdown 文件，按包阅读和下载采购要求与评分标准，并按需生成可编辑的技术标目录。
        </p>
        <h3>定位和修正</h3>
        <p>
          从任务中心点开任务追踪各 Agent 输入、输出与耗时。后台新建试验项目可在分析工作台预览报告并沉淀为测评样本。
        </p>
        <h3>CLI 命令</h3>
        <pre>{'node cli.js agent outline --sample demo-campus\nnode cli.js eval e2e'}</pre>
      </section>
    </div>
  )
}
