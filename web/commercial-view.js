/**
 * 商务标智能分析 — 独立菜单页面（上传 + 分析报告视图）
 * 后续对接业务系统 MCP 后，将真实返回数据传入 renderCommercialResult 即可。
 */

export const commercialDemoData = {
  fileName: '学校食堂食材配送服务项目招标文件.md',
  customerName: '当前企业（来自业务系统 MCP）',
  syncedAt: '已自动同步企业资质与业绩',
  verdict: {
    code: 'conditional', // eligible | conditional | ineligible | pending
    label: '有条件符合',
    summary:
      '主体资质与配送能力满足基本门槛，存在 1 项资质临期风险及 1 项社保信息待确认，补充对应证明材料后建议参与投标。',
  },
  metrics: {
    passedCount: 5,
    totalCount: 7,
    riskCount: 2,
    scoreEstimated: 13,
    scoreTotal: 15,
    materialsCount: 3,
  },
  risks: [
    {
      level: 'high',
      title: '《食品经营许可证》有效期距服务期末不足 6 个月',
      trigger: '招标要求资质在合同履约期内持续有效，若到期未续期可能被认定为实质性不响应。',
      action: '投标前启动续期受理并附受理回执，同时出具《资质持续有效承诺函》。',
    },
    {
      level: 'medium',
      title: '拟投入冷链车辆权属证明未全量归档',
      trigger: '商务条款要求提供自有或租赁协议及行驶证扫描件，漏传资料将导致整项不得分。',
      action: '核对业务系统车辆台账，补全 2 辆冷藏车租赁合同及年检页。',
    },
  ],
  gapsAndMaterials: [
    {
      status: 'fail',
      item: '近三年单一学校食堂配送业绩金额 ≥ 500 万元',
      gap: '业务系统已归档最高单笔学校业绩为 420 万元（差额 80 万元）。',
      suggestion: '核查近期已验收但未录入系统的配餐合同，若满足门槛请在业务系统补录后重新核验。',
    },
    {
      status: 'pending',
      item: '拟投入本项目专职配送团队近 3 个月社保证明',
      gap: '业务系统暂未返回人员社保缴纳明细，当前无法自动核验。',
      suggestion: '从社保系统导出拟投入 5 名人员近 3 个月参保证明（加盖公章）附入商务标。',
    },
    {
      status: 'pending',
      item: '本项目专项《无重大违法记录及非转包承诺函》',
      gap: '属于本项目定制承诺格式，不属于企业既有档案字段。',
      suggestion: '按招标文件附件模板填写、法定代表人签字并加盖企业公章。',
    },
  ],
  qualifications: [
    {
      category: '基本资格',
      requirement: '具有独立承担民事责任能力的法人或其他组织，营业执照在有效期内',
      actual: '有限责任公司 · 存续 · 成立满 6 年（营业执照有效）',
      status: 'pass',
      basis: '工商主体状态正常，经营范围覆盖农副产品与食材配送',
    },
    {
      category: '行业许可',
      requirement: '具备有效的《食品经营许可证》（含散装/预包装食品及食用农产品销售）',
      actual: '持有《食品经营许可证》（有效期至 2026-10-31）',
      status: 'pass',
      basis: '当前有效，但距服务期末临近到期（已列为高危风险）',
    },
    {
      category: '注册资本',
      requirement: '注册资本不低于人民币 1000 万元',
      actual: '注册资本 2000 万元',
      status: 'pass',
      basis: '2000 万元 ≥ 1000 万元门槛',
    },
    {
      category: '信用记录',
      requirement: '未被列入失信被执行人、重大税收违法失信主体及政府采购严重违法失信名单',
      actual: '信用状态正常，近三年无行政处罚与食安事故记录',
      status: 'pass',
      basis: '符合政府采购法第二十二条及信用核查要求',
    },
    {
      category: '保险保障',
      requirement: '具备食品安全责任险（保额 ≥ 1000 万）及公众责任险（保额 ≥ 500 万）',
      actual: '有效保单：食安险 1500 万、公众责任险 500 万',
      status: 'pass',
      basis: '保额满足招标要求',
    },
    {
      category: '业绩门槛',
      requirement: '近三年至少具备 1 项单项金额 ≥ 500 万元的学校食堂食材配送业绩',
      actual: '已归档学校业绩 3 项，最高单项金额 420 万元',
      status: 'fail',
      basis: '单笔合同金额未达 500 万元下限',
    },
    {
      category: '人员社保',
      requirement: '项目团队成员须为自有在职员工，提供近 3 个月社保证明',
      actual: '业务系统未返回社保明细',
      status: 'pending',
      basis: '信息不足，标记为「待确认」',
    },
  ],
  scoring: [
    {
      item: '体系认证情况',
      max: '5%',
      match: '已持有 ISO9001、ISO22000、HACCP 三项有效认证',
      estimated: '5%',
      tone: 'advantage',
      note: '优势项：三证齐全且在有效期内，预计拿满',
    },
    {
      item: '同类项目业绩情况',
      max: '5%',
      match: '已归档 3 份学校配送合同（附履约良好评价）',
      estimated: '3%',
      tone: 'loss',
      note: '失分项：满分需 5 份同类业绩，当前缺 2 份',
    },
    {
      item: '诚信与履约评价',
      max: '5%',
      match: '近三年无失信及处罚记录，具备守合同重信用证明',
      estimated: '5%',
      tone: 'advantage',
      note: '优势项：信用记录良好，预计不扣分',
    },
  ],
  notices: [
    { label: '投标保证金', value: '本项目不收取投标保证金（以招标公告为准）' },
    { label: '投标截止时间', value: '须在截标前完成电子标书加密上传' },
    { label: '签章与签署', value: '资格声明、承诺函及报价表须加盖电子公章及法人印鉴' },
    { label: '材料有效期', value: '资质证书、检测报告与社保证明须清晰可辨且在有效期内' },
    { label: '原件备查', value: '中标候选人公示期须准备业绩合同及资质原件备核' },
    { label: '联合体与分包', value: '不接受联合体投标，严禁中标后转包或第三方物流代配' },
  ],
  advice: {
    decision: '建议有条件参与投标（先补核 1 项大额业绩与社保材料）',
    steps: [
      '核查业务系统外是否存在 ≥ 500 万元的学校/教培配餐合同，确认资格门槛无硬伤；',
      '补充 2 份同类履约评价较好的学校配送业绩，可将商务分从预估 13% 拉升至满分 15%；',
      '提前准备食品经营许可证续期受理凭证与 5 名拟投入人员近 3 个月社保证明，规避废标风险。',
    ],
  },
}

