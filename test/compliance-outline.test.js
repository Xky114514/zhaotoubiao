import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

Object.assign(process.env, {
  BID_DB: ':memory:',
  BID_IGNORE_ENV: '1',
  ANTHROPIC_AUTH_TOKEN: '',
  OPENAI_API_KEY: '',
  BID_ENABLE_LANGFUSE: 'false',
})

const { split } = await import('../core/source.js')
const { evidenceIndex, requiredItems } = await import('../core/evidence.js')
const { extractAdmissionChecklist } = await import('../core/commercial.js')
const { buildScoreStrategy } = await import('../core/score-strategy.js')
const { extractBidComposition, buildComplianceSkeleton, enrichOutlineWithScoring } = await import(
  '../core/outline-pipeline.js'
)
const { scoped } = await import('../core/store.js')
const { customerTenant, customerRequest } = await import('../core/cloud-customer.js')

const FOOD_TENDER_MD = `# 深圳市某学校食堂食材配送服务项目招标文件

## 第一章 招标公告与资格要求
- 项目编号：SZZXCG-2025-99001
- 预算金额：人民币 500 万元（最高限价 500 万元，投标报价不得超过最高限价）
- 投标人须具有有效营业执照及有效的《食品经营许可证》。
- 符合《中华人民共和国政府采购法》第二十二条规定，按招标文件附件模板出具《政府采购投标及履约承诺函》。
- 投标人须自行书面承诺不向采购人提供转基因食品及假冒伪劣产品（未提供固定模板，自拟）。
- 本项目不接受联合体投标，不接受进口产品参与投标。
- 中标供应商不得非法转包或分包，严禁使用货拉拉、美团跑腿等第三方配送平台送货。

## 第二章 采购需求
### 2.1 人员与冷链车辆 ★
- 配备不少于 5 名在职服务团队（含项目负责人 1 名、食品安全员 2 名、检验员 2 名），均须持有效健康证上岗。
- 配送车辆须具备道路运输经营许可证与车辆行驶证，鲜肉全程冷链运输温度≤8℃，鲜肉与鸡蛋必须分车配送。
- 临时加货须 2 小时内送达，每批次须提供生鲜快检报告，每季度提交第三方定量检测报告。

## 第三章 评标办法与评分标准
评标方法：综合评分法。其中：价格部分占 10%，技术部分占 75%，商务部分占 15%。

| 序号 | 评分项 | 权重(%) | 评分准则 |
| --- | --- | --- | --- |
| 1 | 价格 | 10 | 价格分计算方法：低价优先法，投标报价得分=(评标基准价/投标报价)×100 |
| 2 | 配送服务方案 | 15 | 包括：1.货源采购渠道；2.供货保障；3.品质监控；4.日常管理组织；5.质量安全控制措施。每项12分最高60分，优40分、良25分、中10分、差0分。 |
| 3 | 质量保证方案 | 15 | 包括：1.来源；2.加工；3.包装；4.保存；5.运输；6.质量追溯。每项12分最高60分，优40分、良25分、中10分、差0分。 |
| 4 | 应急方案 | 10 | 包括：1.物流配送应急预案；2.食品安全应急预案；3.自然灾害应急预案；4.退货加急应急预案。 |
| 5 | 拟安排的项目负责人情况 | 3 | 须为投标人自有员工，提供食品安全管理员证书及近3个月社保证明扫描件。 |
| 6 | 拟投入本项目配送场所 | 5 | 自有厂房或租赁场所面积5000平方米以上得100分，须提供房产证或租赁合同证明材料。 |
| 7 | 冷库容积情况 | 5 | 自有或租赁冷库总容积3000立方米以上得100分，须提供容积证明材料。 |
| 8 | 配送车辆情况 | 5 | 自有或租赁冷藏车每辆20分最高60分，冷冻车每辆20分最高40分，须提供车辆行驶证及租赁合同。 |
| 9 | 信息化管理情况 | 4 | 具有自有或租赁溯源/配送信息化系统，须提供软件著作权证书及功能截图。 |
| 10 | 体系认证情况 | 5 | 具有有效 ISO9001、ISO22000、HACCP 质量管理体系认证证书。 |
| 11 | 同类项目业绩情况 | 5 | 提供近三年至少 3 份学校食堂食材配送同类项目业绩合同及履约评价。 |
| 12 | 诚信情况 | 5 | 信用中国无行政处罚及失信记录查询截图。 |

## 第四章 投标文件组成与格式
投标文件须严格按以下顺序和格式编制（不得自行删减或更改顺序）：
1、投标人基本情况与资格证明文件
2、投标函及政府采购投标及履约承诺函（附件格式）
3、开标一览表及投标报价文件
4、商务响应与认证业绩文件
5、技术响应与食材配送服务方案
6、其他说明与补充材料（允许投标人在文末自行补充其他需要说明的资料）
`

