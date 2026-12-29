import { DEFAULT_SANDBOX_PROFILE } from './mcp-client.js'

const base = {
  ...DEFAULT_SANDBOX_PROFILE,
  qualifications: DEFAULT_SANDBOX_PROFILE.qualifications.map((q) => ({ ...q, expiryDate: '2035-12-31' })),
}
export const presets = {
  yue: {
    ...base,
    companyName: '粤鲜供应链',
    regions: ['深圳', '东莞', '广州', '佛山'],
    categories: ['蔬菜', '肉类', '鲜蛋', '水果', '水产', '粮油', '乳制品'],
    arrival: '06:00',
    temperatureLog: true,
    resources: { ...base.resources, chilled: true },
  },
  he: {
    companyName: '禾丰农配',
    legalStatus: '存续',
    registeredCapitalWan: 650,
    establishedYears: 5,
    creditClean: true,
    businessScope: '果蔬、肉蛋及粮油配送',
    regions: ['深圳', '东莞'],
    categories: ['蔬菜', '肉类', '鲜蛋', '水果', '粮油'],
    arrival: '06:15',
    temperatureLog: null,
    qualifications: base.qualifications.slice(0, 2),
    certifications: base.certifications.slice(0, 1),
    performances: [{ projectName: '东莞园区食堂配送', amountWan: 160, year: 2025 }],
    resources: { refrigeratedVehicles: 2, chilled: true, warehouseAreaSqm: 900, coldStorageCubicMeters: 210 },
  },
  chen: {
    companyName: '晨禾商贸',
    legalStatus: '存续',
    registeredCapitalWan: 100,
    establishedYears: 3,
    creditClean: true,
    businessScope: '蔬菜、水果及粮油批发',
    regions: ['深圳'],
    categories: ['蔬菜', '水果', '粮油'],
    arrival: '07:00',
    temperatureLog: false,
    qualifications: base.qualifications.slice(0, 2),
    certifications: [],
    performances: [{ projectName: '社区食堂蔬菜供应', amountWan: 32, year: 2025 }],
    resources: { refrigeratedVehicles: 0, chilled: false, warehouseAreaSqm: 150, coldStorageCubicMeters: 0 },
  },
}
const types = {
  蔬菜: /蔬菜|青菜|鲜蔬/,
  肉类: /肉类|鲜肉|猪肉|牛肉|禽肉|鸡肉/,
  鲜蛋: /鲜蛋|鸡蛋|禽蛋|蛋类/,
  水果: /水果|鲜果/,
  水产: /水产|海鲜|鲜鱼/,
  粮油: /粮油|大米|食用油|面粉/,
  乳制品: /乳制品|牛奶/,
}
const optional = /无需|不要求|免于|不作要求|可不提供|加分|得\s*\d+\s*分|不需要/
export function needsFoodLicense(text) {
  return /食品经营许可/.test(text) && !optional.test(text) && !/或.{0,10}(?:备案|食品生产许可)/.test(text)
}
export function licenseState(license, today = new Date().toISOString().slice(0, 10)) {
  if (license?.valid === false) return false
  if (!license?.expiryDate || !Number.isFinite(Date.parse(license.expiryDate))) return null
  if (Date.parse(license.expiryDate) < Date.parse(today)) return false
  return license.valid === true ? true : null
}
const hhmm = (h, m) => h.padStart(2, '0') + ':' + m
export function parseNotice(markdown, fallbackTitle = '') {
  const lines = []
  const first = (re) => lines.find((l) => re.test(l)) || ''
  const field = (re) => first(re).match(re)?.[1]?.trim()
  const scoring = []
  const clauses = []
  let scoreSection = false
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw
      .replace(/^[#>\s]+/, '')
      .replaceAll('**', '')
      .trim()
    if (!line) continue
    lines.push(line)
    if (/^\s*#/.test(raw) || /^(?:[一二三四五六七八九]+、)?(?:评分标准|采购需求|资格要求)$/.test(line))
      scoreSection = /评分|评标办法|评审因素/.test(line)
    if (scoreSection || /评分方向|评分重点|得\s*\d+\s*分|加分/.test(line)) {
      if (/^\|\s*\d+/.test(line)) scoring.push(line.split('|')[2]?.trim())
      else if (!/^\||^(技术|商务)?评分标准$/.test(line)) scoring.push(line.slice(0, 110))
    } else {
      for (const clause of line.split(/(?<=[。；])/)) {
        if (clause.trim() && !optional.test(clause)) clauses.push(clause.trim())
      }
    }
  }
  const title =
    field(/项目名称\s*[:：]\s*([^|；。]+)/) ||
    fallbackTitle ||
    lines.find((l) => !/^招标(公告|文件)$/.test(l))
  const requireLine = (re) => clauses.find((l) => re.test(l)) || ''
  const place = field(
    /(?:项目地点|项目区域|配送区域|配送地点|服务地点|交货地点|采购区域)\s*[:：]\s*([^，。|；]+)/,
  )
  const delivery =
    /([01]?\d|2[0-3])[:：]([0-5]\d)\s*(?:前|之前|以前).{0,12}(?:配送|送达|交付|到达)|(?:配送时间|送达时间|最迟送达|送达不得晚于)\s*[:：]?\s*([01]?\d|2[0-3])[:：]([0-5]\d)/
  const time = requireLine(delivery).match(delivery)
  const vehicle =
    /(?:至少|不少于|不低于|≥)\s*(\d+)\s*辆\s*(?:自有)?冷藏车|冷藏车.{0,8}?(?:至少|不少于|不低于|≥)\s*(\d+)\s*辆/
  const fleet = requireLine(vehicle).match(vehicle)
  const cold = requireLine(/冷藏食材|0\s*[至~～-]\s*4\s*℃/) || requireLine(/冷链运输|冷链配送|冷藏运输/)
  const license = clauses.find(needsFoodLicense)
  const capacity = /注册资本[^\d]{0,18}([\d.]+)\s*万/
  const performance = /(?:单项|单笔)(?:合同)?金额[^\d]{0,14}([\d.]+)\s*万/
  const categoryLines = clauses.filter((l) => /品类|配送|采购内容|供应范围|供货范围|供应商按/.test(l))
  const categories = Object.keys(types).filter((k) => categoryLines.some((l) => types[k].test(l)))
  const proof = {
    arrival: requireLine(delivery),
    fleet: requireLine(vehicle),
    cold,
    license,
    log: requireLine(/随车.{0,10}(?:温度|温控)记录|须提供温度记录/),
    capital: requireLine(capacity),
    performance: requireLine(performance),
    region: first(/项目地点|项目区域|配送区域|配送地点|服务地点|交货地点|采购区域/),
    categories: categoryLines
      .filter((l) => categories.some((k) => types[k].test(l)))
      .join(' ')
      .slice(0, 200),
  }
  const gates = clauses.filter((l) =>
    /须具备|须具有|必须提供|资格条件[:：]|资格要求[:：]|投标人须|不得少于|不低于|至少|不少于|专门面向|须提供|须持有|投标无效|不接受联合体/.test(
      l,
    ),
  )
  return {
    title: title?.slice(0, 140),
    place,
    categories,
    budget: field(/(?:采购预算|预算金额|预算|最高限价)[（(]?(?:元|万元)?[）)]?\s*[:：]\s*([^，。|；]+)/),
    deadline: field(/(?:投标截止(?:时间|日期)?|递交截止时间)\s*[:：]\s*([^，。|；]+)/),
    arrival: time && hhmm(time[1] || time[3], time[2] || time[4]),
    fleet: fleet && Number(fleet[1] || fleet[2]),
    capital: Number(proof.capital.match(capacity)?.[1]) || null,
    performance: Number(proof.performance.match(performance)?.[1]) || null,
    gates: gates.slice(0, 12).map((l) => l.slice(0, 200)),
    moreGates: gates.length > 12,
    scoring: scoring.filter(Boolean).slice(0, 10),
    proof: Object.fromEntries(
      Object.entries(proof)
        .filter(([, v]) => v)
        .map(([k, v]) => [k, v.slice(0, 250)]),
    ),
  }
}

export function assess(facts, profile, partial = false) {
  const p = profile || {},
    r = p.resources || {},
    checks = []
  function add(key, label, ok, yes, no, missing) {
    const state = ok == null ? 'pending' : ok ? 'pass' : 'fail'
    checks.push({
      label,
      state,
      text: state === 'pending' ? missing : ok ? yes : no,
      quote: facts.proof[key],
    })
  }
  if (facts.arrival)
    add(
      'arrival',
      '送达时间',
      /^([01]\d|2[0-3]):[0-5]\d$/.test(p.arrival) ? p.arrival <= facts.arrival : null,
      p.arrival + ' 可送达，满足 ' + facts.arrival + ' 前到货要求',
      '要求 ' + facts.arrival + ' 前送达，企业最早 ' + p.arrival + ' 到达',
      '待核实能否在 ' + facts.arrival + ' 前送达',
    )
  if (facts.proof.license) {
    const lic = p.qualifications?.find((q) => /食品经营许可/.test(q.name))
    add(
      'license',
      '行业许可',
      licenseState(lic),
      '食品经营许可证有效',
      '食品经营许可证已失效',
      '待核实食品经营许可证及有效期',
    )
  }
  if (facts.fleet)
    add(
      'fleet',
      '冷藏车辆',
      r.refrigeratedVehicles == null ? null : r.refrigeratedVehicles >= facts.fleet,
      '有 ' + r.refrigeratedVehicles + ' 辆冷藏车，满足数量要求',
      '需 ' + facts.fleet + ' 辆冷藏车，现有 ' + r.refrigeratedVehicles + ' 辆',
      '待确认冷藏车数量',
    )
  if (facts.proof.cold)
    add('cold', '冷链能力', r.chilled, '具备冷藏配送能力', '缺少冷藏配送能力', '待核实冷藏配送能力')
  if (facts.proof.log)
    add(
      'log',
      '温度记录',
      p.temperatureLog,
      '可随车提交温度记录',
      '无法提供随车温度记录',
      '待核实能否随车提交温度记录',
    )
  for (const [key, label, value] of [
    ['capital', '注册资本', p.registeredCapitalWan],
    [
      'performance',
      '单项业绩',
      p.performances?.length ? Math.max(...p.performances.map((x) => x.amountWan)) : null,
    ],
  ])
    if (facts[key])
      add(
        key,
        label,
        Number.isFinite(value) ? value >= facts[key] : null,
        label + '满足 ' + facts[key] + ' 万元要求',
        label + '仅 ' + value + ' 万元，低于要求的 ' + facts[key] + ' 万元',
        '待核实' + label,
      )
  if (facts.place)
    add(
      'region',
      '配送区域',
      p.regions?.length ? p.regions.some((s) => facts.place.includes(s.replace(/市$/, ''))) : null,
      '配送覆盖' + facts.place,
      facts.place + '超出配送范围',
      '待核实' + facts.place + '配送覆盖',
    )
  if (facts.categories.length) {
    const missing = facts.categories.filter((k) => !p.categories?.includes(k))
    add(
      'categories',
      '供应品类',
      p.categories?.length ? !missing.length : null,
      '覆盖' + facts.categories.join('、'),
      '缺少' + missing.join('、') + '供应能力',
      '待确认供货品类',
    )
  }
  for (const gate of facts.gates) {
    if (!checks.some((c) => c.quote?.includes(gate)))
      checks.push({ label: '其他门槛', state: 'pending', text: '待核实招标文件中的资格要求', quote: gate })
  }
  if (facts.moreGates)
    checks.push({ label: '其余门槛', state: 'pending', text: '资格条款较多，待核查其余要求' })
  if (partial)
    checks.unshift({ label: '文件完整性', state: 'pending', text: '仅有公告摘要，待补正文核实完整资格要求' })
  if (!checks.length)
    checks.push({ label: '条款核验', state: 'pending', text: '未提取到可比对条款，待核实项目要求' })
  const issue = checks.find((c) => c.state === 'fail') || checks.find((c) => c.state === 'pending')
  return {
    state: issue?.state || 'pass',
    reason:
      issue?.text ||
      checks
        .slice(0, 2)
        .map((c) => c.text)
        .join('，'),
    checks,
  }
}
