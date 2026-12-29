/**
 * 全量评分权重分布、主/客观分拆解与得分策略引擎
 * - 完整提取价格 / 技术 / 商务(资信/诚信) 权重分布并识别高分重点倾斜板块
 * - 逐项区分【客观分】与【主观分】：
 *   * 客观分：拆出“主证 + 配套佐证”成套校验（缺一不可），业绩 N+ 冗余建议，未要求荣誉附文末提示
 *   * 主观分：拆出评分档位导向、关联采购需求痛点，并按保守区间预留扣分缓冲
 */
import { uniq } from './evidence.js'

const OBJECTIVE_RE =
  /证书|学历|社保|社会保障|资质|认证|ISO|HACCP|业绩|合同|冷库|容积|场所|厂房|面积|车辆|冷藏车|冷冻车|软件著作权|系统.*截图|诚信|行政处罚|人员.*情况|负责人情况|技术人员|健康证|保单|保险|注册资本|营业执照|财务|纳税/
const SUBJECTIVE_RE =
  /方案|预案|制度|流程|措施|组织|规划|保障|服务内容|理解|思路|管理体系设计|售后.*方案|培训.*方案|验收.*方案/

const EVIDENCE_PAIRS = [
  {
    match: /负责人|技术人员|人员|团队|食品安全员|检验员/,
    items: ['人员职称/技能证书或学历证明', '近 3 个月投标人社保证明（自有在职佐证）', '有效健康证明（如要求）'],
    tip: '人员证书与社保证明须成套提供、姓名一致，缺任一项该人员不计分。',
  },
  {
    match: /场所|厂房|仓储|面积/,
    items: ['自有房产证或有效租赁合同', '面积佐证页及租赁期限覆盖说明'],
    tip: '证明材料须清晰体现建筑面积（㎡）与地址，面积无法判断则视为材料无效。',
  },
  {
    match: /冷库|容积/,
    items: ['冷库自有产权或租赁协议', '冷库容积（m³）证明或第三方测绘/验收报告'],
    tip: '必须明确体现冷冻/冷藏库总容积（立方米），无容积数据的协议不得分。',
  },
  {
    match: /车辆|冷藏车|冷冻车|运输/,
    items: ['车辆行驶证扫描件（核验车辆类型/温控属性）', '自有发票/登记证或有效车辆租赁合同', '道路运输证/经营许可证'],
    tip: '行驶证与权属/租赁证明缺一不可，且须核验冷藏/冷冻属性是否匹配计分项。',
  },
  {
    match: /信息化|软件|溯源|系统/,
    items: ['计算机软件著作权登记证书或租赁使用合同', '系统核心功能界面截图（辅助评委判断功能模块）'],
    tip: '若软著名称与评分项名称不完全一致，务必补附系统功能截图证明用途相符。',
  },
  {
    match: /业绩|合同/,
    items: ['同类项目合同关键页（含标的、金额、盖章与签订日期）', '履约验收报告或采购人满意评价证明（如评分表要求）'],
    tip: '业绩加分项要求 N 份时，建议多备 1–2 份（>N 份）以防个别合同被专家判定无效。',
  },
  {
    match: /认证|ISO|HACCP/,
    items: ['有效期内体系认证证书扫描件', '国家认监委全国认证认可信息公共服务平台查询有效截图'],
    tip: '证书须在有效期内，建议附带认监委官网有效状态查询截图避免被质疑失效。',
  },
  {
    match: /诚信|信用|守合同/,
    items: ['信用中国/中国政府采购网无失信记录查询截图', '诚信声明函或荣誉证明（如有）'],
    tip: '截图须体现查询日期且在招标公告发布之后。',
  },
]

function detectScoreType(name, ruleText = '') {
  const combined = `${name} ${ruleText}`
  if (SUBJECTIVE_RE.test(name) && !OBJECTIVE_RE.test(name)) return '主观分'
  if (OBJECTIVE_RE.test(name)) return '客观分'
  if (/优评分标准|良评分标准|中评分标准|差评分标准|评审委员会.*综合评价|内容合理性|思路清晰/.test(combined)) {
    return '主观分'
  }
  if (OBJECTIVE_RE.test(combined) || /证明材料|扫描件|复印件|每提供\s*\d+\s*(?:辆|名|个|份|项|类)/.test(combined)) {
    return '客观分'
  }
  return '主观分'
}