test('并行分支①：资格性与符合性准入清单严格区分实证证书、承诺函与禁止红线', () => {
  const idx = evidenceIndex(FOOD_TENDER_MD, split(FOOD_TENDER_MD))
  const admission = extractAdmissionChecklist(idx.rows)

  assert.ok(admission.stats.total >= 6, '应拆出完整准入清单')
  assert.ok(admission.stats.certificateCount >= 2, '应识别营业执照/食品经营许可证等实证证书')
  assert.ok(admission.stats.commitmentCount >= 1, '应识别承诺函类条款')
  assert.ok(admission.stats.prohibitionCount >= 3, '应识别联合体、进口/转基因、转包/第三方配送等禁止红线')

  const certs = admission.items.filter((x) => x.evidenceType === 'certificate')
  const commits = admission.items.filter((x) => x.evidenceType === 'commitment')
  const bans = admission.items.filter((x) => x.evidenceType === 'prohibition')

  assert.ok(certs.some((x) => /食品经营许可/.test(x.category)))
  assert.ok(commits.some((x) => x.hasTemplate === true), '应标记自带模板的承诺函')
  assert.ok(bans.some((x) => /联合体/.test(x.category)))
  assert.ok(bans.some((x) => /转包|分包|第三方配送/.test(x.category)))
  assert.ok(bans.some((x) => /进口|转基因/.test(x.category)))
})

test('并行分支③：全量评分策略区分权重分布、客观分成套佐证与主观分保守缓冲', () => {
  const idx = evidenceIndex(FOOD_TENDER_MD, split(FOOD_TENDER_MD))
  const factors = [
    {
      id: 'F1',
      kind: '技术部分',
      weight: 15,
      text: '配送服务方案：1.货源采购渠道；2.供货保障；3.品质监控；4.日常管理组织；5.质量安全控制措施。优40分良25分中10分差0分。',
      details: { 评审因素: '配送服务方案' },
      units: ['货源采购渠道', '供货保障', '品质监控', '日常管理组织', '质量安全控制措施'],
      refs: ['B1'],
    },
    {
      id: 'F2',
      kind: '技术部分',
      weight: 15,
      text: '质量保证方案：1.来源；2.加工；3.包装；4.保存；5.运输；6.质量追溯。优40分良25分。',
      details: { 评审因素: '质量保证方案' },
      units: ['来源', '加工', '包装', '保存', '运输', '质量追溯'],
      refs: ['B2'],
    },
    {
      id: 'F3',
      kind: '技术部分',
      weight: 3,
      text: '拟安排的项目负责人情况：提供证书及近3个月社保证明扫描件。',
      details: { 评审因素: '拟安排的项目负责人情况' },
      refs: ['B3'],
    },
    {
      id: 'F4',
      kind: '技术部分',
      weight: 5,
      text: '配送车辆情况：自有或租赁冷藏车每辆20分，须提供车辆行驶证及租赁合同。',
      details: { 评审因素: '配送车辆情况' },
      refs: ['B4'],
    },
  ]
  const strategy = buildScoreStrategy({
    rows: idx.rows,
    factors,
    overview: [{ '技术分总分/权重': '75% (75 分)', refs: ['B1'] }],
    requirements: [{ id: 'R1', text: '鲜肉全程冷链运输温度≤8℃，临时加货2小时内送达。', details: { 主题: '冷链配送' } }],
  })

  const techMod = strategy.weightDistribution.find((m) => m.name.includes('技术'))
  const priceMod = strategy.weightDistribution.find((m) => m.name.includes('价格'))
  assert.equal(techMod?.weight, 75)
  assert.equal(priceMod?.weight, 10)
  assert.match(techMod?.priority || '', /高权重/)

  assert.ok(strategy.subjectiveItems.length >= 2)
  assert.ok(strategy.objectiveItems.length >= 2)

  // 客观分应拆出成套佐证清单（证书 + 社保 / 行驶证 + 合同）
  const personObj = strategy.objectiveItems.find((x) => /负责人/.test(x.name))
  assert.ok(personObj?.pairedEvidence?.some((e) => /社保/.test(e)), '人员客观分须含社保配套佐证')
  const perfObj = strategy.objectiveItems.find((x) => /业绩/.test(x.name))
  assert.ok(perfObj && /多备|N/.test(perfObj.strategyTip), '业绩项须给出 >N 冗余备份提示')

  // 主观分保守估分区间（预留 15%-25% 扣分缓冲，不虚估满分）
  assert.ok(Array.isArray(strategy.summary.subjectiveConservativeRange))
  const [low, high] = strategy.summary.subjectiveConservativeRange
  assert.ok(low < high && high < strategy.summary.subjectiveWeight)
})

