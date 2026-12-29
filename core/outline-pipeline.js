/**
 * 串行标书大纲编排引擎（强串行两步：步骤① 合规主大纲与材料落点骨架 → 步骤② 对照全量评分表点对点拆解与节点应标要点）
 * 核心铁律：
 * 1. 一级主目录必须 100% 沿用招标文件《投标文件组成与格式》的顺序、名称与模块，禁止自行删减重排；
 * 2. 特殊材料精准落位：基础信息表下挂资格证、自带模板原位响应、无模板承诺函归“其他说明/认证”、附加补充材料放文末；
 * 3. 在焊死的一级骨架下，将评分表每一项拆解为二级标题、细分应答/佐证点为三级标题，并为每个节点挂接精炼应标分析与要点建议。
 */
import { normalize } from './source.js'
import { uniq } from './evidence.js'

const TEMPLATE_MODULES_FALLBACK = [
  { key: 'qualification', number: '1', title: '资格证明文件与投标人基本情况', role: 'qualification' },
  { key: 'bid_letter', number: '2', title: '投标函、授权委托书及声明承诺函', role: 'commitment' },
  { key: 'price', number: '3', title: '投标报价文件（开标一览表及分项报价）', role: 'price' },
  { key: 'business', number: '4', title: '商务响应文件（认证、业绩与商务条款偏离表）', role: 'business' },
  { key: 'technical', number: '5', title: '技术响应文件与服务方案', role: 'technical' },
  { key: 'appendix', number: '6', title: '其他说明与补充材料（文末附加区）', role: 'appendix' },
]

function classifyRootRole(title = '') {
  const t = String(title)
  if (/补充|附加|其他说明|其他材料|其他资料|附表/.test(t)) return 'appendix'
  if (/报价|开标一览|价格/.test(t)) return 'price'
  if (/投标函|授权委托|法定代表人|声明|承诺/.test(t)) return 'commitment'
  if (/资格|基本情况|基础信息|营业执照|许可/.test(t)) return 'qualification'
  if (/技术|服务方案|配送|质保|应急|管理制度|实施/.test(t)) return 'technical'
  if (/商务|业绩|认证|资信|诚信|偏离表/.test(t)) return 'business'
  return 'technical'
}

/**
 * 并行分支 4 / 前置提取：从招标文件已解析 rows 抽取《投标文件组成》原版一级目录与格式要求
 */
export function extractBidComposition(rows = [], required = []) {
  // 1) 优先使用 evidence.js 已从《投标文件组成/格式》识别出的 required 顶层项
  const topRequired = (required || []).filter((r) => !r.parent)
  const items = []
  const seen = new Set()

  for (const r of topRequired) {
    const cleanTitle = String(r.title || '').trim()
    if (!cleanTitle || seen.has(normalize(cleanTitle))) continue
    seen.add(normalize(cleanTitle))
    items.push({
      number: r.number || String(items.length + 1),
      title: cleanTitle,
      ref: r.ref,
      locked: !!r.locked,
      role: classifyRootRole(cleanTitle),
      fromTender: true,
    })
  }

  // 2) 若 required 未命中，尝试从含“投标文件组成/格式”路径的表格或编号行补抽
  if (!items.length) {
    const formatRows = rows.filter((r) =>
      /投标文件组成|投标文件格式|响应文件组成|响应文件格式|投标文件目录/.test(r.path || ''),
    )
    for (const r of formatRows) {
      if (r.title) continue
      const m = String(r.text || '').match(
        /^(?:[-*+]\s*)?([（(]?\d+[)）.、．]|[一二三四五六七八九十]+、)\s*([^\n]{2,48})$/,
      )
      if (!m) continue
      const title = m[2].replace(/[（(]格式自定[）)]/g, '').trim()
      if (!title || /注：|说明：|如适用/.test(title) || seen.has(normalize(title))) continue
      seen.add(normalize(title))
      items.push({
        number: m[1].replace(/[、．.]/g, ''),
        title,
        ref: r.id,
        locked: /不得.{0,6}(增|变更|改)|固定格式/.test(r.text),
        role: classifyRootRole(title),
        fromTender: true,
      })
      if (items.length >= 16) break
    }
  }

  // 检测招标文件是否明确提及自带格式模板的承诺函 & 文末附加材料允许说明
  const templateCommitments = uniq(
    rows
      .filter((r) => /承诺函|承诺书|声明函|声明书/.test(r.text || '') && /附件|格式|模板|见第/.test(r.text || ''))
      .map((r) => {
        const m = r.text.match(/[《<「]([^》>」]{2,30}(?:承诺函|承诺书|声明函|声明书))[》>」]/)
        return m ? m[1] : null
      })
      .filter(Boolean),
  )

  const allowAppendix = rows.some((r) => /补充材料|其他材料|其他说明|自行补充|认为需要说明的其他/.test(r.text || ''))

  return {
    source: items.length ? 'tender_composition' : 'standard_fallback',
    items: items.length
      ? items
      : TEMPLATE_MODULES_FALLBACK.map((m) => ({ ...m, ref: rows[0]?.id || null, locked: false, fromTender: false })),
    templateCommitments,
    allowAppendix,
  }
}

