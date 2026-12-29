import { formatReport } from './report-output.js'
import { validateReport } from './report-schema.js'
import { repairReport, reconcileExclusions, rowRetry, diagnoseReport } from './report-repair.js'
import { chapters, technicalTopics } from './report-fields.js'
import { z } from 'zod'
import { check, normalize } from './source.js'
import { modules, uniq } from './evidence.js'
import { generate, configFor } from './model.js'
import { current, recordCall } from './ledger.js'

export const roleNames = {
  a2: 'A2 采购要求',
  a3: 'A3 评分标准',
  plan: '拟定技术标目录',
}
const scopeRules = `程序已按 AI 目录选章结果提供本次所需正文块。一次返回所给正文的完整结构化报告，不再选章或请求补查。moreSections 固定为空数组，信息缺口或前后冲突只填 gaps 字符串数组。只引用 blocks 中的原始编号（编号可能跳号），禁止编造编号、推测数字或编造结论。未引用正文由程序自动差集计算，excluded 可返回 []（或仅按 sections 排除整章无关内容），不得排除已引用的行。不要添加示例以外的顶层字段。只返回紧凑合法 JSON，禁止 Markdown 代码块。`
export const rolePrompts = {
  a2: `【采购要求 · 食材配送行业五章精细报告】
本系统专用于食材配送行业招投标文件解析，industry 固定填“食材配送”。只抽取原文可证明的采购需求，不得另列资格、符合性审查、投标手续或评标打分项；技术/履约条款中的★、▲强制约束原样保留。按以下五章填写 kind 和 details，做到覆盖全面、拆解细致、零复读：
1. 项目基本信息（kind="项目基本信息"）：details.字段 仅选 项目名称、项目编号、采购人、采购类别、服务地点、服务期限/周期、服务对象、服务范围、分标包/标项信息。text 只写该字段值。注意：采购人与代理机构分清；采购类别从“项目类型/行业属性”提炼（如服务类（批发业））；服务期限保留续签年限、不续约或试配送期；服务对象保留总人数与分群明细；服务范围列全主副食品类；分标包写明包号与标段名称。
2. 项目整体服务需求（kind="项目整体服务需求"）：details.主题 仅选 项目背景与目标、总体实施要求、服务边界和禁止服务内容。
   - 项目背景与目标：1 条精炼背景与目标，details.要点 可省略；
   - 总体实施要求：逐条拆出禁止转包分包、禁止第三方配送（如货拉拉/美团跑腿等）、特殊时期保障、价格稳定性（折扣率不变）、知识产权保证、接受第三方监管等核心条款，每条配简短 details.要点；
   - 服务边界和禁止服务内容：逐条拆出禁止转基因、严禁假冒变质过期/以次充好、不得私自更改供货单、非不可抗力不得延迟送货等禁令。
3. 分项服务技术细则（kind="分项服务技术细则"）：details.主题 规范归入以下 8 类（${technicalTopics.join('、')}）；若原文对该板块标注了 ★，在主题名末尾附“ ★”。
   - 必须按业务细目拆分多条，严禁把整章揉成一条长段落！重点排查：
     * 人员配置与岗位要求：拆出 团队人数、岗位构成（subitems 列各岗位人数与专人对接）、资质要求（在职/健康证）、管理要求；
     * 车辆与运输要求：拆出 车辆备案（含台账与GPS轨迹）、通行证、车辆资质、冷藏车要求、温度控制（如鲜肉≤8℃）、分车配送（如鲜肉与鸡蛋独立分车）、卫生与防护（subitems 逐条列）、防疫要求；
     * 配送时间与响应时限：拆出 常规配送时间（若需求书与合同条款时间不同如6:00与5:00必须并列写明）、临时加货响应（含加货送达与缺货通知时限）、应急换货时效（当日重送/24h退换）、迟到处罚；
     * 食品安全保障与检测要求：拆出 索证索票、快检筛查（含罚款与品类索引）、定量检测（季度第三方检测）、第三方监管、事故责任；
     * 信息化管理要求：拆出 系统对接（含平台授权码费用）、追溯系统、过渡期保障、违约责任；
     * 质量控制与验收标准：拆出 通用质量要求（剩余保质期1/2与2/3、等级、感官）、包装标识要求（预包装GB7718、非预包装/农产品标识）、分类验收技术指标（在 subitems 中按品类逐条列明：成品粮、食用油、乳制品、鲜蛋、生鲜肉、冷冻水产品、鲜活水产品、新鲜蔬菜和瓜果、调味品，保留全部国标号与理化指标）、验收流程（含验收影像记录保存天数）；
     * 管理制度与考核：拆出 规章管理制度、考核机制（subitems 拆日常/月度/季度考评与满意分值线）、退出机制；
     * 应急处理与投诉响应：拆出 应急预案内容、过渡期应急供应（商超代采及结算口径）、投诉处理（含有效投诉次数解约红线）。
   - 严禁复读：单点细目内容写入 text、subitems 为 []；含多条子项的条目（如岗位构成、卫生与防护、分类验收技术指标、考核机制），text 留空 "" 或仅写一句简短导语，细则放入 subitems，严禁在 text 与 subitems 中重复抄写！
4. 专业子类补充要求（供餐/食材配送）（kind="专业子类补充要求（供餐/食材配送）"）：details.要点 按 货源与渠道、仓储要求、特殊品类要求（subitems 精炼肉类/水产/粮油/蔬果核心控点）、保险要求（食安险与公共责任险保额及受益人）提炼，不整段照搬第 3 章。
5. 交付物与验收（kind="交付物与验收"）：全周期逐项扫描所有交付物，每种一行，details 必填 交付物名称、格式/份数、提交节点、验收标准、验收资料（缺值写“未明确”）。重点核查：配送食材（实物+出厂检验/快检/检疫/温控等全套验收资料）、送货清单（一式几份）、视频影像记录、车辆登记台账、第三方检测报告、信息化数据、质量安全承诺书/备案材料、结算资料（每月发票与汇总清单，不把付款日当交付日）。
仅明确更正时 replaces 指向原块。所有非空 details 值为字符串。未命中条目不输出。
${scopeRules}
只返回 JSON {"category":"服务类（或原文类别）","industry":"食材配送","items":[{"kind":"分项服务技术细则","text":"单点完整内容（多子项条目可留空\"\"）","refs":["B1"],"details":{"主题":"人员配置与岗位要求 ★","要点":"团队人数"},"subitems":[],"replaces":[]}],"moreSections":[],"gaps":[],"excluded":[]}。`,
  a3: `【评分标准 · 食材配送行业技术评分精细报告】
本系统专用于食材配送行业招投标文件解析。只提取技术评分部分；严格按原文父级分组排除商务部分（体系认证、同类业绩等）、诚信情况、价格部分、资格/符合性审查、全标合计和履约考核，不得按人员、车辆、信息化等关键词擅自改动原文归组。未明示填“未明确”，区分“未设置具体合格线”与具体分数线，禁止推测暗标、合格线、分包方式或权重。
1. 技术评分总览 overview：按包及阶段记录技术分组，保留原文技术分总分/权重（如“75% (75 分)”或“75%”），不换算不求和；无依据则返回 []。
2. 技术评分点明细 items：按原文顺序，每个技术评分因素只一条。kind 填原技术组名（如“技术”）。details 必填：
   - 原编号（原文序号，缺则写“未明确”）
   - 评审因素（原文评分项名称）
   - 评审维度（简明凝练，如“方案内容完整性及质量评价”“资源配置方案（冷库容积）”）
   - 是否暗标（有依据写“是/否”及说明，无依据写“未明确”）
   - 是否强制（有前置“须为自有员工，否则不得分”或否决关联时写清条件，无则写“否”或“未明确”）
   - 来源位置（如“评标信息表序号 2-1”或“第5页评标信息”）
   不得拆开同一因素的评分内容、各档得分、扣分、封顶、例外、证明材料和缺失后果。refs 仅引用该因素完整规则行（含跨页续行），禁止混入相邻因素、表头行或总分行。独立评分表格行的 text 填“@原文”由系统无损回填完整规则；非表格段落逐字保留完整规则并换行分项。units 列出主观方案中明确考察的子项要点（供目录编制）。
   points 为原始满分，weight 为百分数（0-100），未明示或混合不可拆填 null，不用单项得分作满分。提交前自检：各技术项权重之和是否等于总览技术权重，若有差异或原序号跳号写入 gaps。无技术评分时 items 为 []，不虚构零分。
3. 剔除说明 excludedNotes：用简明字符串数组逐类说明本次已剔除的非技术评分板块（如商务/资信类的认证情况、同类项目业绩、诚信情况，以及价格分计算方法），便于核对总分构成。
${scopeRules}
只返回 JSON {"method":"原文评审方法或未明确","overview":[{"评分章节名称":"技术部分","技术分总分/权重":"75% (75 分)","技术标合格线":"未明确","是否分标包":"未明确","暗标/明标要求":"未明确","refs":["B1"]}],"items":[{"kind":"技术","text":"@原文","refs":["B2"],"points":100,"weight":15,"units":["货源、采购渠道"],"details":{"原编号":"1","评审因素":"配送服务方案","评审维度":"方案内容完整性及质量评价","是否暗标":"未明确","是否强制":"未明确","来源位置":"评标信息表序号 2-1"}}],"excludedNotes":["商务/资信类：已剔除认证情况、同类项目业绩情况及诚信情况评分","价格类：已剔除价格分计算方法"],"moreSections":[],"gaps":[],"excluded":[]}。`,
  plan: `【合规标书三级大纲与应标要点 · 两步串行规范】
本系统专注对招标文件进行评标拆解与应标指导（不撰写标书正文）。请严格按以下两步规范编制目录，不得把招标文件目录当投标目录：
第一步（锁死合规主框架）：一级标题必须 100% 沿用招标文件《投标文件组成 / 标书格式》（required）列明的模块名称与先后顺序，严禁自行删减、合并或调换一级顺序；基础信息表下挂营业执照等资格证明，自带模板的承诺函原位响应，无模板承诺函归入“其他说明/认证情况”，附加/补充材料统一放至文末指定位置。
第二步（对照评分表点对点拆解）：在对应一级模块下，将评分表每一个得分项拆为二级标题（高权重板块优先细化、零漏项），再拆出三级细分应答点或佐证材料挂靠点；每条标题精炼在 4-24 字以内，严禁把招标原文长段塞进标题。报价、资格、纯商务等非技术模块标记 scope:"其他"，技术响应模块标记 scope:"技术"。
父节点先列出，parent 填父节点 id；可为重要节点附简明 guidance（{"scoreType":"客观分|主观分|准入门槛|补充加分","weight":"权重或分值","keyPoints":["应标要点"],"evidenceChecklist":["配套佐证"]}）。输出紧凑合法 JSON：{"nodes":[{"id":"N1","title":"资格证明文件","scope":"其他","parent":null,"requirements":[],"factors":[],"refs":["B1"]}]}。`,
}
export const roleIds = Object.keys(rolePrompts)
const selectionTasks = {
  a2: '选出【食材配送采购要求】所需的全部章节分块：必须包含招标文件信息/招标公告/项目基本信息、用户需求书/采购需求、实质性条款、技术要求、验收技术要求、配送与服务要求、考核与退出机制、应急处理制度、商务要求、合同条款中涉及配送时间/临时加货/保险/违约/结算资料交付的章节，以及更正/补遗公告。跳过纯评标打分细则表、纯资格/符合性审查表和纯投标格式模板。',
  a3: '选出【食材配送技术评分标准】所需的全部章节分块：必须包含招标文件信息（含包号/评标方法）、评标信息/评标办法/评分细则/评分附表/技术评分总览与明细、暗标或分包说明，以及更正/补遗公告。优先依据表头 columns（如评审因素/评分准则/权重/分值）和 signals 线索，标题异常或跨页分块也要选齐。跳过用户需求书、合同条款、履约考核、投标格式。',
}
export const selectionPrompts = Object.fromEntries(
  Object.entries(selectionTasks).map(([role, task]) => [
    role,
    [
      roleNames[role] + ' · AI 多级目录选章',
      task,
      'catalog 是本次范围的完整多级目录分片清单，包含分片 id、完整多级标题路径 headings、字符数 chars、正文块数 bodyBlocks、检测到的表头 columns 与线索标签 signals。',
      '请根据多级标题路径、表头与线索综合判断，一次性选出本角色需要读取的全部相关分片 id（不设 25 块上限；同名章节按 id 和父级路径区分；相同 group 的跨页分块选任一块即会自动召回整组；宁可多选 1-2 个可能混合或含更正/合同细则的章节，也不可漏选核心需求或评分表）。',
      '只返回紧凑合法 JSON：{"selected":["目录中的实际ID"],"keywords":["命中的核心章节关键词"]}，无相关章节返回 {"selected":[],"keywords":[]}，不要提取正文，不要输出 Markdown 代码块。',
    ].join('\n'),
  ]),
)
export function roleConfig(role, configs, selecting = false) {
  const stage = role === 'plan' ? 'outline' : 'analyze'
  const { template, ...fallback } = configs[stage] || {}
  const c = configFor(stage, {
    ...fallback,
    ...configs[role],
    template: selecting ? selectionPrompts[role] : configs[role]?.template || rolePrompts[role],
  })
  return { ...c, role, engine: 4 }
}
const str = z.string().trim().min(1).max(5000),
  strings = z.array(str).default([])