test('强串行两步：步骤①锁死招标文件一级组成 → 步骤②评分表点对点三级拆解与应标要点挂载', () => {
  const idx = evidenceIndex(FOOD_TENDER_MD, split(FOOD_TENDER_MD))
  const admission = extractAdmissionChecklist(idx.rows)
  const composition = extractBidComposition(idx.rows, requiredItems(idx.rows))
  assert.equal(composition.source, 'tender_composition')
  assert.equal(composition.items.length, 6)
  assert.equal(composition.items[0].title, '投标人基本情况与资格证明文件')
  assert.equal(composition.items[4].title, '技术响应与食材配送服务方案')

  const skeleton = buildComplianceSkeleton({
    composition,
    admissionChecklist: admission.items,
    locked: false,
  })
  assert.equal(skeleton.roots.length, 6)
  assert.equal(skeleton.lockedRootCount, 6)
  assert.ok(skeleton.roots.every((r) => r.originLocked === true && r.fromTender === true))

  const factors = [
    {
      id: 'F1',
      kind: '技术部分',
      weight: 15,
      text: '配送服务方案：1.货源采购渠道；2.供货保障；3.品质监控。',
      details: { 评审因素: '配送服务方案' },
      units: ['货源采购渠道', '供货保障', '品质监控'],
      refs: ['B1'],
    },
    {
      id: 'F2',
      kind: '技术部分',
      weight: 5,
      text: '配送车辆情况：自有或租赁冷藏车行驶证及合同。',
      details: { 评审因素: '配送车辆情况' },
      refs: ['B2'],
    },
  ]
  const scoreStrategy = buildScoreStrategy({ rows: idx.rows, factors, overview: [], requirements: [] })
  const complianceOutline = enrichOutlineWithScoring({
    skeleton,
    modelNodes: [],
    factors,
    requirements: [],
    scoreStrategy,
  })

  // 验证一级大纲 100% 沿用招标文件原版顺序
  const roots = complianceOutline.nodes.filter((n) => !n.parent)
  assert.deepEqual(
    roots.map((r) => r.title),
    composition.items.map((x) => x.title),
  )

  // 验证评分项点对点覆盖零漏项，且带三级标题与 guidance 应标要点
  assert.equal(complianceOutline.coverageSummary.missingFactors.length, 0)
  const planL2 = complianceOutline.nodes.find((n) => n.title === '配送服务方案')
  assert.ok(planL2, '评分项应映射为二级标题')
  assert.equal(planL2.guidance?.scoreType, '主观分')
  assert.ok(planL2.guidance?.keyPoints?.length > 0)

  const planL3 = complianceOutline.nodes.filter((n) => n.parent === planL2.id)
  assert.ok(planL3.length >= 3, '主观方案下应拆出三级应答标题')

  const extraNode = complianceOutline.nodes.find((n) => /荣誉|超额业绩/.test(n.title))
  assert.ok(extraNode, '文末补充区应预留额外荣誉与超额业绩位置')
})