function inferPairedEvidence(name, ruleText = '') {
  const combined = `${name} ${ruleText}`
  for (const spec of EVIDENCE_PAIRS) {
    if (spec.match.test(combined)) {
      return { items: [...spec.items], tip: spec.tip }
    }
  }
  return {
    items: ['对应证明材料/证书扫描件（加盖公章）', '评分细则要求的配套佐证（如合同/查询截图/有效期证明）'],
    tip: '客观分按证明材料给分，所有明示证明要件须成套齐全，缺一可能不得分。',
  }
}

function parseWeightNum(raw) {
  if (raw == null) return null
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw
  const m = String(raw).match(/(\d+(?:\.\d+)?)\s*[%％分]?/)
  return m ? Number(m[1]) : null
}

function extractModuleWeights(rows = [], overview = [], factors = []) {
  const found = { 价格部分: null, 技术部分: null, 商务部分: null }
  const refsByMod = { 价格部分: [], 技术部分: [], 商务部分: [] }

  // 1) 从原文评分汇总行 / 正文提取价格、技术、商务权重
  for (const r of rows) {
    const t = String(r.text || '').replace(/<br\s*\/?>/gi, ' ').replace(/\s+/g, ' ')
    const cells = r.table?.cells?.map((c) => String(c || '').replace(/<br\s*\/?>|\s+/g, '')) || []
    if (cells.length >= 2) {
      const joined = cells.join(' ')
      const pct = cells
        .slice(1)
        .map((c) => c.match(/^(\d+(?:\.\d+)?)\s*[%％]?$/)?.[1])
        .find((v) => v != null && Number(v) > 0 && Number(v) <= 100)
      if (pct != null) {
        if (/^(?:价格|报价|价格部分|投标报价)$/.test(cells[1] || cells[0]) || /价格部分|价格分/.test(joined)) {
          if (found.价格部分 == null && Number(pct) <= 60) {
            found.价格部分 = Number(pct)
            refsByMod.价格部分.push(r.id)
          }
        } else if (/技术部分|技术分|技术评分/.test(joined) && !/方案|场所|冷库|车辆|信息化/.test(joined)) {
          if (found.技术部分 == null && Number(pct) >= 20) {
            found.技术部分 = Number(pct)
            refsByMod.技术部分.push(r.id)
          }
        } else if (/商务部分|资信部分|商务及资信|综合实力/.test(joined) && !/认证|业绩|诚信/.test(joined)) {
          if (found.商务部分 == null && Number(pct) <= 60) {
            found.商务部分 = Number(pct)
            refsByMod.商务部分.push(r.id)
          }
        }
      }
    }
    const inlineP = t.match(/价格(?:部分|分)?\s*[:：]?\s*(\d+(?:\.\d+)?)\s*[%％分]/)
    if (inlineP && found.价格部分 == null && Number(inlineP[1]) <= 60) {
      found.价格部分 = Number(inlineP[1])
      refsByMod.价格部分.push(r.id)
    }
    const inlineT = t.match(/技术(?:部分|评分|分)?\s*[:：]?\s*(\d+(?:\.\d+)?)\s*[%％分]/)
    if (inlineT && found.技术部分 == null && Number(inlineT[1]) >= 20) {
      found.技术部分 = Number(inlineT[1])
      refsByMod.技术部分.push(r.id)
    }
    const inlineB = t.match(/商务(?:部分|评分|分)?\s*[:：]?\s*(\d+(?:\.\d+)?)\s*[%％分]/)
    if (inlineB && found.商务部分 == null && Number(inlineB[1]) <= 60) {
      found.商务部分 = Number(inlineB[1])
      refsByMod.商务部分.push(r.id)
    }
  }

  // 2) 从 overview 补齐技术部分权重
  if (found.技术部分 == null && overview?.length) {
    const w = parseWeightNum(overview[0]['技术分总分/权重'])
    if (w != null) {
      found.技术部分 = w
      refsByMod.技术部分.push(...(overview[0].refs || []))
    }
  }
  if (found.技术部分 == null && factors?.length) {
    const sum = factors.reduce((s, f) => s + (Number(f.weight) || 0), 0)
    if (sum > 0 && sum <= 100) found.技术部分 = Math.round(sum * 10) / 10
  }

  // 3) 若价格与技术明确且总和 < 100，推断商务/资信部分余量（仅作结构展示参考）
  if (found.商务部分 == null && found.价格部分 != null && found.技术部分 != null) {
    const rem = Math.round((100 - found.价格部分 - found.技术部分) * 10) / 10
    if (rem > 0 && rem <= 50) found.商务部分 = rem
  }

  const modules = [
    { name: '技术部分', weight: found.技术部分, refs: uniq(refsByMod.技术部分) },
    { name: '商务 / 资信部分', weight: found.商务部分, refs: uniq(refsByMod.商务部分) },
    { name: '价格部分', weight: found.价格部分, refs: uniq(refsByMod.价格部分) },
  ].filter((m) => m.weight != null)

  const maxW = Math.max(0, ...modules.map((m) => m.weight || 0))
  return modules.map((m) => ({
    ...m,
    priority: m.weight === maxW && m.weight >= 40 ? '核心高权重（重点倾斜）' : m.weight >= 15 ? '重要得分板块' : '常规板块',
  }))
}