const refs = z.array(str).min(1)
const num = z.number().finite().nullable().optional()
const record = z.object({
  kind: str,
  text: z.string().trim().max(160000),
  subitems: strings,
  refs,
  details: z
    .record(z.string().max(60), z.union([z.string().max(160000), z.number(), z.boolean(), z.null()]))
    .default({}),
  replaces: strings,
  doubts: strings,
  units: strings,
  points: num,
  weight: num,
  base: num,
  cap: num,
  ranges: z
    .array(z.object({ min: num, max: num, left: z.boolean(), right: z.boolean(), score: z.number() }))
    .default([]),
})
const groupedExclusions = z
  .array(z.union([z.object({ id: str, reason: str }), z.object({ refs, reason: str })]))
  .default([])
  .transform((groups) =>
    groups.flatMap((g) => ('id' in g ? [g] : g.refs.map((id) => ({ id, reason: g.reason })))),
  )
const rows = z.object({
  items: z.array(record),
  overview: z.array(z.record(z.string(), z.union([str, refs]))).optional(),
  excluded: groupedExclusions,
  excludedNotes: strings,
  moreSections: strings,
  gaps: strings,
  method: z.string().optional(),
  category: z.string().optional(),
  industry: z.string().optional(),
})
const schemas = {
  a2: rows,
  a3: rows,
}
const commercial =
  /报价|价格分|价格评审|价格评分|商务分|商务标|商务评|下浮率|折扣率|基准价|支付|付款|结算|保证金|违约金|发票/