test('多技术大章模式（如独立技术标组成）：各评分项精准归属对应一级大章，不重复套娃也不混入营业执照', () => {
  const splitTechMd = `# 某校食堂食材配送招标文件
## 投标文件组成
1. 配送服务方案
2. 质量保证方案
3. 配送人员与车辆配置
4. 冷链及食材溯源管理
5. 售后服务`
  const idx = evidenceIndex(splitTechMd, split(splitTechMd))
  const admission = extractAdmissionChecklist(idx.rows)
  const composition = extractBidComposition(idx.rows, requiredItems(idx.rows))
  const skeleton = buildComplianceSkeleton({ composition, admissionChecklist: admission.items, locked: false })
  const factors = [
    { id: 'F1', kind: '技术部分', weight: 20, text: '配送服务方案', details: { 评审因素: '配送服务方案' }, units: ['供货计划', '路线安排'], refs: [] },
    { id: 'F2', kind: '技术部分', weight: 20, text: '质量保证方案', details: { 评审因素: '质量保证方案' }, units: ['进货查验', '食材检测'], refs: [] },
    { id: 'F3', kind: '技术部分', weight: 10, text: '配送人员配置：健康证明与社保', details: { 评审因素: '配送人员配置' }, refs: [] },
    { id: 'F4', kind: '技术部分', weight: 10, text: '配送车辆配置：冷藏车行驶证', details: { 评审因素: '配送车辆配置' }, refs: [] },
    { id: 'F5', kind: '技术部分', weight: 10, text: '冷链管理', details: { 评审因素: '冷链管理' }, units: ['温度监测'], refs: [] },
    { id: 'F6', kind: '技术部分', weight: 10, text: '食材溯源管理', details: { 评审因素: '食材溯源管理' }, units: ['批次追溯'], refs: [] },
    { id: 'F7', kind: '技术部分', weight: 5, text: '售后服务', details: { 评审因素: '售后服务' }, units: ['投诉处理'], refs: [] },
  ]
  const strategy = buildScoreStrategy({ rows: idx.rows, factors, overview: [], requirements: [] })
  const out = enrichOutlineWithScoring({ skeleton, modelNodes: [], factors, requirements: [], scoreStrategy: strategy })

  const roots = out.nodes.filter((n) => !n.parent)
  assert.equal(roots.length, 5)
  // 一级大章「1 配送服务方案」下不应再出现同名子项「配送服务方案」或「营业执照」
  const r1Children = out.nodes.filter((n) => n.parent === roots[0].id)
  assert.ok(!r1Children.some((n) => /营业执照|承诺函|配送服务方案/.test(n.title)), '不应污染或重复套娃一级大章')
  assert.ok(r1Children.some((n) => n.title === '供货计划'), '细分应答点应直接挂在同名一级大章下')

  // 「配送人员配置」和「配送车辆配置」应精准归属「3 配送人员与车辆配置」下
  const r3Children = out.nodes.filter((n) => n.parent === roots[2].id)
  assert.ok(r3Children.some((n) => n.title === '配送人员配置'))
  assert.ok(r3Children.some((n) => n.title === '配送车辆配置'))

  // 「冷链管理」和「食材溯源管理」应精准归属「4 冷链及食材溯源管理」下
  const r4Children = out.nodes.filter((n) => n.parent === roots[3].id)
  assert.ok(r4Children.some((n) => n.title === '冷链管理'))
  assert.ok(r4Children.some((n) => n.title === '食材溯源管理'))

  // 「5 售后服务」应直接承载评分与「投诉处理」子节
  assert.equal(roots[4].guidance?.scoreType, '主观分')
  assert.ok(out.nodes.some((n) => n.parent === roots[4].id && n.title === '投诉处理'))
  assert.equal(out.coverageSummary.missingFactors.length, 0)
})