/**
 * 串行步骤 ①：搭建「合规标书主大纲与材料落点骨架」
 * - 严守招标文件一级组成顺序，不删减、不重排
 * - 挂接资格实证材料、自带模板承诺函、无模板承诺函归位与文末补充区
 */
export function buildComplianceSkeleton({ composition, admissionChecklist = [], locked = false }) {
  const roots = []
  const roleBuckets = new Map()

  composition.items.forEach((item, idx) => {
    const id = 'R' + (idx + 1)
    const scope = ['technical', 'appendix'].includes(item.role) ? '技术' : '其他'
    const placementNote =
      item.role === 'qualification'
        ? '基础信息表下附有效资格证书'
        : item.role === 'commitment'
          ? '按原文件模板原位签章'
          : item.role === 'appendix'
            ? '无模板承诺函及额外荣誉放此区'
            : ''

    const node = {
      id,
      number: String(idx + 1),
      title: item.title,
      parent: null,
      scope,
      rootRole: item.role,
      originLocked: !!item.fromTender,
      fromTender: !!item.fromTender,
      locked: !!item.locked || !!locked,
      requirements: [],
      factors: [],
      refs: item.ref ? [item.ref] : [],
      guidance: {
        scoreType:
          item.role === 'qualification' || item.role === 'commitment'
            ? '准入门槛'
            : item.role === 'price'
              ? '客观分'
              : item.role === 'appendix'
                ? '补充区'
                : '',
        priority: item.role === 'qualification' || item.role === 'commitment' ? '否决项' : '常规',
        placementNote,
        keyPoints: [],
        evidenceChecklist: [],
        scoringTip: '',
      },
    }
    roots.push(node)
    if (!roleBuckets.has(item.role)) roleBuckets.set(item.role, node)
  })

  // 在基础资格模块下挂接资格与符合性准入材料落点（仅当一级大纲包含资格/承诺/补充模块时挂靠，不污染纯技术方案大章）
  const nodes = [...roots]
  const qualRoot = roleBuckets.get('qualification') || roleBuckets.get('commitment') || null
  const commitRoot = roleBuckets.get('commitment') || roleBuckets.get('qualification') || null
  const appendixRoot = roleBuckets.get('appendix') || roleBuckets.get('business') || null

  let subIdx = 1
  const addChild = (parent, data) => {
    const id = `${parent.id}_S${subIdx++}`
    const node = {
      id,
      title: data.title,
      parent: parent.id,
      scope: parent.scope,
      requirements: data.requirements || [],
      factors: data.factors || [],
      refs: uniq(data.refs || []),
      guidance: data.guidance,
    }
    nodes.push(node)
    return node
  }

  const certGates = admissionChecklist.filter((x) => x.evidenceType === 'certificate')
  const commitGates = admissionChecklist.filter((x) => x.evidenceType === 'commitment')
  const prohibitionGates = admissionChecklist.filter((x) => x.evidenceType === 'prohibition')

  if (qualRoot && certGates.length && !qualRoot.locked) {
    addChild(qualRoot, {
      title: '营业执照与行业准入资质证书（实证类）',
      refs: certGates.flatMap((x) => x.refs || []),
      guidance: {
        scoreType: '准入门槛',
        priority: '一票否决红线',
        placementNote: '挂靠在基础信息表/资格证明模块下方，须提供真实有效证书扫描件',
        keyPoints: certGates.map((g) => `【必核】${g.category}：${g.requirement.slice(0, 72)}`),
        evidenceChecklist: certGates.map((g) => `${g.category}有效原件扫描件（核验有效期覆盖服务期）`),
        scoringTip: '属于硬性资格审查项，任一有效证书缺失或过期将直接导致资格审查不通过（废标）。',
      },
    })
  }

  if (commitRoot && commitGates.length && !commitRoot.locked) {
    const withTpl = commitGates.filter((x) => x.hasTemplate)
    const noTpl = commitGates.filter((x) => !x.hasTemplate)
    if (withTpl.length) {
      addChild(commitRoot, {
        title: '资格与信用承诺函（按招标文件自带模板）',
        refs: withTpl.flatMap((x) => x.refs || []),
        guidance: {
          scoreType: '准入门槛',
          priority: '一票否决红线',
          placementNote: '招标文件已提供标准模板，直接在此原位按格式填写并盖章即可',
          keyPoints: withTpl.map((g) => `【承诺响应】${g.category}：${g.requirement.slice(0, 72)}`),
          evidenceChecklist: withTpl.map((g) => `按模板签署《${g.category}承诺函/声明函》（无需额外证书）`),
          scoringTip: '仅要求出具承诺函的条款按模板响应即可，重点核对公章与法人签章完整。',
        },
      })
    }
    if (noTpl.length && appendixRoot && !appendixRoot.locked) {
      addChild(appendixRoot, {
        title: '专项补充承诺与说明（无原模板项）',
        refs: noTpl.flatMap((x) => x.refs || []),
        guidance: {
          scoreType: '准入门槛',
          priority: '一票否决红线',
          placementNote: '招标文件未提供统一模板的承诺函，规范归入“其他说明 / 认证情况”板块',
          keyPoints: noTpl.map((g) => `【自拟承诺】${g.category}：${g.requirement.slice(0, 72)}`),
          evidenceChecklist: noTpl.map((g) => `自拟《${g.category}专项承诺函》（加盖公章）`),
          scoringTip: '避免遗漏实质性承诺要求，落款日期与项目名称须与本次投标保持一致。',
        },
      })
    }
  }

  if (prohibitionGates.length && qualRoot) {
    qualRoot.guidance.keyPoints.push(
      ...prohibitionGates.slice(0, 3).map((g) => `【禁止红线】${g.requirement.slice(0, 68)}`),
    )
  }

  return {
    roots,
    nodes,
    source: composition.source,
    lockedRootCount: roots.filter((r) => r.fromTender).length,
  }
}