const businessHeading = /商务(?:部分|标|评|分)|价格(?:部分|评|分)|报价评审/
const scoreOnly = /商务|报价|价格|信用评分|企业荣誉|企业业绩|类似业绩|体系认证/
const mixed = /技术.{0,4}商务|商务.{0,4}技术|商技|技商/
const businessPath = (path) => !mixed.test(path) && businessHeading.test(path)
const gateOnly = /资格|符合性|准入|投标无效|废标|否决投标/
const scored = /得\s*\d|满分|最高\s*\d|加分|扣分|不得分|分值|\d\s*分(?!钟)/
const profile =
  /预算|最高限价|项目名称|项目编号|项目类别|采购方式|采购人[：:]|采购清单|服务期|配送地点|就餐人数/
function requirementKind(text, path = '') {
  if (/实质性|不得负偏离|投标无效|无效投标|否决投标|废标/.test(text)) return modules[4]
  if (/符合性|暗标|签章|偏离|技术标格式|样品提交|提交样品/.test(text + path)) return modules[2]
  if (/资格|准入|营业执照|经营许可|生产许可|联合体/.test(text + path)) return modules[1]
  return profile.test(text) ? modules[0] : modules[3]
}
function offlineExtract(role, { blocks, correctionContext = [] }) {
  const items = [],
    excluded = []
  let method, category
  for (let i = 0; i < blocks.length; i++) {
    const r = blocks[i],
      score = r.tags.includes('评标办法'),
      gate = r.tags.includes('资格与符合性'),
      t = r.text
    const refs = [r.id]
    let raw = t
    while (blocks[i + 1]?.continues === r.id) {
      const next = blocks[++i]
      refs.push(next.id)
      raw += next.text
    }
    let clean = raw
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/\|+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    const skip = (reason) => excluded.push(...refs.map((id) => ({ id, reason })))
    if (role === 'a3') {
      const mode = t.match(/综合评分法?|最低评标价法?|合格制|两阶段|直接赋分|不设置评分|不设评分|价格排序/)
      if (mode) method = mode[0]
    }
    if (
      /^#/.test(t) ||
      r.format ||
      r.table?.isHeader ||
      /^(投标文件组成[：:]|提醒[：:]|注：请核验|包号[：:])/.test(t) ||
      /^[- ]*[一二三四五六七八九十]+、/.test(t)
    ) {
      skip('标题或表头，作为上下文')
      continue
    }
    if (role === 'a2') {
      const context = r.path || ''
      const rating = /评分|计分|评标办法/.test(context) || scored.test(clean) || businessHeading.test(clean)
      if (rating && !gate && !/投标无效|资格审查|不得负偏离/.test(clean)) {
        skip('评分条款')
        continue
      }
      clean = clean
        .split(/(?<=[；。]|，(?=报价|投标报价|付款|结算|支付))/)
        .filter((part) => !commercial.test(part) && !/商务条款|商务要求/.test(part))
        .join('')
        .trim()
      if (!clean || (/商务要求|商务条款|付款方式/.test(context) && !/配送|验收|交付|技术|资格/.test(clean))) {
        skip('商务或价格')
        continue
      }
      if (/项目名称|项目类别/.test(t)) category = t.match(/货物|服务|工程/)?.[0]
      if (
        /资格审查|符合性审查|资格性要求|符合性要求/.test(context) ||
        /^(?:项目)?(?:最高限价|预算)/.test(clean)
      ) {
        skip('非服务需求')
        continue
      }
      const kind = requirementKind(clean, context)
      const target = t.match(/(交付期|服务期|交货期|最高限价|预算).{0,24}?(?:改为|调整为|变更为|更正为)/)?.[1]
      const prior = target
        ? [...correctionContext, ...blocks.slice(0, i)].filter(
            (x) => !x.tags.includes('评标办法') && x.text.includes(target) && /\d/.test(x.text),
          )
        : []
      items.push({
        replaces: prior.length === 1 ? [prior[0].id] : [],
        doubts: target && prior.length !== 1 ? ['修改目标不明确'] : [],
        kind,
        text: clean.replace(/([\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])/g, '$1'),
        refs,
        details: {},
      })
    } else {
      if (/明确不设|不设置评分|不设评分/.test(t)) {
        skip('明确未设置评审分数')
        continue
      }
      if (!score && !scored.test(clean)) {
        skip('无评审信号')
        continue
      }
      const cells = t
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((x) => x.trim())
      const header = r.table?.header || []
      const cellAt = (re) => cells[header.findIndex((k) => re.test(k))]
      const factorColumn = /评审要素|评审因素|评分因素|评分项|评审项目|评分项目/
      const ruleColumn = /评分标准|评分细则|评分规则|评审标准/
      const factor = cellAt(factorColumn)
      const description = cellAt(ruleColumn)
      const group = cellAt(/^(?:分组|组别|评审类别|评分类别|评分类型|类别)$/) || ''
      const context = [r.path, group, factor, clean].filter(Boolean).join(' ')
      const ambiguous =
        mixed.test(group || factor || clean) ||
        (mixed.test(r.path || '') && !/技术|商务|价格/.test(group + clean))
      if (
        !ambiguous &&
        (scoreOnly.test(group) ||
          businessPath(r.path || '') ||
          businessHeading.test(clean) ||
          (/^(?:总计|合计)/.test(clean) && !/技术/.test(context)) ||
          (scoreOnly.test(clean) && !/技术/.test(group + (r.path || ''))))
      ) {
        skip('商务或价格')
        continue
      }
      if (
        /履约考核|月度考核/.test(context) ||
        ((gate || gateOnly.test(clean)) && !scored.test(clean) && !/技术评分/.test(context))
      ) {
        skip('非技术评审')
        continue
      }
      if (ambiguous) {
        items.push({
          kind: '技术',
          text: '技术与商务评分无法拆分',
          refs,
          points: null,
          weight: null,
          doubts: ['技术分值待核'],
        })
        continue
      }
      const rawWeight = cellAt(/权重/)
      const asNumber = (v, unit) => {
        const match = v?.match(unit)
        return match ? Number(match[1]) : null
      }
      const pointCell = asNumber(cellAt(/分值|满分|得分/), /^(\d+(?:\.\d+)?)\s*分?$/)
      const weight = asNumber(
        rawWeight,
        header.some((k) => /权重.*[%％]/.test(k))
          ? /^(\d+(?:\.\d+)?)\s*[%％]?$/
          : /^(\d+(?:\.\d+)?)\s*[%％]$/,
      )
      const details = {}
      if (factor) {
        details.评审因素 = factor
        for (const [i, k] of header.entries()) {
          if (!k || !cells[i] || factorColumn.test(k) || ruleColumn.test(k)) continue
          if (/分值|满分|得分/.test(k) && pointCell != null) continue
          if (/权重/.test(k) && weight != null) continue
          details[k] = cells[i]
        }
      }
      const points = clean.match(/(?:最高|满分|分值为?|得)\s*(\d+(?:\.\d+)?)\s*分/)
      const cap = clean.match(/(?:封顶|累计最高得?|上限)\s*(\d+(?:\.\d+)?)\s*分/)
      const units = [...clean.split('评分依据')[0].matchAll(/(?:^|[^\d])\d+[.、](?!\d)(.*?)(?=[；。]|$)/g)]
        .map((m) => m[1].trim())
        .filter(Boolean)
      const kind = group || (/技术/.test(context) ? '技术' : '评审因素')
      const doubts =
        r.table && !r.table.header.length && /\|\s*\d+(\.\d+)?\s*\|/.test(t)
          ? ['表格数字缺少表头，未推断计分口径']
          : []
      items.push({
        kind,
        text: factor && description && refs.length === 1 ? description : clean,
        refs,
        ...(weight != null ? { weight } : {}),
        points: pointCell ?? (points ? Number(points[1]) : null),
        cap: cap ? Number(cap[1]) : null,
        units,
        doubts,
        details,
      })
    }
  }
  return { items, excluded, ...(method ? { method } : {}), ...(category ? { category } : {}) }
}

