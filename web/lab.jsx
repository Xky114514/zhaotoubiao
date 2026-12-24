import React, { useState, useEffect } from 'react'
import { FileCode2 } from 'lucide-react'
import { api, config, labels, pretty, short, Json, Provider, StageSelect, Save, poll } from './common'
function Header({ title, desc, children }) {
  return (
    <div className="between wrap heading">
      <div>
        <h1>{title}</h1>
        <p className="muted">{desc}</p>
      </div>
      {children}
    </div>
  )
}
export function Debug({ meta, version, busy, act, openVersion, p }) {
  const [stage, setStage] = useState(version?.stage || 'analyze'),
    [c, setC] = useState(config(meta, version?.config)),
    [text, set] = useState(version ? pretty(version.input) : ''),
    [result, show] = useState(null),
    [sample, setSample] = useState(version ? 'custom' : 'demo-campus')
  const replay =
    version?.sourceCall && stage === version.stage && sample === 'custom' && text === pretty(version.input)
  const [ds, setDs] = useState([])
  useEffect(() => {
    api('datasets').then(setDs)
  }, [])
  useEffect(() => {
    let active = true
    if (sample !== 'custom')
      api(sample === 'current' ? 'versions/' + p.active[stage] : 'datasets/' + sample).then((d) => {
        if (active) set(pretty(sample === 'current' ? d.input : d.fixtures[stage]))
      })
    return () => {
      active = false
    }
  }, [stage, sample])
  async function go() {
    const input = JSON.parse(text)
    const id = await poll(
      await api(replay ? 'calls/' + version.sourceCall + '/replay' : 'agents/' + stage, { input, config: c }),
    )
    show(await api('versions/' + id))
  }
  return (
    <>
      <Header title="Agent 调试" desc="固定上游输入，单独运行一个 Agent。调试结果独立保存，不改变项目。" />
      <div className="columns">
        <section className="card padded stack">
          <div className="flex controls">
            <label>
              调试对象
              <StageSelect
                value={stage}
                change={(s) => {
                  setStage(s)
                  setSample('demo-campus')
                  setC(config(meta, { ...c, prompt: '' }))
                  show(null)
                }}
              />
            </label>
            <label>
              输入来源
              <select value={sample} onChange={(e) => setSample(e.target.value)}>
                {ds.map((d) => (
                  <option value={d.id} key={d.id}>
                    {d.name}
                  </option>
                ))}
                {p.active[stage] && <option value="current">当前项目 · 该步输入</option>}
                <option value="custom">自定义 JSON</option>
              </select>
            </label>
          </div>
          {replay && (
            <p className="notice">
              仅重放选中调用的实际输入。修改输入后切换为完整 Agent 试跑，需提供该步骤的全部字段。
            </p>
          )}
          <Provider meta={meta} c={c} change={setC} stage={stage} />
          <label>
            输入 JSON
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
          <Save busy={busy} disabled={!text} click={() => act(go)}>
            运行 {labels[stage]} Agent
          </Save>
        </section>
        <section className="card padded">
          <div className="between">
            <h3>独立运行结果</h3>
            {result && (
              <button className="mini" onClick={() => openVersion(result.id)}>
                详情
              </button>
            )}
          </div>
          {result ? (
            <>
              <p className="muted">
                {result.config.model} · {short(result.id)}
              </p>
              <p>
                {result.usage?.tokens || 0} tokens　
                {result.usage?.missing ? '费用未知' : JSON.stringify(result.usage?.costs || {})}　
                {result.usage?.ms || 0} ms
              </p>
              <div className={version ? 'io' : ''}>
                {version && (
                  <div>
                    <small>
                      原始调用　{version.usage?.ms ?? '—'} ms　
                      {version.usage?.tokens?.total ?? version.usage?.tokens ?? '—'} tokens
                    </small>
                    <Json value={version.output} open title="原始输出" />
                  </div>
                )}
                <div>
                  <small>
                    试跑　{result.usage?.ms} ms　{result.usage?.tokens} tokens
                  </small>
                  <Json value={result.output} open title="试跑输出" />
                </div>
              </div>
            </>
          ) : (
            <div className="empty">
              <FileCode2 size={36} />
              <p>运行后显示独立输出</p>
            </div>
          )}
        </section>
      </div>
    </>
  )
}
export function Guide() {
  return (
    <div className="stack">
      <h1>使用指南</h1>
      <section className="card padded stack">
        <h3>自动编标</h3>
        <p>
          <a className="brand" href="/" target="_blank">
            打开客户入口 ↗
          </a>
          ，上传一份 UTF-8 Markdown 文件。复核通过后下载 Word 初稿，缺失材料需人工核实。
        </p>
        <h3>定位和修正</h3>
        <p>
          从任务中心点开任务，选择运行批次。点击任意一行查看输入、输出和用量。在生成工作台处理退回或局部重写。通过复核后在详情页交付新版本。
        </p>
        <h3>本地实验</h3>
        <p>
          选择历史版本载入调试，或在测评中心固定样本对比模型和提示词。离线规则仅验证流程。费用缺少价格时显示未知。
        </p>
        <pre>node cli.js agent outline --sample demo-campus{'\n'}node cli.js eval e2e</pre>
      </section>
    </div>
  )
}