/**
 * 串行步骤 ②：对照「全量评分表 + 采购需求」做点对点拆解、挂靠二级/三级目录并附带应标要点建议
 */
export function enrichOutlineWithScoring({
  skeleton,
  modelNodes = [],
  factors = [],
  requirements = [],
  scoreStrategy,
}) {
  const nodes = skeleton.nodes.map((n) => ({
    ...n,
    requirements: [...(n.requirements || [])],
    factors: [...(n.factors || [])],
    refs: [...(n.refs || [])],
    guidance: n.guidance ? { ...n.guidance, keyPoints: [...(n.guidance.keyPoints || [])], evidenceChecklist: [...(n.guidance.evidenceChecklist || [])] } : undefined,
  }))

  const roots = nodes.filter((n) => !n.parent)
  const techRoots = roots.filter((r) => r.rootRole === 'technical')
  const techRoot = techRoots[0] || roots.find((r) => r.scope === '技术') || roots[0]
  const bizRoot = roots.find((r) => r.rootRole === 'business') || null
  const priceRoot = roots.find((r) => r.rootRole === 'price') || null
  const appendixRoot = roots.find((r) => r.rootRole === 'appendix') || null

  const GENERIC_STEM = /^(?:配送|服务|食品|食材|项目|管理|方案|技术|商务|综合|采购|投标)$/
  const coreStem = (s = '') => {
    const stripped = normalize(s).replace(
      /(?:服务方案|保障方案|管理方案|实施方案|方案|情况|要求|管理|配置|文件|响应|部分)$/g,
      '',
    )
    const narrowed = stripped.replace(/^(?:投标人|拟投入|拟安排|本项目|本公司|配送|食材|食品)/, '')
    return narrowed.length >= 2 ? narrowed : stripped
  }

  const overlapScore = (a = '', b = '') => {
    const na = normalize(a)
    const nb = normalize(b)
    if (!na || !nb) return 0
    if (na === nb) return 100
    const sa = coreStem(a)
    const sb = coreStem(b)
    if (sa && sb && sa === sb && !GENERIC_STEM.test(sa)) return 90
    if (sa && sa.length >= 2 && !GENERIC_STEM.test(sa) && nb.includes(sa)) return 40 + sa.length
    if (sb && sb.length >= 2 && !GENERIC_STEM.test(sb) && na.includes(sb)) return 30 + sb.length
    // 中文双字词重叠评分（解决“配送人员配置”→“配送人员与车辆配置”、“冷链管理”→“冷链及食材溯源管理”）
    let hits = 0
    for (let i = 0; i < na.length - 1; i++) {
      const bi = na.slice(i, i + 2)
      if (/^(?:配送|服务|方案|管理|情况|投标|项目|食品|食材|本项|公司)$/.test(bi)) continue
      if (nb.includes(bi)) hits += 6
    }
    return hits
  }

  const matchRootForItem = (item) => {
    const { group = '', name = '' } = item
    // 1) 商务/资信/价格大类先找对应一级模块
    if (/商务|资信|认证|业绩|诚信/.test(group) || /认证情况|同类.*业绩|诚信情况/.test(name)) {
      return { root: bizRoot || techRoot, exact: false }
    }
    if (/价格|报价/.test(group)) {
      return { root: priceRoot || bizRoot || techRoot, exact: false }
    }
    // 2) 检查是否存在同名或核心主题完全一致的一级模块（例如“1 配送服务方案”对应评分项“配送服务方案”）
    let best = null
    let bestScore = 0
    const pool = techRoots.length ? techRoots : roots
    for (const r of pool) {
      const sc = overlapScore(name, r.title)
      if (sc > bestScore) {
        bestScore = sc
        best = r
      }
    }
    if (best && bestScore >= 90) return { root: best, exact: true }
    // 3) 当招标文件《投标文件组成》已拆分为多个独立技术大章时，按主题语义精准归属到最匹配的大章下作为二级节点
    if (techRoots.length > 1 && best && bestScore >= 6) {
      return { root: best, exact: false }
    }
    return { root: techRoot || roots[0], exact: false }
  }

  // 把模型生成的细化子节点按父标题建索引，便于合并到规范化的评分项节点下
  const modelChildrenByTitle = new Map()
  const modelById = new Map(modelNodes.map((n) => [n.id, n]))
  for (const mn of modelNodes) {
    if (!mn.parent) continue
    const pNode = modelById.get(mn.parent)
    if (!pNode) continue
    const key = normalize(pNode.title)
    if (!modelChildrenByTitle.has(key)) modelChildrenByTitle.set(key, [])
    modelChildrenByTitle.get(key).push(mn)
  }

  const allScoreItems = [
    ...(scoreStrategy?.subjectiveItems || []).map((x) => ({ ...x, scoreType: '主观分' })),
    ...(scoreStrategy?.objectiveItems || []).map((x) => ({ ...x, scoreType: '客观分' })),
  ]

  // 仅当存在单一汇总技术大章时，将技术部分总权重说明挂载到该总章上
  const topWeight = scoreStrategy?.weightDistribution?.find((m) => m.name.includes('技术'))
  if (techRoot && techRoots.length === 1 && topWeight) {
    techRoot.guidance.weight = `${topWeight.weight}%`
    techRoot.guidance.priority = topWeight.priority
    techRoot.guidance.keyPoints.push(
      `本模块为${topWeight.priority}（占总分 ${topWeight.weight}%），须逐条点对点应答全部技术评分点并紧扣采购需求细则。`,
    )
  }

  let factorSeq = 1
  const coveredFactorIds = new Set()

  for (const item of allScoreItems) {
    const { root: parentRoot, exact } = matchRootForItem(item)
    if (!parentRoot || parentRoot.locked) continue
    const weightText =
      item.weight != null ? `${item.weight}%` : item.points != null ? `${item.points}分` : '按原评分表'

    const itemGuidance = {
      scoreType: item.scoreType,
      weight: weightText,
      priority:
        item.scoreType === '主观分' && item.highPriority
          ? '高分重点投入'
          : item.scoreType === '客观分'
            ? '必拿客观分'
            : '常规得分项',
      placementNote: '',
      keyPoints:
        item.scoreType === '客观分'
          ? [item.strategyTip]
          : [
              item.focusPoints?.length
                ? `重点响应：${item.focusPoints.slice(0, 4).join('、')}（估分预留扣分缓冲）`
                : '紧扣采购需求与评分档位充分论证，估分预留扣分缓冲',
            ],
      evidenceChecklist: item.scoreType === '客观分' ? item.pairedEvidence || [] : [],
      scoringTip: '',
    }

    let targetNode
    if (exact) {
      targetNode = parentRoot
      if (item.id?.startsWith('F') && !targetNode.factors.includes(item.id)) targetNode.factors.push(item.id)
      targetNode.refs = uniq([...targetNode.refs, ...(item.refs || [])])
      targetNode.guidance = itemGuidance
    } else {
      const existing = nodes.find((n) => n.parent === parentRoot.id && normalize(n.title) === normalize(item.name))
      targetNode = existing || {
        id: `${parentRoot.id}_F${factorSeq++}`,
        title: item.name,
        parent: parentRoot.id,
        scope: parentRoot.scope,
        requirements: [],
        factors: item.id?.startsWith('F') ? [item.id] : [],
        refs: uniq(item.refs || []),
        guidance: itemGuidance,
      }
      if (!existing) nodes.push(targetNode)
    }
    if (item.id?.startsWith('F')) coveredFactorIds.add(item.id)

    // 挂载下级细化应答/佐证标题（叶子节点保持简洁，不附冗长模板话术）
    const rawSub =
      item.scoreType === '主观分'
        ? (item.subUnits?.length ? item.subUnits : (modelChildrenByTitle.get(normalize(item.name)) || []).map((x) => x.title))
        : (item.pairedEvidence || []).slice(0, 3)

    let subSeq = 1
    for (const subTitle of uniq(rawSub).slice(0, 6)) {
      const cleanSub = String(subTitle || '').replace(/^\d+[.、．]\s*/, '').trim().slice(0, 36)
      if (!cleanSub || normalize(cleanSub) === normalize(item.name)) continue
      if (nodes.some((n) => n.parent === targetNode.id && normalize(n.title) === normalize(cleanSub))) continue
      nodes.push({
        id: `${targetNode.id}_T${subSeq++}`,
        title: cleanSub,
        parent: targetNode.id,
        scope: targetNode.scope,
        requirements: [],
        factors: item.id?.startsWith('F') ? [item.id] : [],
        refs: uniq(item.refs || []),
      })
    }
  }

  // 仅当存在明确的文末补充区时挂载“额外优质荣誉与超额业绩补充位”
  if (appendixRoot && !appendixRoot.locked && !nodes.some((n) => n.parent === appendixRoot.id && /荣誉|超额业绩/.test(n.title))) {
    nodes.push({
      id: `${appendixRoot.id}_EXTRA`,
      title: '企业额外优质荣誉证书与超额同类业绩补充',
      parent: appendixRoot.id,
      scope: appendixRoot.scope,
      requirements: [],
      factors: [],
      refs: [],
      guidance: {
        scoreType: '补充加分',
        weight: '实力加分',
        priority: '建议补充',
        placementNote: '统一放至标书文末补充材料指定区，不打乱正文规定顺序',
        keyPoints: [
          '客观业绩加分项要求 N 份时，可将超出的 N+1/N+2 份优质合同附于此处作为冗余备份；',
          '评分表未强制要求的行业优质荣誉、权威检测能力认证也可附于文末体现实力。',
        ],
        evidenceChecklist: ['超额同类业绩合同及好评证明', '行业荣誉证书/示范企业资质等加分材料'],
        scoringTip: '只放真实有效且与食材配送强相关的优质佐证，避免堆砌无关材料。',
      },
    })
  }

  // 关联采购要求 R 编号到最贴近的技术节点（便于溯源）
  const techCandidates = nodes.filter((n) => n.scope === '技术' && (!n.parent || techRoots.some((r) => r.id === n.parent)))
  for (const r of requirements || []) {
    if (r.superseded) continue
    const topic = String(r.details?.主题 || r.text || '').slice(0, 8)
    const target =
      techCandidates.find((n) => topic && overlapScore(topic, n.title) >= 6) ||
      techCandidates[0] ||
      techRoot
    if (target && !target.requirements.includes(r.id)) target.requirements.push(r.id)
  }

  // 统一重排父子顺序与多级编号（1 / 1.1 / 1.1.1）
  const byParent = new Map()
  for (const n of nodes) {
    const key = n.parent || null
    if (!byParent.has(key)) byParent.set(key, [])
    byParent.get(key).push(n)
  }
  const ordered = []
  function walk(pid, prefix) {
    const list = byParent.get(pid) || []
    list.forEach((n, i) => {
      const number = prefix ? `${prefix}.${i + 1}` : String(i + 1)
      ordered.push({ ...n, number })
      walk(n.id, number)
    })
  }
  walk(null, '')

  const activeTechFactors = (factors || []).filter((x) => !x.superseded)
  const missingFactors = activeTechFactors
    .filter((f) => !coveredFactorIds.has(f.id))
    .map((f) => ({ id: f.id, name: f.details?.评审因素 || f.text.slice(0, 30) }))

  return {
    nodes: ordered,
    coverageSummary: {
      compositionSource: skeleton.source,
      lockedRootCount: skeleton.lockedRootCount,
      rootCount: roots.length,
      totalFactors: allScoreItems.length,
      coveredFactors: allScoreItems.length - missingFactors.length,
      missingFactors,
      objectiveCount: scoreStrategy?.summary?.objectiveCount || 0,
      subjectiveCount: scoreStrategy?.summary?.subjectiveCount || 0,
    },
  }
}