const overlap = (a, b) => {
  let n = 0
  for (let i = 0; i < a.length - 1; i++) if (b.includes(a.slice(i, i + 2))) n++
  return n
}
const topic = [
  /应急|故障|补送|紧急/,
  /资格|业绩|许可|证明|联合体/,
  /价格|报价|限价|预算|项目名称|项目编号|基准价/,
  /商务|支付|合同|付款/,
  /技术|服务|配送|运维|到场|巡检|机房|验收|支付|送达|交付|温控/,
  /实质性|★|交接/,
  /质量|质检|检测|合格|检疫/,
  /冷链|冷藏|温度/,
  /售后|投诉|回访/,
]
function best(title, nodes) {
  const ranked = nodes
    .map((n) => [
      n,
      overlap(n.title, title) + topic.filter((re) => re.test(n.title) && re.test(title)).length * 3,
    ])
    .sort((a, b) => b[1] - a[1])
  return ranked[0]?.[1] ? ranked[0][0] : null
}
const nonTechnical = (title) =>
  /报价|价格表|投标函|资格|商务|授权委托|保证金|项目及范围|许可证明/.test(title) &&
  !/技术|实施|应急|服务方案/.test(title)
function offlinePlan({ required, requirements, factors, locked }) {
  const roots = required.map((r, i) => ({
    id: 'N' + (i + 1),
    title: r.title,
    refs: [r.ref],
    requirements: [],
    factors: [],
  }))
  for (const [i, r] of required.entries())
    if (r.parent) roots[i].parent = roots[required.findIndex((x) => x.ref === r.parent)]?.id
  const add = (parent, title) => ({
    id: parent.id + '.' + (parent.children.length + 1),
    parent: parent.id,
    title,
    refs: [],
    requirements: [],
    factors: [],
  })
  for (const entry of [...requirements, ...factors]) {
    const factor = entry.details?.评审因素 || entry.details?.因素名称
    let n = required.length ? best([factor, entry.text].filter(Boolean).join(' '), roots) : null
    if (!n && !required.length) {
      n = roots.find((x) => x.title === (factor || entry.kind))
      if (!n) {
        n = {
          id: 'N' + (roots.length + 1),
          title: factor || entry.kind,
          requirements: [],
          factors: [],
          refs: [],
        }
        roots.push(n)
      }
    }
    if (!n && /配送|送达|补送/.test(entry.text)) n = roots.find((x) => /应急|配送/.test(x.title))
    if (!n) continue
    const field = entry.id.startsWith('F') ? 'factors' : 'requirements'
    n[field].push(entry.id)
    if (
      !nonTechnical(n.title) &&
      !locked &&
      !required.some((r) => r.title === n.title && r.locked) &&
      !/不得增|固定格式|不得改/.test(n.title)
    ) {
      n.children ??= []
      const titles = entry.units.length
        ? entry.units
        : factor && normalize(factor) !== normalize(n.title) && !nonTechnical(factor)
          ? [factor]
          : []
      for (const title of titles) {
        let sub = n.children.find((x) => normalize(x.title) === normalize(title))
        if (!sub) {
          sub = add(n, title)
          n.children.push(sub)
        }
        sub[field].push(entry.id)
      }
    }
  }
  return { nodes: roots.flatMap(({ children, ...n }) => [n, ...(children || [])]) }
}
function local(role, data) {
  if (role === 'a2' || role === 'a3') return offlineExtract(role, data)
  if (role === 'plan') return offlinePlan(data)
}
function filterReport(role, data, value) {
  const blocks = new Map(data.blocks.map((b) => [b.id, b]))
  const paths = new Map(data.sections?.map((s) => [s.id, s.headings.join(' / ')]))
  const pathOf = (id) => blocks.get(id)?.path || paths.get(blocks.get(id)?.section) || ''
  value.items = value.items.filter((item) => {
    const outside =
      role === 'a3'
        ? !mixed.test(item.kind) &&
          (scoreOnly.test(item.kind) ||
            gateOnly.test(item.kind) ||
            (item.refs.length && item.refs.every((id) => businessPath(pathOf(id)))) ||
            businessHeading.test(item.details.评审因素 || '') ||
            /^(?:投标报价|价格分|商务分|报价得分)/.test(item.text))
        : (commercial.test(item.text) && !/配送|技术|检疫|验收|交付|资格|溯源|随货|验货/.test(item.text)) ||
          (data.reportSchema &&
            item.refs.length &&
            item.refs.every((id) =>
              /资格性?审查表|符合性审查表|资格性要求|符合性要求|商务评分/.test(pathOf(id)),
            ))
    if (outside)
      for (const id of item.refs)
        value.excluded.push({ id, reason: gateOnly.test(item.kind) ? '非技术评审' : '商务或价格' })
    if (role === 'a3' && mixed.test(item.kind)) {
      item.kind = '技术'
      item.points = item.weight = item.cap = item.base = null
      item.ranges = []
      item.doubts.push('混合评分未单列技术分值，需核对')
    }
    return !outside
  })
}