test('端到端离线闭环：无企业画像时并行产出准入清单与评分策略，串行生成并可保存合规标书大纲', async () => {
  const hash = createHash('sha256').update('secret-token').digest('hex')
  const tenant = customerTenant('Bearer secret-token', hash)
  let docs = {}
  async function req(data) {
    const res = await scoped(docs, () => customerRequest(tenant, data))
    docs = JSON.parse(JSON.stringify(docs))
    return res.value
  }

  const { id } = await req({
    action: 'submit',
    filename: 'food-tender.md',
    key: 'food-e2e-1',
    analysisMode: 'tech',
    markdown: FOOD_TENDER_MD,
  })

  let state
  for (let i = 0; i < 60; i++) {
    state = await req({ action: 'status', id, advance: true })
    if (!['queued', 'running'].includes(state.status)) break
  }
  assert.equal(state.status, 'confirm')
  const { lot, revision } = state.packs[0]

  // 无企业画像时，分析完成后即刻并行返回准入清单、投标组成骨架、全量评分策略，不阻塞！
  const beforeOutline = await req({ action: 'analysis', id, lot })
  assert.ok(beforeOutline.admission?.items?.length >= 6)
  assert.equal(beforeOutline.composition?.items?.length, 6)
  assert.ok(beforeOutline.scoreStrategy?.weightDistribution?.length >= 2)
  assert.equal(beforeOutline.complianceOutline, null)

  // 触发串行大纲生成（步骤① + 步骤②）
  await req({ action: 'generateOutline', id, lot, revision })
  for (let i = 0; i < 20; i++) {
    state = await req({ action: 'status', id, advance: true })
    if (state.status === 'done') break
  }
  assert.equal(state.status, 'done')

  const afterOutline = await req({ action: 'analysis', id, lot })
  assert.ok(afterOutline.complianceOutline?.nodes?.length >= 6)
  assert.equal(afterOutline.complianceOutline.coverageSummary.lockedRootCount, 6)

  // 验证执行链路 spans 完整记录了并行前置与串行步骤①②，且 span.id === key
  const allSpans = Object.entries(docs)
    .filter(([k]) => k.startsWith('attempt/'))
    .flatMap(([, a]) => Object.entries(a.spans || {}))
  for (const [k, s] of allSpans) assert.equal(k, s.id, 'span key 必须与 span.id 一致')
  const spanTitles = allSpans.map(([, s]) => s.title)
  assert.ok(spanTitles.some((t) => t.includes('并行前置 · 资格准入清单与投标组成骨架')))
  assert.ok(spanTitles.some((t) => t.includes('串行步骤①')))
  assert.ok(spanTitles.some((t) => t.includes('串行步骤②')))

  // 验证用户修改二/三级节点标题并保存后，guidance 与 originLocked 完整保留
  const editedNodes = afterOutline.complianceOutline.nodes.map((n) =>
    n.parent ? { ...n, title: n.title + '（已核对）' } : n,
  )
  await req({
    action: 'saveOutline',
    id,
    lot,
    revision: state.packs[0].revision,
    nodes: editedNodes,
  })
  const reloaded = await req({ action: 'analysis', id, lot })
  assert.ok(reloaded.complianceOutline.nodes.some((n) => n.title.endsWith('（已核对）')))
  assert.ok(reloaded.complianceOutline.nodes.some((n) => n.originLocked === true))
  assert.ok(reloaded.complianceOutline.nodes.some((n) => n.guidance?.keyPoints?.length > 0))
})