/** 从原文提取非技术类评分项（商务/认证/业绩/诚信/价格），与 A3 技术项拼成全量评分项 */
function extractNonTechFactors(rows = []) {
  const found = []
  const seen = new Set()
  const specs = [
    {
      key: '认证情况',
      re: /(?:体系)?认证情况|质量管理体系认证|ISO9001|ISO22000|HACCP/,
      group: '商务/资信',
      scoreType: '客观分',
    },
    {
      key: '同类项目业绩情况',
      re: /同类.*业绩|类似.*业绩|项目业绩情况/,
      group: '商务/资信',
      scoreType: '客观分',
    },
    {
      key: '诚信情况',
      re: /诚信情况|信用评价|履约评价|诚信记录/,
      group: '商务/资信',
      scoreType: '客观分',
    },
    {
      key: '投标报价（价格分）',
      re: /价格分计算方法|投标报价得分|低价优先法|评标基准价/,
      group: '价格部分',
      scoreType: '客观分',
    },
  ]

  for (const spec of specs) {
    const hitRows = rows.filter((r) => {
      const path = r.path || ''
      const inScoreArea = /评标|评分|评审/.test(path) || r.table?.cells?.length >= 3
      return inScoreArea && spec.re.test(r.text || '')
    })
    if (!hitRows.length || seen.has(spec.key)) continue
    seen.add(spec.key)
    const first = hitRows[0]
    const cells = first.table?.cells || []
    let weight = null
    for (const c of cells) {
      const m = String(c).trim().match(/^(\d+(?:\.\d+)?)\s*[%％]?$/)
      if (m && Number(m[1]) > 0 && Number(m[1]) <= 40 && Number(m[1]) !== 100) {
        // Skip row index column if there's another numeric column
        weight = Number(m[1])
      }
    }
    const inlineW = first.text.match(/(?:权重|分值|占)\s*[:：]?\s*(\d+(?:\.\d+)?)\s*[%％分]/)
    if (weight == null && inlineW && Number(inlineW[1]) <= 40) weight = Number(inlineW[1])
    const paired = inferPairedEvidence(spec.key, first.text)
    found.push({
      id: 'BIZ_' + (found.length + 1),
      name: spec.key,
      group: spec.group,
      scoreType: spec.scoreType,
      weight,
      points: null,
      ruleSummary: first.text.replace(/\s+/g, ' ').slice(0, 180),
      pairedEvidence: paired.items,
      strategyTip: paired.tip,
      refs: uniq(hitRows.slice(0, 2).map((r) => r.id)),
    })
  }
  return found
}

/**
 * 构建全量评分策略（技术 + 商务 + 价格；客观分 vs 主观分；保守估分推演）
 */