// Keep display fields usable without rejecting an outline or requesting a rewrite.
function formatOutline(raw) {
  const entries = Array.isArray(raw) ? raw : (raw?.nodes ?? raw?.outline)
  const text = (v) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '')
  const ids = (v) =>
    uniq(
      []
        .concat(v ?? [])
        .map(text)
        .filter(Boolean),
    )
  const nodes = []
  const seen = new Set()
  for (const entry of Array.isArray(entries) ? entries : [entries ?? raw]) {
    const title = text(entry?.title ?? entry?.name ?? entry)
    if (!title) continue
    const parent = text(entry?.parent)
    let id = text(entry?.id) || 'N' + (nodes.length + 1)
    while (seen.has(id)) id += '_'
    nodes.push({
      id,
      title,
      number: text(entry?.number) || undefined,
      parent: seen.has(parent) ? parent : null,
      scope: ['技术', '其他'].includes(entry?.scope) ? entry.scope : undefined,
      requirements: ids(entry?.requirements),
      factors: ids(entry?.factors),
      refs: ids(entry?.refs),
      ...(entry?.guidance && typeof entry.guidance === 'object' ? { guidance: entry.guidance } : {}),
    })
    seen.add(id)
  }
  return { nodes }
}

// Number after merging batches, so numbering and source links are consistent across the whole tree.
export function presentOutline(data, nodes) {
  const records = new Map([...data.requirements, ...data.factors].map((r) => [r.id, r]))
  const byId = new Map()
  const counters = new Map()
  for (const n of nodes) {
    const parent = byId.get(n.parent)
    const position = (counters.get(n.parent) || 0) + 1
    counters.set(n.parent, position)
    const prefix = parent?.number?.replace(/[^0-9.]/g, '').replace(/\.$/, '')
    const source = data.required.find(
      (r) => normalize(r.title) === normalize(n.title) && (r.parent || null) === (parent?.source || null),
    )
    n.number = source?.number || n.number || (prefix ? prefix + '.' : '') + position
    n.scope ||= nonTechnical(n.title) || parent?.scope === '其他' ? '其他' : '技术'
    const refs = [...n.requirements, ...n.factors].flatMap((id) => records.get(id)?.refs || [])
    n.refs = uniq([...n.refs, ...refs, ...(source ? [source.ref] : [])])
    byId.set(n.id, { number: n.number, scope: n.scope, source: source?.ref })
  }
}