const statusMeta = {
  pass: { label: '符合', cls: 'cb-pill-pass' },
  fail: { label: '不满足', cls: 'cb-pill-fail' },
  pending: { label: '待确认', cls: 'cb-pill-pending' },
}

const verdictMeta = {
  eligible: { cls: 'cb-v-eligible', dot: '●' },
  conditional: { cls: 'cb-v-conditional', dot: '▲' },
  ineligible: { cls: 'cb-v-ineligible', dot: '✕' },
  pending: { cls: 'cb-v-pending', dot: '?' },
}

export function renderCommercialUpload({ fileName = '', iconUpload, esc }) {
  return `
    <div class="cb-page-head between wrap">
      <div>
        <h1>商务标分析</h1>
        <p class="sub">上传招标文件，自动联动业务系统企业信息完成资格审查、商务评分预估与废标风险评估</p>
      </div>
      <span class="cb-mcp-pill"><i class="cb-mcp-dot"></i>业务系统 MCP 已关联</span>
    </div>
    <div class="panel cb-upload-panel">
      <label class="drop" id="cbDrop">
        ${iconUpload}
        <span id="cbFilename">${fileName ? esc(fileName) : '点击或拖放招标文件（.md）到这里'}</span>
        <p class="sub">仅支持 Markdown（.md）文件 · 自动获取当前企业资质与业绩，无需手动填写</p>
        <input type="file" id="cbFile" accept=".md" hidden style="display:none">
      </label>
      <div class="between wrap cb-upload-foot">
        <button type="button" class="outline" data-cb="demo">查看示例报告</button>
        <button type="button" class="primary" data-cb="analyze">开始商务标分析</button>
      </div>
    </div>
  `
}

const bookSvg =
  '<svg viewBox="0 0 24 24" aria-hidden="true" width="13" height="13"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>'

function srcBtn(refs, esc, sourceAttr = 'data-desk="source"') {
  if (!refs?.length) return ''
  return `<button type="button" class="rp-source" ${sourceAttr} data-refs="${esc(JSON.stringify(refs))}" title="查看招标原文" aria-label="查看招标原文">${bookSvg}</button>`
}