export function buildScoreStrategy({ rows = [], factors = [], overview = [], requirements = [] }) {
  const activeFactors = (factors || []).filter((x) => !x.superseded)
  const weightDistribution = extractModuleWeights(rows, overview, activeFactors)
  const nonTechItems = extractNonTechFactors(rows)

  // 提取采购需求中的关键痛点词，供主观分紧扣甲方需求使用
  const reqHighlights = uniq(
    (requirements || [])
      .filter((r) => !r.superseded && r.text)
      .filter((r) => /★|冷链|8℃|分车|健康证|2\s*小时|快检|定量检测|溯源|95%|保额|投诉|退出/.test(r.text))
      .map((r) => r.details?.要点 || r.details?.主题 || r.text.slice(0, 26))
      .filter(Boolean),
  ).slice(0, 8)

  const objectiveItems = []
  const subjectiveItems = []

  for (const f of activeFactors) {
    const name = f.details?.评审因素 || f.details?.因素名称 || f.text.slice(0, 30)
    const sType = detectScoreType(name, f.text)
    const weight = f.weight != null ? Number(f.weight) : null
    const points = f.points != null ? Number(f.points) : null
    const scoreValue = weight ?? points ?? 0

    if (sType === '客观分') {
      const paired = inferPairedEvidence(name, f.text)
      const countMatch = f.text.match(/(?:至少|不少于|每提供|最多|最高)[^\d]{0,8}(\d+)\s*(?:份|项|个|名|辆)/)
      const extraHint = /业绩|合同/.test(name)
        ? `若要求 ${countMatch ? countMatch[1] : 'N'} 份同类业绩，建议额外多备 1–2 份防废项。`
        : ''
      objectiveItems.push({
        id: f.id,
        name,
        group: f.kind || '技术部分',
        weight,
        points,
        scoreValue,
        pairedEvidence: paired.items,
        strategyTip: [paired.tip, extraHint].filter(Boolean).join(' '),
        refs: f.refs || [],
      })
    } else {
      const subUnits = (f.units || []).slice(0, 6)
      const highPriority = (weight != null && weight >= 10) || (points != null && points >= 10)
      subjectiveItems.push({
        id: f.id,
        name,
        group: f.kind || '技术部分',
        weight,
        points,
        scoreValue,
        highPriority,
        subUnits,
        strategyTip: highPriority
          ? `高权重主观方案（${weight != null ? weight + '%' : points + '分'}），须围绕“优”档标准逐项展开并紧扣采购需求痛点，估分建议预留 15%–20% 扣分缓冲。`
          : '紧扣评分档位描述与甲方核心诉求点对点论述，估算得分预留扣分余量。',
        focusPoints: subUnits.length ? subUnits : reqHighlights.slice(0, 4),
        refs: f.refs || [],
      })
    }
  }

  for (const b of nonTechItems) {
    if (b.name.includes('报价')) continue
    objectiveItems.push({
      ...b,
      scoreValue: b.weight ?? b.points ?? 0,
    })
  }

  const objTotal = Math.round(objectiveItems.reduce((s, x) => s + (x.weight || 0), 0) * 10) / 10
  const subjTotal = Math.round(subjectiveItems.reduce((s, x) => s + (x.weight || 0), 0) * 10) / 10
  const priceWeight = weightDistribution.find((m) => m.name.includes('价格'))?.weight ?? null

  // 主观分保守估分推演（预留 15%–25% 扣分缓冲，绝不按满分虚估）
  const subjConservativeLow = Math.round(subjTotal * 0.75 * 10) / 10
  const subjConservativeHigh = Math.round(subjTotal * 0.85 * 10) / 10

  return {
    weightDistribution,
    objectiveItems,
    subjectiveItems,
    nonTechItems,
    reqHighlights,
    summary: {
      objectiveCount: objectiveItems.length,
      subjectiveCount: subjectiveItems.length,
      objectiveWeight: objTotal,
      subjectiveWeight: subjTotal,
      priceWeight,
      subjectiveConservativeRange: subjTotal > 0 ? [subjConservativeLow, subjConservativeHigh] : null,
      extraHonorTip: '评分表未强制要求的企业优质荣誉、行业奖项、检测资质或超额业绩，建议统一整理放入标书文末补充材料区以增强评委综合印象。',
    },
  }
}