// Live extraction and saved-response recovery share the same non-blocking formatter.
// Keep the strict validator available for diagnostics and non-report roles.
export function readRoleOutput(role, data, raw, changes = new Set()) {
  if (role === 'plan') return formatOutline(raw)
  if (!data.reportSchema || data.task === 'selectSections' || !['a2', 'a3'].includes(role))
    return validateRole(role, data, raw, changes)
  const value = formatReport(role, data, raw, changes)
  if (data.round === 1) {
    const available = new Set(data.available?.map((c) => c.id || c[0]))
    value.moreSections = value.moreSections.filter((id) => available.has(id))
  }
  filterReport(role, data, value)
  return value
}

export function validateRole(role, data, raw, changes = new Set()) {
  if (role === 'plan') return formatOutline(raw)
  if (['a2', 'a3'].includes(role) && (data.reportSchema || data.task === 'selectSections'))
    raw = repairReport(role, data, raw, changes)
  if (data.task === 'selectSections') {
    const parsed = z
      .object({ selected: z.array(str), keywords: z.array(str).optional() })
      .parse(raw)
    const ids = new Set(data.catalog.map((s) => s.id))
    for (const id of parsed.selected) check(ids.has(id), '目录编号不存在或超出当前范围 ' + id)
    return {
      selected: uniq(parsed.selected),
      ...(parsed.keywords?.length ? { keywords: uniq(parsed.keywords) } : {}),
    }
  }
  if (data.reportSchema && (role === 'a2' || role === 'a3')) validateReport(role, data, raw, changes)
  if (role === 'a2' && raw?.direct) {
    const direct = z.partialRecord(z.enum(modules), strings).parse(raw.direct)
    const byId = new Map(data.blocks.map((b) => [b.id, b]))
    const items = [...(raw.items || [])]
    for (const [kind, ids] of Object.entries(direct)) {
      for (const id of uniq(ids)) {
        const row = byId.get(id)
        check(row, '证据不存在或不属于当前包 ' + id)
        items.push({ kind, text: row.text, refs: [id] })
      }
    }
    raw = { ...raw, items }
  }
  const value = schemas[role].parse(raw)
  if (data.reportSchema && value.items) value.reportSchema = 1
  const ids = new Set(data.blocks?.map((r) => r.id) || data.evidence?.map((r) => r.id))
  const valid = (id) => check(ids.has(id), '证据不存在或不属于当前包 ' + id)
  if (value.items) {
    if (data.round === 1 && value.moreSections.length) {
      const allowed = new Set(data.available?.map((c) => c.id || c[0]))
      const invalid = value.moreSections.filter(
        (id) => !allowed.has(id) && !data.sections.some((s) => s.id === id),
      )
      if (invalid.length) value.gaps.push('未匹配到补充索引 ' + invalid.join('、'))
      value.moreSections = value.moreSections.filter((id) => allowed.has(id))
    }
    for (const item of value.items) {
      if (role === 'a2') {
        // Older templates used the previous five module labels.
        if (['项目及范围', '总体目标与边界', '分项要求', '专业及商务补充', '交付与验收'].includes(item.kind))
          item.kind = requirementKind(item.text)
        check(chapters.includes(item.kind) || modules.includes(item.kind), '无效的采购要求模块')
      }
      item.refs.forEach(valid)
    }
    for (const e of value.excluded) valid(e.id)
    if (data.reportSchema) reconcileExclusions(value, changes)
    filterReport(role, data, value)
  }
  return value
}
export async function roleCall(role, data, configs, label = '') {
  check(roleIds.includes(role), '该步骤由程序执行，不支持模型调用')
  const selecting = data.task === 'selectSections'
  const c = roleConfig(role, configs, selecting)
  const stage = role === 'plan' ? 'outline' : 'analyze'
  const input = { ...data, role }
  const maxOutputTokens = selecting ? 4000 : ['a2', 'a3'].includes(role) ? 18000 : 12000
  if (!selecting && ['a2', 'a3'].includes(role) && c.provider !== 'offline') input.reportSchema = 1
  if (!selecting && role === 'a3')
    input.outputRules =
      'points、weight 只能为数字或 null。原始分和权重不得混淆。refs 只能使用当前 blocks 的编号。'
  if (input.reportSchema && (role === 'a2' || role === 'a3')) {
    input.outputRules = [
      input.outputRules,
      role === 'a2'
        ? '没有证据的基本信息字段直接省略该条，系统会显示未明确。不得输出空 refs。多子项条目用 subitems 逐条列出，text 留空 "" 或仅写导语，禁止复读。'
        : '仅评分表规则行可用 @原文，refs 不含表头、组别和总分行。普通段落必须写规则原文。仅写“详见招标文件”的汇总表不能覆盖已有细则，禁止将未区分技术和商务的总分填入技术总览。',
      '只处理本批 blocks。未引用行由程序自动统计，excluded 返回 [] 或仅填整章排除 {"sections":["章节ID"],"reason":"原因"}。',
      input.batchContext &&
        'batchContext 仅提示其他批次已安排的标题和已提取的名称，不能用作证据。沿用相同主题名称，保留新增细节和差异。',
      input.singlePass &&
        '程序已完成目录选章与取片，本次一次提取，不再检索。moreSections 返回 []，疑问或冲突写入 gaps。禁止添加顶层 doubts、units。HTML 表格标签行无需逐个列出。',
      '只返回紧凑 JSON，不缩进，不输出空的可选字段。',
    ]
      .filter(Boolean)
      .join('')
  }
  const invoke = async (observe) => {
    const result =
      c.provider === 'offline'
        ? { output: local(role, input) }
        : await generate(c, input, maxOutputTokens, observe, current().signal)
    const changes = new Set()
    let parsed
    let strictError = ''
    let rowRetried = false
    if (role === 'plan') {
      parsed = readRoleOutput(role, input, result.output, changes)
    } else if (selecting && c.provider !== 'offline') {
      const cleaned = repairReport(role, input, result.output, changes)
      const validIds = new Set(input.catalog.map((s) => s.id))
      const rawSelected = Array.isArray(cleaned?.selected) ? cleaned.selected : []
      const kept = uniq(rawSelected.filter((id) => typeof id === 'string' && validIds.has(id)))
      const dropped = rawSelected.filter((id) => !validIds.has(id))
      if (dropped.length) changes.add('忽略范围外目录编号 ' + dropped.slice(0, 5).join('、'))
      const keywords = Array.isArray(cleaned?.keywords)
        ? uniq(cleaned.keywords.filter((s) => typeof s === 'string' && s.trim()).map((s) => s.trim()))
        : []
      parsed = { selected: kept, ...(keywords.length ? { keywords } : {}) }
    } else if (input.reportSchema && !selecting && ['a2', 'a3'].includes(role)) {
      let candidate = result.output
      let repairedProbe = null
      try {
        const probeChanges = new Set()
        repairedProbe = repairReport(role, input, candidate, probeChanges)
        validateReport(role, input, repairedProbe, probeChanges)
      } catch (err) {
        strictError = err.message || String(err)
        if (c.provider !== 'offline' && repairedProbe) {
          try {
            const patchJob = rowRetry(input, repairedProbe, err, strictError)
            if (patchJob) {
              const patchRes = await generate(c, patchJob.request, 8000, () => {}, current().signal)
              candidate = patchJob.merge(patchRes.output)
              rowRetried = true
              changes.add('局部行级自愈 ' + patchJob.positions.length + ' 条')
              strictError = ''
            }
          } catch {
            // Keep graceful non-blocking formatting below if local repair fails.
          }
        }
      }
      parsed = readRoleOutput(role, input, candidate, changes)
    } else {
      try {
        parsed = validateRole(role, input, result.output, changes)
      } catch (e) {
        throw Error('角色输出校验失败 ' + e.message.slice(0, 1800))
      }
    }
    const structureReport =
      c.provider !== 'offline' && ['a2', 'a3'].includes(role)
        ? diagnoseReport(role, input, parsed, {
            parseRepaired: !!result.repaired,
            changes,
            strictError,
            rowRetried,
          })
        : null
    if (structureReport) observe({ structureReport })
    if (changes.size) {
      observe({ reportRepairs: [...changes] })
      result.repaired = true
    }
    return { ...result, output: parsed }
  }
  const response = await recordCall(
    stage,
    [roleNames[role], label].filter(Boolean).join(' · '),
    c,
    input,
    invoke,
  )
  return {
    output: response.output,
    call: { id: response.callId, label: roleNames[role] },
    config: c,
    stage,
    input,
  }
}
export function checkOutline(data, nodes) {
  const issues = [],
    seen = new Set(),
    names = new Set()
  const fail = (message, refs = [], node) =>
    issues.push({
      level: '阻断',
      target: 'outline',
      message,
      refs,
      node,
      suggestion: '对照指定目录及条款重新生成',
    })
  const roots = nodes.filter((n) => !n.parent)
  if (data.required.length) {
    const mapped = new Map()
    const requiredAt = (parent) => data.required.filter((r) => (r.parent || null) === parent)
    for (const parent of new Set([null, ...data.required.map((x) => x.parent).filter(Boolean)])) {
      const required = requiredAt(parent)
      const siblings = parent ? nodes.filter((n) => n.parent && n.parent === mapped.get(parent)) : roots
      if ((!parent || data.locked) && siblings.length !== required.length) fail('指定目录数量不符')
      let pos = 0
      for (const r of required) {
        const index = siblings.findIndex((n, i) => i >= pos && normalize(n.title) === normalize(r.title))
        if (index < 0) {
          fail('指定目录缺项或错序：' + r.title, [r.ref])
          continue
        }
        const n = siblings[index]
        mapped.set(r.ref, n.id)
        pos = index + 1
        n.title = r.title
        n.number = r.number
        n.refs = uniq([...n.refs, r.ref])
      }
    }
  }
  const records = new Map([...data.requirements, ...data.factors].map((x) => [x.id, x]))
  const depths = new Map()
  for (const n of nodes) {
    if (!n.scope)
      n.scope =
        nonTechnical(n.title) || nodes.find((p) => p.id === n.parent)?.scope === '其他' ? '其他' : '技术'
    const key = [n.parent || '', normalize(n.title)].join('/')
    const depth = n.parent ? (depths.get(n.parent) || 0) + 1 : 1
    if (
      n.parent &&
      (!seen.has(n.parent) ||
        depth > 3 ||
        (data.locked && !data.required.some((r) => r.parent && n.refs.includes(r.ref))))
    )
      fail('目录层级或父节点无效：' + n.title, n.refs, n.id)
    if (names.has(key) || seen.has(n.id)) fail('重复章节或编号：' + n.title, n.refs, n.id)
    if (!n.number) {
      const siblings = nodes.filter((x) => (x.parent || null) === (n.parent || null))
      const prefix = n.parent
        ? nodes
            .find((x) => x.id === n.parent)
            ?.number?.replace(/[^0-9.]/g, '')
            .replace(/\.$/, '')
        : ''
      n.number = (prefix ? prefix + '.' : '') + (siblings.indexOf(n) + 1)
    }
    depths.set(n.id, depth)
    seen.add(n.id)
    names.add(key)
    const refs = [...n.requirements, ...n.factors]
    if (!refs.length && !data.required.some((r) => normalize(n.title) === normalize(r.title)))
      fail('仅指定格式项可单独引用原文', n.refs, n.id)
    if (
      n.requirements.some((x) => !x.startsWith('R')) ||
      n.factors.some((x) => !x.startsWith('F')) ||
      refs.some((x) => !records.has(x))
    )
      fail('条款或评分编号无效', [], n.id)
    n.refs = uniq([...n.refs, ...refs.flatMap((id) => records.get(id)?.refs || [])])
    if (!n.refs.length || n.refs.some((id) => !data.evidence.some((r) => r.id === id)))
      fail('目录依据缺失或跨包', [], n.id)
    if (n.parent) {
      const parent = nodes.find((x) => x.id === n.parent)

      if (
        parent &&
        data.required.some(
          (r) =>
            r.title === parent.title &&
            r.locked &&
            !data.required.some((c) => c.parent === r.ref && n.refs.includes(c.ref)),
        )
      )
        fail('该章节禁止新增标题', n.refs, n.id)
      if (parent && /报价表|项目详细报价/.test(parent.title) && /预案|方案/.test(n.title))
        fail('方案误挂到报价表', n.refs, n.id)
    }
  }
  for (const r of records.values()) {
    if (!nodes.some((n) => n.requirements.includes(r.id) || n.factors.includes(r.id)))
      fail('缺少响应位置：' + r.id + ' ' + r.text.slice(0, 50), r.refs)
  }
  return issues
}
