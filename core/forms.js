import { hash, check } from './source.js'

function table(headers, rows) {
  return [headers, headers.map(() => '---'), ...rows]
    .map((row) => '|' + row.map((s) => String(s ?? '').replaceAll('|', '、')).join('|') + '|')
    .join('\n')
}
const responses = [
  [
    /带“★”|标★/,
    '按需求书逐项建档，对照下列明细及补充星号项核验，任何一项不满足均提请负责人处理。',
    '逐条核验表',
  ],
  [/食材原料/, '拟由验收岗核验执行标准、进货凭证和批次检验结果，不合格品隔离退回。', '进货验收与检验记录'],
  [
    /车辆要求/,
    '拟核查专用封闭冷藏车、温控及卫生状况，备案后凭证入校。鲜肉与鸡蛋分车，随车提交温度记录及登记台账，留存签认和轨迹，不委托第三方配送。',
    '车辆清册、备案与轨迹',
  ],
  [
    /人员要求/,
    '拟按岗位核对在职关系和证书，单列订单对接人。调整前报学校审批，交接订单和异常清单。',
    '岗位表、社保与证书',
  ],
  [
    /食品安全保障/,
    '按批核对合格证明和快检报告，安排周期送检，异常批次停发并追查流向。',
    '随货报告与送检台账',
  ],
  [
    /信息化管理/,
    '拟为采购人开通查验权限，按批次关联订单、车次和交接信息，上线前复核软件授权。',
    '系统权属及操作记录',
  ],
  [/人身安全/, '拟开展行前安全检查和事故报告演练，相关责任条款提交授权人专项核签。', '责任确认及事故预案'],
  [
    /供应商承诺/,
    '建立原件清单，逐证核对有效期、保管人和调阅安排，在规定时限内配合查验。承诺内容须另行核签。',
    '原件目录与授权确认',
  ],
  [
    /质量安全承诺书/,
    '拟在签约前按指定附件核对内容、履行内部审批并向学校交付签章件，保存回执。',
    '承诺书与签收回执',
  ],
  [/服务期/, '拟核定起止日并排定年度交接计划，续签前单独审查考核结果与累计期限。', '服务排期及续签审批'],
  [/服务地点/, '按校方指定地点勘查路线、入校条件及交接点，变更后同步更新派车单。', '路线及收货点确认'],
  [/填写要求/, '拟由报价岗与复核岗比对分项表和开标一览表，核对百分数格式、有效区间与唯一性。', '报价复核单'],
  [/报价要求/, '拟按全费用口径核算并提交唯一折扣率，获授权后填报。基准价取值待核实。', '报价审批单'],
  [/付款方式/, '按月核对签收数量、单价和分类明细，核验合同、收款与开票主体后办理请款。', '对账单与票据'],
  [/验收/, '拟与接收人逐批核验数量、质量及随货凭证，差异登记后补换并复验签认。', '签收与复验记录'],
  [/合同签订/, '签约前拟逐项校验折扣率、期限、支付上限、结算与争议处理，备齐签约附件。', '合同会签单'],
]
function matrix(reqs, index) {
  const details = reqs.filter((r) => r.kind === '实质性条款')
  const header = ['序号', '实质性条款具体内容', '投标响应', '偏离情况', '说明']
  const rows = details.map((r) => {
    const [, action, proof] = responses.find(([re]) => re.test(r.text.slice(0, 35))) || [
      null,
      '按原文逐项核对，提交负责人审核。',
      '相关证明',
    ]
    const title = r.text
      .replace(/^★/, '')
      .split(/[：①（]/)[0]
      .slice(0, 42)
    return [
      r.number,
      title + '（原文第' + r.lines.join('、') + '行）',
      action,
      '待核实',
      proof + '，页码待补充',
    ]
  })
  const stars = reqs.filter((r) => r.kind === '星号关联')
  return [
    table(header, [
      [1, '满足本项目标★的条款要求。', '分项拟响应见下表，待逐项核签。', '待核实', '证明位置见明细'],
    ]),
    '【待核实：逐项填写实际响应及偏离结论，补齐证明页码。不得负偏离】',
    '### 实质性条款逐项核验',
    table(header, rows),
    '### 需求书星号条款对照',
    table(
      ['原文页次', '核查项目', '补充核验'],
      stars.map((r) => {
        const row = index.rows.find((a) => a.line === r.lines[0])
        const text = r.text.split('★')[1] || r.text
        return [row.page + '页', text.split(/[|：]/)[0].slice(0, 34), '第' + row.line + '行，待核实']
      }),
    ),
  ].join('\n')
}
const proofForms = [
  [
    /技术人员/,
    ['食品检验岗位', '食品安全管理岗位'],
    '姓名、分工、在职关系',
    '检验员、食品安全管理员证书或合格证明，核对社保及公开查询记录。负责人另列。',
  ],
  [
    /项目负责人/,
    ['自有员工及社保', '学历及专业', '食品检验员资格', '高级食品安全管理资格'],
    '姓名、证号、有效期',
    '仅列一名负责人。核对学历、任职及证书查询凭证，姓名须与人员情况表一致。',
  ],
  [
    /配送场所/,
    ['自有场所', '租赁场所', '实际可用总面积'],
    '地址、面积（㎡）',
    '核对产权、租约有效期、面积及测绘依据，同一场所不得重复汇总。',
  ],
  [
    /冷库/,
    ['冷藏库', '冷冻库', '可核验总容积'],
    '地址、容积（m³）',
    '分库核对产权或租赁证明、安装发票、测绘资料及容积计算依据。',
  ],
  [
    /车辆/,
    ['冷藏车', '冷冻车'],
    '车牌、用途、权属',
    '逐车核对行驶证、车辆类型、租期及相关承诺函。逐列说明备案和分车安排。',
  ],
  [
    /信息化/,
    ['管理', '溯源', '供应链', '配送'],
    '系统名称、权属',
    '按功能归类，关联软件著作权或租赁凭据、系统截图和使用权限。',
  ],
  [
    /认证/,
    ['质量管理体系', '职业健康安全管理体系', '环境管理体系'],
    '编号、发证及到期日',
    '核对证书主体、认证范围、有效期及公开查询截图。',
  ],
  [
    /业绩/,
    ['采购单位及性质', '项目及服务范围', '合同签订日期', '履约评价及等级'],
    '实际项目资料',
    '按项目逐一复制此表，核对合同关键页、签章、服务对象、评价原件与时间范围。',
  ],
]
function formText(rows, index) {
  const parts = []
  for (const { raw } of rows) {
    let line = raw
      .trim()
      .replace(/^(?:#+\s*|-\s*)/, '')
      .replace(/<[^>]+>|\*\*|_/g, '')
      .trim()
    line = line
      .replace(
        /项目编号为\s*的\s*（项目名称）\s*项目/,
        () => '项目编号为' + (index.project || '____') + '的' + (index.name || '____'),
      )
      .replace(/：\s*([；，。])/g, '：________$1')
    if (line.startsWith('|') && !parts.at(-1)?.startsWith('|')) {
      parts.push(line, '|' + '---|'.repeat(line.split('|').length - 2))
    } else if (
      parts.length &&
      !/[。；：？！、|）]$/.test(parts.at(-1)) &&
      !/^(?:\d+[.、]|[一二三四五六七八九十]+、|（|附|投标人|日期|单位|注|证件)/.test(line)
    )
      parts[parts.length - 1] += line
    else parts.push(line)
  }
  return parts.join('\n')
}
function form(n, reqs, index) {
  const r = reqs[0],
    title = n.title
  const start = index.rows.find((a) => a.source === r.form)?.line
  const end =
    index.rows.find((b) => b.line > start && b.source !== r.form && index.formIDs.has(b.source))?.line ||
    Infinity
  const rows = index.rows.filter((a) => a.line > start && a.role === '投标格式' && a.line < end)
  if (reqs.some((q) => q.kind === '实质性条款')) return matrix(reqs, index)
  if (/报价/.test(title) && rows.some((a) => a.text.includes('投标折扣率')))
    return [
      '### （一）分项报价表',
      table(['项目名称', '投标折扣率', '备注'], [[index.name, '____ %', '【待补充：经授权的唯一折扣率】']]),
      '开标一览表与本表须一致，按原文规定的区间复核。折扣率未核准前不得递交。',
      '### （二）投标人认为需要涉及的其他内容报价清单',
      '【待补充：经审批的费用构成与其他报价明细】',
      ...reqs
        .filter((a) => a.kind === '条款冲突')
        .map((a) => '基准价取值规则　________　【待核实：' + a.text + '】'),
    ].join('\n')
  if (/基本情况表/.test(title) && rows.some((a) => a.text.includes('关联关系类型')))
    return [
      '【待核实：原表存在跨列错位，须对照原件复核并加盖投标单位公章】',
      '填表单位　________　　　　　　填表日期　____年__月__日',
      '采购人　________　　　　　　项目名称　' + index.name,
      '供应商　________　　　　　　统一社会信用代码　________',
      '### 投标（响应）供应商相关人员情况',
      table(
        ['序号', '职务', '姓名', '身份证号码', '劳动合同关系单位', '缴纳社会保险单位'],
        rows
          .filter((a) => /^\|\d+\|/.test(a.text) && !/(控股股东|管理关系)/.test(a.text))
          .map((a) => a.text.split('|').slice(1, 7)),
      ),
      '### 投标（响应）供应商关联关系情况',
      table(
        ['序号', '关联关系类型', '关联主体名称', '备注'],
        [
          [1, '控股股东', '', ''],
          [2, '管理关系', '', ''],
        ],
      ),
      '同一职务或关系类型有多人或多个主体的，分行填写。',
    ].join('\n')
  const proof = proofForms.find(([re]) => re.test(title))
  if (proof && reqs.some((r) => r.kind === '评分办法')) {
    const [, labels, name, notes] = proof
    const score = reqs.find((r) => r.kind === '评分办法')
    return [
      '【待补充：' + name + '及对应证明材料】',
      table(
        ['核验项', name, '附件编号及页码', '核验结果'],
        labels.map((l) => [l, '', '', '待核实']),
      ),
      notes,
      '核验依据见招标原文第' + score.lines.join('、') + '行。',
    ].join('\n')
  }
  if (/资格证明文件/.test(title) && rows.some((a) => a.text.includes('中小企业声明函'))) {
    const pos = rows.findIndex((a) => /^1、.*中小企业声明函/.test(a.text))
    return [
      '### （一）投标人资格证明文件',
      '【待补充：主体资格、经营许可及公告要求的有效证明】',
      table(
        ['材料名称', '证号及有效期', '附件位置'],
        [
          ['主体登记文件', '', ''],
          ['经营许可或备案材料', '', ''],
          ['公告要求的其他材料', '', ''],
        ],
      ),
      ...index.rows
        .filter((row) => row.role === '公告' && /许可证/.test(row.text))
        .map((row) => '资格路径（原文第' + row.line + '行）　' + row.text),
      ...(index.rows.some((row) => row.role === '公告' && /其中之一/.test(row.text))
        ? ['【待核实：按实际适用的资格路径择一提供有效材料，核对附加承诺要求】']
        : []),
      '### （二）声明函备选原表',
      '【待核实：仅保留符合企业实际情况的声明函，其余删除，未经确认不得签署】',
      formText(rows.slice(Math.max(0, pos)), index),
    ].join('\n')
  }
  return [
    '【待核实：以下为招标原表草稿，须核对事实、填写空栏并经授权确认】',
    formText(rows, index) || '【待补充：' + title + '原表及证明】',
    ...(/证明书|授权委托书/.test(title) ? ['【待补充：身份信息与证件正反面扫描件】'] : []),
    ...(rows.some((a) => a.text.includes('知悉确认书'))
      ? ['【待补充：风险知悉确认书按原文抄写，负责人签字盖章后扫描上传】']
      : []),
  ].join('\n')
}
const assumption = '演练假设，待企业核实'
function drill(unit, index) {
  if (!/物流配送应急/.test(unit.title)) return ''
  const source = index.rows.find(
    (r) => unit.lines.includes(r.line) && /临时增加.*?(\d+)小时内.*?送达/.test(r.text),
  )
  if (!source) return ''
  const limit = Number(source.text.match(/临时增加.*?(\d+)小时内.*?送达/)[1]) * 60
  const steps = ['接单确认', '备货复核', '运输', '入校签收'].map((name, j) => [
    name,
    Math.floor(limit * [0.08, 0.32, 0.38, 0.12][j]),
  ])
  const sum = steps.reduce((n, row) => n + row[1], 0)
  return (
    '\n参考合同第' +
    source.line +
    '行规定，临时增加送货自接到通知至指定地点送达不超过' +
    limit +
    '分钟。\n' +
    assumption +
    '。拟按下表倒排，超出任一节点即由调度岗预警并重新核算到校时间。\n' +
    table(['演练环节', '耗时（分钟）'], [...steps, ['合计', sum], ['剩余机动', limit - sum]])
  )
}
export function assembleChapters(x, analysis, units) {
  const index = { ...analysis.index, formIDs: new Set(x.requirements.map((r) => r.form).filter(Boolean)) }
  return x.nodes.map((n) => {
    const reqs = x.requirements.filter((r) => n.requirements.includes(r.id))
    const parts = n.units.map((id) => units.get(id))
    const paragraphs = []
    function add(text, requirements) {
      paragraphs.push({ id: n.id + '.P' + (paragraphs.length + 1), text, requirements, link: '原文关联' })
    }
    if (parts.length) {
      const seen = new Set()
      for (const [i, u] of parts.entries()) {
        check(u, '缺少评分子项')
        const content = u.body
          .split('\n')
          .filter((line) => {
            if (line.includes('对应评分内容') && line.length < 60) return false
            if (line.trim().length < 40 || line.startsWith('|')) return true
            if (seen.has(line)) return false
            seen.add(line)
            return true
          })
          .join('\n')
        add(
          '### ' +
            (i + 1) +
            '　' +
            u.title +
            '\n' +
            assumption +
            '。采购方明示要求按原文执行。\n' +
            content +
            drill(u, index),
          [u.requirement],
        )
      }
    } else add(form(n, reqs, index), n.requirements)
    return {
      node: n.id,
      title: n.title,
      refs: n.refs,
      body: paragraphs.map((p) => p.text).join('\n'),
      paragraphs,
      units: parts,
    }
  })
}

export function checkDrill(text, limit) {
  const minutes = Array.from(text.matchAll(/^\|(接单确认|备货复核|运输|入校签收|合计|剩余机动)\|(\d+)\|$/gm))
  if (minutes.length !== 6 || new Set(minutes.map((m) => m[1])).size !== 6) return false
  const times = Object.fromEntries(minutes.map((m) => [m[1], Number(m[2])]))
  const sum = times.接单确认 + times.备货复核 + times.运输 + times.入校签收
  return sum === times.合计 && sum <= limit && sum + times.剩余机动 === limit && times.入校签收 > 0
}
const sceneChecks = [
  [/物流配送应急/, /临时|加餐|增餐/, /专人|跟踪/, /签收|交接/],
  [/自然灾害/, /台风/, /暴雨/],
  [/食品安全应急/, /隔离|封存|停供/, /自检|自查|排查/, /善后|恢复|复供/],
  [/退货加急/, /补送|补货|换货|更换/, /复验|验收|签收/, /记录|留档|台账/],
  [/公共卫生/, /人员/, /消毒|消杀/],
]
export function temperatureConflict(text, evidence) {
  const cap = evidence.match(/车厢温度(?:为)?(?:小于或等于|不高于|不得超过|≤)(\d+(?:\.\d+)?)℃/)
  if (!cap) return false
  const values = text
    .replace(/\s/g, '')
    .matchAll(/车厢温度(?:为)?(显示|实测|读数为?|小于或等于|不高于|不得超过|上限为?|≤)(\d+(?:\.\d+)?)℃/g)
  for (const [, type, value] of values) {
    if (/显示|实测|读数/.test(type) ? +value > +cap[1] : +value !== +cap[1]) return true
  }
  return false
}
export function assessIndexed(x, analysis, issues = []) {
  const checks = [],
    manual = [],
    matrix = [],
    pending = []
  const { index, conflicts } = analysis
  function block(node, message, source, suggestion = '按原文重新编写该项，补足证据、操作步骤及记录') {
    issues.push({
      node,
      source,
      message,
      suggestion,
      target: 'write',
      severity: 'critical',
      id: hash([node, message]).slice(0, 14),
    })
  }
  for (const c of conflicts) {
    manual.push({
      ...c,
      message: '基准价取值规则待核实',
      severity: 'manual',
      target: 'write',
      source: index.rows.find((a) => a.line === c.sources[0].line).source,
      suggestion:
        c.question +
        '。依据见' +
        c.sources.map((s) => s.role + '第' + s.line + '行').join('、') +
        '。待澄清后填写。',
    })
  }
  if (x.chapters.length !== x.nodes.length) block('', '章节数量不符', x.sections[0].id)
  for (const [j, n] of x.nodes.entries()) {
    const c = x.chapters[j],
      source = n.refs[0]
    if (c?.node !== n.id || c.title !== n.title || hash(c.refs) !== hash(n.refs)) {
      block(n.id, '章节缺失、顺序或引用错误', source)
      continue
    }
    if (/待补充|待核实|待企业核实/.test(c.body)) pending.push(n.id)
    if (
      /(?:我[司方]|本公司|我公司)(?:已|现已)?(?:具备|拥有|获得|取得|持有)|(?:我方报价|投标报价|投标折扣率)(?:为|：|:|\|)\s*[¥￥]?\s*\d|(?:实际业绩|已完成配送|实测耗时)\s*[为：]?\s*\d/.test(
        c.body,
      )
    )
      block(n.id, '未经证实的企业事实或报价', source, '删除无凭据的事实或报价并标记待补充')
    const reqs = x.requirements.filter((r) => n.requirements.includes(r.id))
    if (c.body.includes(n.title + '原表及证明'))
      block(n.id, '未定位指定表式或有效响应', source, '核查原文表单标题、缺失附件和来源角色')
    if (n.units.length) {
      if (c.units?.length !== n.units.length || new Set(c.units?.map((u) => u.body)).size !== n.units.length)
        block(n.id, '子项缺失或重复', source)
      for (const [k, id] of n.units.entries()) {
        const r = reqs.find((q) => q.unit === id),
          unit = c.units?.[k]
        const text = unit?.body || ''
        const part =
          c.body.split('### ' + (k + 1) + '　' + r.text + '\n')[1]?.split('\n### ' + (k + 2) + '　')[0] || ''
        const missing = []
        const evidence = index.rows
          .filter((a) => r.lines.includes(a.line))
          .map((a) => a.text)
          .join('\n')
        if (temperatureConflict(text, evidence)) missing.push('鲜肉车厢温度不符合需求书上限')
        const limits = [[/(?:项目团队|在职员工)[^。；\n]{0,8}不少于(\d+)名/g, /不少于(\d+)名项目团队/]]
        for (const [claim, source] of limits) {
          const expected = evidence.match(source)
          if (expected && [...text.replaceAll(' ', '').matchAll(claim)].some((m) => m[1] !== expected[1]))
            missing.push('关键限值与引用原文不一致')
        }
        if (
          unit?.id !== id ||
          !part.includes(assumption) ||
          hash(r.lines) !== hash(unit?.lines || []) ||
          !text
            .trim()
            .split('\n')
            .filter((line) => line.length > 50)
            .every((line) => part.includes(line) || c.body.includes(line))
        )
          missing.push('响应位置、原文关联或假设标记')
        if (
          text.length < 240 ||
          !/记录|台账|登记|留档|单据/.test(text) ||
          !/核对|复核|检查|验收|核查|审核|查验/.test(text)
        )
          missing.push('操作深度、复核动作及留痕')
        const rule = sceneChecks.find(([re]) => re.test(r.text))
        for (const re of rule?.slice(1) || []) if (!re.test(text)) missing.push(re.source)
        const limitLine = index.rows.find(
          (a) => r.lines.includes(a.line) && /临时增加.*?(\d+)小时内.*?送达/.test(a.text),
        )
        if (limitLine && /物流配送应急/.test(r.text)) {
          const limit = +limitLine.text.match(/临时增加.*?(\d+)小时内.*?送达/)[1] * 60
          if (!checkDrill(part, limit)) missing.push('入校签收、耗时合计或时限余量')
        }
        if (
          limitLine &&
          [...text.matchAll(/临时[^。；\n]{0,60}?(\d+)\s*(?:个)?小时内[^。；\n]{0,18}送达/g)].some(
            (m) => +m[1] !== +limitLine.text.match(/临时增加.*?(\d+)小时内.*?送达/)[1],
          )
        )
          missing.push('临时送达时限与参考合同不符')
        if (missing.length) block(id, r.text + '需修订：' + missing.join('、'), r.source)
        const finding = missing.length
          ? '需补充 ' + missing.join('、')
          : '已定位操作与记录，方案适用性及履约能力待人工复核'
        checks.push({ criterion: r.text, source: r.source, node: n.id, unit: id, finding })
        matrix.push({
          unit: id,
          chapter: n.title,
          criterion: r.text,
          lines: r.lines,
          callId: unit?.callId,
          characters: text.length,
          passed: !missing.length,
          position: n.id + '.P' + (k + 1),
        })
      }
    } else {
      const expected = form(n, reqs, {
        ...index,
        formIDs: new Set(x.requirements.map((r) => r.form).filter(Boolean)),
      })
      if (!c.body.includes('【待') || c.body.includes(n.title + '原表及证明'))
        manual.push({
          node: n.id,
          source,
          target: 'write',
          severity: 'manual',
          suggestion: '核验原始表式及企业附件，确认签章要求。',
        })
      if (c.body !== expected) block(n.id, '指定表式、待确认字段或响应内容与当前原文版本不一致', source)
      for (const r of reqs.filter((r) => ['实质性条款', '评分办法'].includes(r.kind)))
        checks.push({
          criterion: r.text.slice(0, 55),
          source: r.source,
          node: n.id,
          finding: '已列核验项，证明材料及结论待核实',
        })
    }
  }
  return { passed: !issues.length, issues, manual, checks, matrix, pending }
}