export function renderCommercialResult(rawData, { filter = 'all', esc, embedded = false, busy = false }) {
  const data = rawData || commercialDemoData
  const vm = verdictMeta[data.verdict?.code] || verdictMeta.pending
  const quals = data.qualifications || []
  const counts = {
    all: quals.length,
    fail: quals.filter((x) => x.status === 'fail').length,
    pending: quals.filter((x) => x.status === 'pending').length,
    pass: quals.filter((x) => x.status === 'pass').length,
  }
  const visibleQuals = filter === 'all' ? quals : quals.filter((x) => x.status === filter)
  const actAttr = embedded ? 'data-desk' : 'data-cb'
  const syncCmd = embedded ? 'commercialSync' : 'sync'
  const filterCmd = embedded ? 'commercialFilter' : 'filter'

  return `
    <div class="cb-wrap">
      ${
        embedded
          ? `<div class="cb-page-head between wrap">
              <div class="cb-meta-line">
                <span>客户主体：<strong>${esc(data.customerName || '当前企业')}</strong></span>
                <span class="cb-sep">·</span>
                <span>${esc(data.syncedAt || '业务系统 MCP 实时同步')}</span>
              </div>
              <button type="button" class="outline cb-sync-btn" ${actAttr}="${syncCmd}" ${busy ? 'disabled' : ''}>同步最新企业数据</button>
            </div>`
          : `<div class="cb-page-head between wrap">
              <div>
                <h2>${esc(String(data.fileName || '商务标分析报告').replace(/\.md$/i, ''))}</h2>
                <div class="cb-meta-line">
                  <span>客户主体：<strong>${esc(data.customerName || '当前企业')}</strong></span>
                  <span class="cb-sep">·</span>
                  <span>${esc(data.syncedAt || '业务系统 MCP 实时同步')}</span>
                </div>
              </div>
              <div class="row wrap">
                <button type="button" class="outline" ${actAttr}="${syncCmd}" ${busy ? 'disabled' : ''}>同步最新企业数据</button>
                <button type="button" class="primary" data-cb="reupload">重新上传文件</button>
              </div>
            </div>`
      }
      ${
        data.mcpStatus === 'degraded'
          ? `<div class="notice" role="status">业务系统 MCP 暂不可用（${esc(data.mcpError || '连接超时')}），已自动完成招标侧商务与资格条款提取，客户比对项安全标记为「待确认」。</div>`
          : ''
      }

      <!-- 1. 综合投标结论与核心指标 -->
      <section class="cb-hero ${vm.cls}">
        <div class="cb-hero-main">
          <div class="cb-hero-top">
            <span class="cb-verdict-badge">${vm.dot} ${esc(data.verdict?.label || '待确认')}</span>
          </div>
          <p class="cb-hero-summary">${esc(data.verdict?.summary || '')}</p>
        </div>
        <div class="cb-hero-side">
          <div class="cb-kpis">
            <div class="cb-kpi">
              <small>资格匹配</small>
              <strong>${esc(data.metrics?.passedCount ?? 0)}<em>/${esc(data.metrics?.totalCount ?? 0)}</em></strong>
            </div>
            <div class="cb-kpi">
              <small>商务预估分</small>
              <strong>${esc(data.metrics?.scoreEstimated ?? '—')}<em>/${esc(data.metrics?.scoreTotal ?? '—')}</em></strong>
            </div>
            <div class="cb-kpi ${data.metrics?.riskCount ? 'is-warn' : ''}">
              <small>废标风险</small>
              <strong>${esc(data.metrics?.riskCount ?? 0)}<em>项</em></strong>
            </div>
            <div class="cb-kpi">
              <small>待补材料</small>
              <strong>${esc(data.metrics?.materialsCount ?? 0)}<em>项</em></strong>
            </div>
          </div>
        </div>
      </section>

      <!-- 2. 废标风险预警 & 不满足项与材料补充建议 -->
      <div class="cb-grid-2">
        <section class="cb-card">
          <div class="cb-card-head">
            <h3>废标风险预警</h3>
            <span class="cb-count-tag is-danger">${(data.risks || []).length} 项</span>
          </div>
          <div class="cb-list">
            ${
              (data.risks || []).length
                ? data.risks
                    .map(
                      (r) => `
                  <div class="cb-risk cb-risk-${esc(r.level || 'medium')}">
                    <div class="cb-risk-head">
                      <span class="cb-risk-lvl">${r.level === 'high' ? '高危' : '中危'}</span>
                      <strong>${esc(r.title)}</strong>
                    </div>
                    <p>${esc(r.trigger)}${embedded ? srcBtn(r.refs, esc) : ''}</p>
                    <div class="cb-risk-act">应对：${esc(r.action)}</div>
                  </div>`,
                    )
                    .join('')
                : '<div class="cb-empty">未识别到高危废标风险项</div>'
            }
          </div>
        </section>

        <section class="cb-card">
          <div class="cb-card-head">
            <h3>不满足项与材料补充建议</h3>
            <span class="cb-count-tag">${(data.gapsAndMaterials || []).length} 项</span>
          </div>
          <div class="cb-list">
            ${
              (data.gapsAndMaterials || []).length
                ? data.gapsAndMaterials
                    .map((g) => {
                      const sm = statusMeta[g.status] || statusMeta.pending
                      return `
                  <div class="cb-gap-item">
                    <div class="cb-gap-head">
                      <span class="cb-pill ${sm.cls}">${sm.label}</span>
                      <strong>${esc(g.item)}</strong>
                    </div>
                    <p class="cb-gap-desc">${esc(g.gap)}</p>
                    <div class="cb-gap-tip">补充建议：${esc(g.suggestion)}</div>
                  </div>`
                    })
                    .join('')
                : '<div class="cb-empty">当前无差距项或待补充材料</div>'
            }
          </div>
        </section>
      </div>

      <!-- 3. 资格审查与商务条件明细 -->
      <section class="cb-card">
        <div class="cb-card-head between wrap">
          <h3>资格审查与商务条件明细</h3>
          <div class="cb-filters">
            ${[
              ['all', `全部 (${counts.all})`],
              ['fail', `不满足 (${counts.fail})`],
              ['pending', `待确认 (${counts.pending})`],
              ['pass', `符合 (${counts.pass})`],
            ]
              .map(
                ([k, lbl]) =>
                  `<button type="button" class="cb-filter-btn ${filter === k ? 'on' : ''}" ${actAttr}="${filterCmd}" data-val="${k}">${lbl}</button>`,
              )
              .join('')}
          </div>
        </div>
        <div class="rp-grid cb-table-wrap">
          <table class="cb-table">
            <thead>
              <tr>
                <th style="width:11%">核查维度</th>
                <th style="width:27%">招标要求</th>
                <th style="width:25%">客户实际情况（业务系统）</th>
                <th style="width:11%">匹配结果</th>
                <th style="width:26%">判断依据</th>
              </tr>
            </thead>
            <tbody>
              ${
                visibleQuals.length
                  ? visibleQuals
                      .map((row) => {
                        const sm = statusMeta[row.status] || statusMeta.pending
                        return `
                    <tr>
                      <td><strong>${esc(row.category)}</strong></td>
                      <td>${esc(row.requirement)}${embedded ? srcBtn(row.refs, esc) : ''}</td>
                      <td>${esc(row.actual)}</td>
                      <td><span class="cb-pill ${sm.cls}">${sm.label}</span></td>
                      <td>${esc(row.basis)}</td>
                    </tr>`
                      })
                      .join('')
                  : '<tr><td colspan="5" class="cb-empty">该筛选状态下无记录</td></tr>'
              }
            </tbody>
          </table>
        </div>
      </section>

      <!-- 4. 商务评分预估 -->
      <section class="cb-card">
        <div class="cb-card-head between wrap">
          <h3>商务评分预估</h3>
          <span class="cb-score-summary">预估得分 <strong>${esc(data.metrics?.scoreEstimated ?? '—')}</strong> / ${esc(data.metrics?.scoreTotal ?? '—')} 分</span>
        </div>
        <div class="rp-grid cb-table-wrap">
          <table class="cb-table">
            <thead>
              <tr>
                <th style="width:18%">商务评分项</th>
                <th style="width:10%">分值/权重</th>
                <th style="width:30%">客户匹配情况</th>
                <th style="width:11%">预估得分</th>
                <th style="width:31%">优势 / 失分说明</th>
              </tr>
            </thead>
            <tbody>
              ${(data.scoring || [])
                .map(
                  (s) => `
                <tr>
                  <td><strong>${esc(s.item)}</strong></td>
                  <td>${esc(s.max)}</td>
                  <td>${esc(s.match)}</td>
                  <td><strong class="${s.tone === 'loss' ? 'cb-txt-warn' : 'cb-txt-ok'}">${esc(s.estimated)}</strong></td>
                  <td><span class="cb-dot-${esc(s.tone || 'advantage')}"></span>${esc(s.note)}</td>
                </tr>`,
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </section>

      <!-- 5. 投标注意事项 & 综合投标建议 -->
      <div class="cb-grid-2">
        <section class="cb-card">
          <div class="cb-card-head">
            <h3>投标注意事项</h3>
          </div>
          <div class="cb-notice-grid">
            ${(data.notices || [])
              .map(
                (n) => `
              <div class="cb-notice-box">
                <small>${esc(n.label)}</small>
                <div>${esc(n.value)}</div>
              </div>`,
              )
              .join('')}
          </div>
        </section>

        <section class="cb-card">
          <div class="cb-card-head">
            <h3>综合投标建议</h3>
          </div>
          <div class="cb-advice-lead">${esc(data.advice?.decision || '')}</div>
          <ol class="cb-advice-list">
            ${(data.advice?.steps || []).map((step) => `<li>${esc(step)}</li>`).join('')}
          </ol>
        </section>
      </div>
    </div>
  `
}
