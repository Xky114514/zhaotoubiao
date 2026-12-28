/**
 * 统一招投标数据源适配层（实时直连三大官方/商业源，支持筛选、分页、去重、详情与附件获取）
 * 1. gd  — 全国公共资源交易平台 (https://www.ggzy.gov.cn)
 * 2. ygp — 广东省公共资源交易平台 · 粤公平 (https://ygp.gdzwfw.gov.cn/ggzy-portal) [兼容别名 foodcloud]
 * 3. qlm — 千里马 MCP (https://aimcp.qianlima.com/mcp)
 */
import crypto from 'node:crypto'
import regions from './gd/regions.json' with { type: 'json' }

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
const GGZY_BASE = 'https://www.ggzy.gov.cn'
const GGZY_SITE = GGZY_BASE + '/deal/dealList.html'
const GGZY_SEARCH = GGZY_BASE + '/information/pubTradingInfo/getTradList'

const YGP_BASE = 'https://ygp.gdzwfw.gov.cn/ggzy-portal/'
const YGP_SEARCH = YGP_BASE + 'search/v2/items'
const YGP_MAPPING = YGP_BASE + 'center/apis/dt2c/url-mapping/'
const YGP_NOTICE = YGP_BASE + 'center/apis/trading-notice/new/'
const YGP_DOWNLOAD = YGP_BASE + 'base/sys-file/download/'
const YGP_HEADERS = { Referer: YGP_BASE, 'User-Agent': UA }

const PERIOD_MAP = {
  当天: '01',
  近三天: '02',
  近十天: '03',
  近一月: '04',
  近三月: '05',
  时间区间: '06',
}
const STAGE_MAP = { 不限: '', 交易公告: '0001', 成交公示: '0002' }

const ALLOWED_EXT = /\.(pdf|docx|doc|zip|rar|7z|xls|xlsx|ofd|txt|png|jpg|jpeg|wps|md)$/i
const ALLOWED_FILE_HOSTS = new Map([
  ['gdgpo.czt.gd.gov.cn', '/gpx-bid-file/'],
  ['www.ggzy.gov.cn', '/information/'],
  ['obs.gcy.zfcg.gxzf.gov.cn', '/guangxi-xc-gov-open-doc/'],
  ['zcy-gov-open-doc.oss-cn-north-2-gov-1.aliyuncs.com', '/'],
  ['ggzyjy.sc.gov.cn', '/jyxx/'],
  ['ygp.gdzwfw.gov.cn', '/ggzy-portal/base/sys-file/download/'],
])

const detailCache = new Map()
const searchCache = new Map()
const DETAIL_TTL = 5 * 60 * 1000
const SEARCH_TTL = 60 * 1000
const MAX_CACHE = 40
let ygpNextAt = 0

async function paceYgp() {
  const wait = Math.max(0, ygpNextAt - Date.now())
  ygpNextAt = Date.now() + wait + 1100
  if (wait > 0) await new Promise((r) => setTimeout(r, wait))
}

function setCache(key, value) {
  detailCache.set(key, { at: Date.now(), value })
  if (detailCache.size > MAX_CACHE) {
    const oldest = detailCache.keys().next().value
    detailCache.delete(oldest)
  }
}
function getCache(key) {
  const hit = detailCache.get(key)
  if (!hit) return null
  if (Date.now() - hit.at > DETAIL_TTL) {
    detailCache.delete(key)
    return null
  }
  return hit.value
}

function sha256(str) {
  return crypto.createHash('sha256').update(String(str)).digest('hex')
}

function cnToday() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10)
}

function formatDate(raw) {
  const s = String(raw || '').trim()
  if (!s) return ''
  const compact = s.match(/^(\d{4})(\d{2})(\d{2})/)
  if (compact) return `${compact[1]}-${compact[2]}-${compact[3]}`
  const iso = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/)
  if (iso) return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`
  return s.slice(0, 10)
}

function decodeEntities(str) {
  return String(str || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
}

function stripHtmlOnce(html) {
  return decodeEntities(
    String(html || '')
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|tr|li|h[1-6]|section|article|blockquote|table)>/gi, '\n')
      .replace(/<\/(td|th)>/gi, '  ')
      .replace(/<[^>]+>/g, ''),
  )
}

function htmlToText(html) {
  let out = stripHtmlOnce(html)
  // 政府采购公告正文常内嵌二次转义 HTML（如 &lt;div&gt;&lt;style&gt;...），需二次清洗避免源码/CSS 泄漏
  if (/<(?:div|p|span|style|table|tr|td|br|h[1-6]|section|font)\b/i.test(out)) {
    out = stripHtmlOnce(out)
  }
  return out
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
}

function safeName(name) {
  return String(name || '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/^[\s.]+|[\s.]+$/g, '') || '未命名附件'
}

function isTrustedFileUrl(url) {
  try {
    const u = new URL(url)
    if (u.protocol !== 'https:') return false
    const path = decodeURIComponent(u.pathname)
    if (path.includes('..') || path.includes('\\')) return false
    if (['gpx.ccgp-sichuan.gov.cn', 'zfcg.czt.fujian.gov.cn'].includes(u.hostname)) {
      return path === '/gpx-public-file' && u.searchParams.has('accessCode')
    }
    const prefix = ALLOWED_FILE_HOSTS.get(u.hostname)
    return Boolean(prefix && path.startsWith(prefix))
  } catch {
    return false
  }
}

function extractAnchors(html, baseUrl) {
  const files = new Map()
  const re = /<a\b[^>]*href\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*>([\s\S]*?)<\/a>/gi
  let m
  while ((m = re.exec(html))) {
    const href = decodeEntities((m[1] || m[2] || '').trim())
    if (!href || href.startsWith('#') || href.startsWith('javascript:')) continue
    let url
    try {
      url = new URL(href, baseUrl).href
    } catch {
      continue
    }
    if (!isTrustedFileUrl(url)) continue
    let name = safeName(htmlToText(m[3]))
    if (/操作手册|操作指南|CA认证驱动|制作工具|浏览器下载/i.test(name)) continue
    try {
      const pathName = decodeURIComponent(new URL(url).pathname).split('/').pop() || ''
      const extMatch = pathName.match(/\.[a-z0-9]{2,5}$/i)
      if (extMatch && (!ALLOWED_EXT.test(name) || !name.toLowerCase().endsWith(extMatch[0].toLowerCase()))) {
        name = safeName(pathName)
      }
    } catch {}
    if (!ALLOWED_EXT.test(name)) continue
    const guid = sha256(url)
    files.set(guid, { rowGuid: guid, fileName: name.slice(-240), url })
  }
  return [...files.values()]
}

function extractBudgetAndBuyer(text) {
  let budgetAmount = null
  const bm = text.match(/(?:^|\n)(?:\d+[.、．]\s*)?(?:项目|采购)?预算(?:金额)?\s*[:：]\s*(?:人民币)?\s*([\d,，.]+)\s*(万?)元/)
  if (bm) {
    const val = Number(bm[1].replace(/[,，]/g, ''))
    if (Number.isFinite(val) && val > 0) budgetAmount = String(bm[2] ? Math.round(val * 10000) : val)
  }
  let purchasingUnit = null
  const pm = text.match(/采购人(?:信息\s*名\s*称|名称)\s*[:：]?\s*([^\n]{2,80})/)
  if (pm) purchasingUnit = pm[1].trim()
  return { budgetAmount, purchasingUnit }
}

/** 统一跨源/跨页去重（按公告唯一键或标准化标题+日期+采购人） */
export function dedupeItems(items) {
  const seen = new Set()
  const out = []
  for (const item of items) {
    const key =
      item.id ||
      item.ref?.noticeId ||
      `${String(item.title || '').replace(/\s+/g, '')}|${item.publishTime || ''}|${item.purchasingUnit || ''}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(item)
  }
  return out
}

/* ============================================================================
 * 公共能力：粤公平 (ygp.gdzwfw.gov.cn) 详情与附件解析（精确 64-bit string nodeId）
 * ============================================================================ */
async function fetchYgpSingleNode(siteCode, bizCode, tradingType = 'D') {
  const candidates = []
  if (siteCode) candidates.push(siteCode)
  if (siteCode && siteCode.length === 6 && !siteCode.endsWith('00')) candidates.push(siteCode.slice(0, 4) + '00')
  if (!candidates.includes('440000')) candidates.push('440000')
  if (!candidates.includes('44')) candidates.push('44')

  for (const sc of candidates) {
    const url = `${YGP_NOTICE}singleNode?classify=&siteCode=${encodeURIComponent(sc)}&bizCode=${encodeURIComponent(bizCode)}&tradingType=${encodeURIComponent(tradingType)}`
    const r = await fetch(url, { headers: YGP_HEADERS, signal: AbortSignal.timeout(8000) })
    if (!r.ok) continue
    // 关键修复：必须用 .text() 读取，防止 19 位 64-bit Snowflake nodeId 在 JSON.parse 中精度丢失！
    const raw = (await r.text()).trim()
    if (/^\d{10,25}$/.test(raw)) return { nodeId: raw, siteCode: sc }
    try {
      const m = raw.match(/"data"\s*:\s*"?(\d{10,25})"?/)
      if (m) return { nodeId: m[1], siteCode: sc }
    } catch {}
  }
  return null
}

async function fetchYgpNoticeDetail({ noticeId, projectCode, siteCode, bizCode, tradingType = 'D', version = 'v3' }) {
  const nodeHit = await fetchYgpSingleNode(siteCode, bizCode, tradingType)
  if (!nodeHit) throw Error('未能定位原发布平台公告节点，请查看公告原文')
  const versions = [...new Set([version || 'v3', 'v3', 'v2', 'v1'])]
  for (const ver of versions) {
    const qs = new URLSearchParams({
      version: ver,
      tradingType,
      siteCode: nodeHit.siteCode,
      noticeId,
      bizCode,
      projectCode: projectCode || '',
      nodeId: nodeHit.nodeId,
    })
    const r = await fetch(`${YGP_NOTICE}detail?${qs}`, {
      headers: YGP_HEADERS,
      signal: AbortSignal.timeout(10000),
    })
    if (!r.ok) continue
    const data = await r.json().catch(() => null)
    if (data?.errcode === 0 && data?.data) {
      const cols = data.data.tradingNoticeColumnModelList || []
      const richHtml = cols.map((c) => c.richtext || '').join('\n')
      const content = htmlToText(richHtml)
      const directFiles = extractAnchors(richHtml, YGP_BASE)
      const fileMap = new Map(directFiles.map((f) => [f.rowGuid, f]))
      for (const col of cols) {
        for (const f of col.noticeFileBOList || []) {
          if (!f?.fileName || !ALLOWED_EXT.test(f.fileName)) continue
          const guid = String(f.rowGuid || '')
          const flowId = String(f.flowId ?? '')
          if (!/^[A-Za-z0-9_-]{1,128}$/.test(guid) || !/^\d{1,32}$/.test(flowId)) continue
          const key = sha256(`${noticeId}\n${guid}`)
          const safeFile = safeName(f.fileName).slice(-240)
          const existing = [...fileMap.values()].find((x) => x.fileName === safeFile)
          if (existing) {
            existing.sourceFile = { version: ver, rowGuid: guid, flowId }
          } else {
            fileMap.set(key, {
              rowGuid: key,
              fileName: safeFile,
              sourceFile: { version: ver, rowGuid: guid, flowId },
            })
          }
        }
      }
      const { budgetAmount, purchasingUnit } = extractBudgetAndBuyer(content)
      const sourceUrl = `${YGP_BASE}#/44/new/jygg/${ver}/${tradingType}?noticeId=${encodeURIComponent(noticeId)}&projectCode=${encodeURIComponent(projectCode || '')}&bizCode=${encodeURIComponent(bizCode)}&siteCode=${encodeURIComponent(nodeHit.siteCode)}`
      return {
        title: data.data.title || '',
        content,
        files: [...fileMap.values()],
        budgetAmount,
        purchasingUnit,
        sourceUrl,
      }
    }
  }
  throw Error('原发布平台未返回公告正文，请前往原站查看')
}

async function downloadYgpSourceFile(sourceFile) {
  const { version, rowGuid, flowId } = sourceFile || {}
  if (!/^v[123]$/.test(version) || !/^[A-Za-z0-9_-]{1,128}$/.test(rowGuid) || !/^\d{1,32}$/.test(flowId)) {
    throw Error('原站附件标识无效')
  }
  const preRes = await fetch(`${YGP_DOWNLOAD}precheck/${encodeURIComponent(rowGuid)}?siteCode=44`, {
    headers: YGP_HEADERS,
    signal: AbortSignal.timeout(10000),
  })
  const pre = await preRes.json().catch(() => null)
  if (!pre || pre.data?.allow !== true || pre.data?.needCaptcha !== false) {
    throw Error('原公告平台要求验证码或暂不允许直接下载，请查看公告原文')
  }
  const dlUrl = `${YGP_DOWNLOAD}${version}/${encodeURIComponent(rowGuid)}?${flowId}`
  const r = await fetch(dlUrl, { headers: YGP_HEADERS, redirect: 'follow', signal: AbortSignal.timeout(60000) })
  if (!r.ok) throw Error(`原站附件下载失败 (HTTP ${r.status})`)
  const ct = (r.headers.get('content-type') || '').toLowerCase()
  if (ct.includes('text/html') || ct.includes('application/json')) {
    throw Error('原站返回网页而非附件，请在公告原文下载')
  }
  const buf = Buffer.from(await r.arrayBuffer())
  if (!buf.length) throw Error('下载到的附件内容为空')
  return buf
}

async function downloadDirectFile(url) {
  if (!isTrustedFileUrl(url)) throw Error('不受信任的附件链接，请在原站下载')
  const r = await fetch(url, {
    headers: { Referer: GGZY_SITE, 'User-Agent': UA },
    redirect: 'follow',
    signal: AbortSignal.timeout(60000),
  })
  if (!r.ok) throw Error(`附件下载失败 (HTTP ${r.status})`)
  const ct = (r.headers.get('content-type') || '').toLowerCase()
  if (ct.includes('text/html') || ct.includes('application/json')) {
    throw Error('附件地址返回网页而非文件，请在公告原文下载')
  }
  const buf = Buffer.from(await r.arrayBuffer())
  if (!buf.length) throw Error('下载到的附件内容为空')
  return buf
}

/* ============================================================================
 * 数据源 1：全国公共资源交易平台 (gd -> www.ggzy.gov.cn)
 * ============================================================================ */
export async function gdSearch(body = {}) {
  const keyword = String(body.keyword || '食材配送').trim().slice(0, 80) || '食材配送'
  const province = String(body.province ?? '440000').trim()
  const city = String(body.city || '').trim()
  const platform = String(body.platform || '').trim()
  const period = PERIOD_MAP[body.period] ? body.period : '近三月'
  const infoType = Object.hasOwn(STAGE_MAP, body.infoType) ? body.infoType : '不限'
  const start = period === '时间区间' ? String(body.start || '').trim() : ''
  const end = period === '时间区间' ? String(body.end || '').trim() : ''
  const page = Math.max(1, Math.min(50, Number(body.page) || 1))

  const form = new URLSearchParams({
    SOURCE_TYPE: '1',
    DEAL_TIME: PERIOD_MAP[period],
    FINDTXT: keyword,
    PAGENUMBER: String(page),
  })
  if (province) form.set('DEAL_PROVINCE', province)
  if (city) form.set('DEAL_CITY', city)
  if (platform) form.set('DEAL_PLATFORM', platform)
  if (STAGE_MAP[infoType]) form.set('DEAL_STAGE', STAGE_MAP[infoType])
  if (start) form.set('TIMEBEGIN', start)
  if (end) form.set('TIMEEND', end)

  const r = await fetch(GGZY_SEARCH, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      Referer: GGZY_SITE,
      'User-Agent': UA,
    },
    body: form,
    signal: AbortSignal.timeout(18000),
  })
  if (!r.ok) throw Error(`全国公共资源交易平台响应异常 (HTTP ${r.status})`)
  const json = await r.json()
  if (String(json.code) !== '200') {
    const map = {
      829: '全国平台要求验证码，请前往原站完成验证后查询',
      800: '全国平台提示访问过于频繁，请稍后重试',
      804: '请缩短发布时间或选择更具体的地区',
      801: '全国平台拒绝了查询，请检查筛选条件',
    }
    throw Error(map[String(json.code)] || `全国平台查询失败 (${json.code})`)
  }
  const records = Array.isArray(json.data?.records) ? json.data.records : []
  const total = Number(json.data?.total || 0)
  const pages = Number(json.data?.pages || Math.ceil(total / 20))
  const rawItems = records.map((row) => {
    const day = formatDate(row.publishTime)
    const compactDay = day.replaceAll('-', '')
    const ref = {
      noticeId: String(row.id),
      regionCode: String(row.province || province || '440000'),
      stage: String(row.informationType || '0000'),
      publishDate: compactDay,
    }
    const placeBase = row.provinceText || regions.provinces[ref.regionCode] || ''
    const cityName = row.cityText || (regions.cities[ref.regionCode] || {})[city] || ''
    const areaName = cityName && cityName !== placeBase ? `${placeBase} · ${cityName}` : placeBase || '全国'
    const url = `${GGZY_BASE}/information/deal/html/a/${ref.regionCode}/${ref.stage}/${ref.publishDate}/${ref.noticeId}.html`
    return {
      id: ref.noticeId,
      title: decodeEntities(row.title || '').trim(),
      ref,
      url,
      publishTime: day,
      areaName,
      businessType: row.businessTypeText || '',
      infoType: row.informationTypeText || '',
      platformName: row.transactionSourcesPlatformText || '',
      purchasingUnit: null,
      budgetAmount: null,
      source: 'gd',
    }
  })

  return {
    items: dedupeItems(rawItems),
    page,
    more: page < pages && rawItems.length > 0,
    total,
    filters: { keyword, province, city, platform, period, infoType, start, end, page },
  }
}

export async function gdDetail(ref, forceRefresh = false) {
  const { noticeId, regionCode, stage, publishDate } = ref || {}
  if (!noticeId || !regionCode || !stage || !publishDate) throw Error('公告参数不完整')
  const cacheKey = `gd:${noticeId}:${publishDate}`
  if (!forceRefresh) {
    const cached = getCache(cacheKey)
    if (cached) return cached
  }
  const aUrl = `${GGZY_BASE}/information/deal/html/a/${regionCode}/${stage}/${publishDate}/${noticeId}.html`
  const bUrl = `${GGZY_BASE}/information/deal/html/b/${regionCode}/${stage}/${publishDate}/${noticeId}.html`
  const r = await fetch(bUrl, { headers: { Referer: aUrl, 'User-Agent': UA }, signal: AbortSignal.timeout(15000) })
  if (!r.ok) throw Error(`无法读取公告正文 (HTTP ${r.status})`)
  const html = await r.text()
  const myContentMatch = html.match(/<div[^>]+id=["']mycontent["'][^>]*>([\s\S]*)/i)
  const bodyHtml = myContentMatch ? myContentMatch[1] : html
  const content = htmlToText(bodyHtml)
  const filesMap = new Map(extractAnchors(bodyHtml, bUrl).map((f) => [f.rowGuid, f]))
  const { budgetAmount, purchasingUnit } = extractBudgetAndBuyer(content)

  let sourceUrl = ''
  let attachmentError = ''
  // 多跳解析广东粤公平原站结构化附件
  const mapMatch = html.match(/https:\/\/ygp\.gdzwfw\.gov\.cn\/ggzy-portal\/center\/apis\/dt2c\/url-mapping\/[0-9A-Za-z-]+/)
  const directYgpMatch = html.match(/https:\/\/ygp\.gdzwfw\.gov\.cn\/ggzy-portal\/#\/44\/new\/jygg\/(v[123])\/([AD])\?[^"'\s<>]+/)
  let ygpTarget = directYgpMatch ? decodeEntities(directYgpMatch[0]) : ''
  if (!ygpTarget && mapMatch) {
    sourceUrl = mapMatch[0]
    try {
      const mr = await fetch(mapMatch[0], { redirect: 'manual', headers: YGP_HEADERS, signal: AbortSignal.timeout(8000) })
      const loc = mr.headers.get('location')
      if (loc && loc.includes('ygp.gdzwfw.gov.cn')) ygpTarget = loc
    } catch {}
  }
  if (ygpTarget) {
    sourceUrl = ygpTarget
    const route = ygpTarget.match(/#\/44\/new\/jygg\/(v[123])\/([AD])\?(.+)/)
    if (route) {
      const qs = new URLSearchParams(route[3])
      try {
        const ygpDet = await fetchYgpNoticeDetail({
          version: route[1],
          tradingType: route[2],
          noticeId: qs.get('noticeId') || '',
          projectCode: qs.get('projectCode') || '',
          bizCode: qs.get('bizCode') || '',
          siteCode: qs.get('siteCode') || '',
        })
        for (const f of ygpDet.files) {
          const dup = [...filesMap.values()].find((x) => x.fileName === f.fileName)
          if (dup && f.sourceFile) dup.sourceFile = f.sourceFile
          else filesMap.set(f.rowGuid, f)
        }
      } catch (e) {
        if (!filesMap.size) attachmentError = e.message
      }
    }
  }

  const result = {
    content,
    files: [...filesMap.values()],
    budgetAmount,
    purchasingUnit,
    sourceUrl,
    ...(attachmentError ? { attachmentError } : {}),
  }
  if (!attachmentError) setCache(cacheKey, result)
  return result
}

export async function gdDownload(payload) {
  const detail = await gdDetail(payload.ref, false)
  const file = (detail.files || []).find((f) => f.rowGuid === payload.rowGuid && f.fileName === payload.fileName)
  if (!file) throw Error('公告附件列表已更新，请重新查看详情')
  if (file.url) {
    try {
      return { buffer: await downloadDirectFile(file.url), fileName: file.fileName }
    } catch (e) {
      if (!file.sourceFile) throw e
    }
  }
  if (file.sourceFile) {
    return { buffer: await downloadYgpSourceFile(file.sourceFile), fileName: file.fileName }
  }
  throw Error('该附件暂不支持直连下载，请前往原发布平台获取')
}

/* ============================================================================
 * 数据源 2：广东省公共资源交易平台 · 粤公平 (ygp / 兼容 foodcloud)
 * ============================================================================ */
const YGP_PROCESS_MAP = {
  '': '',
  不限: '',
  招标公告: '3822',
  更正公告: '3831',
  成交公示: '3871',
}

export async function ygpSearch(params = {}) {
  const keyword = String(params.q ?? params.keyword ?? '食材配送').trim().slice(0, 150)
  const days = Math.max(0, Math.min(365, Number(params.days) || 0))
  const page = Math.max(1, Math.min(100, Number(params.page) || 1))
  const pageSize = 20
  const siteCode = String(params.city || params.siteCode || '44').trim() || '44'
  const tradingProcess = YGP_PROCESS_MAP[params.infoType ?? ''] ?? String(params.tradingProcess || '')

  let publishStartTime = ''
  let publishEndTime = ''
  if (days > 0) {
    const end = cnToday()
    const start = new Date(Date.parse(end + 'T00:00:00Z') - (days - 1) * 86400000).toISOString().slice(0, 10)
    publishStartTime = start.replaceAll('-', '') + '000000'
    publishEndTime = end.replaceAll('-', '') + '235959'
  }

  const sKey = `ygp:${keyword || '食材配送'}:${siteCode}:${tradingProcess}:${publishStartTime}:${publishEndTime}:${page}`
  if (!params.refresh) {
    const hit = searchCache.get(sKey)
    if (hit && Date.now() - hit.at < SEARCH_TTL) return hit.value
  }
  await paceYgp()

  const r = await fetch(YGP_SEARCH, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...YGP_HEADERS },
    body: JSON.stringify({
      type: 'trading-type',
      openConvert: false,
      keyword: keyword || '食材配送',
      siteCode,
      secondType: 'D',
      tradingProcess,
      thirdType: '[]',
      projectType: '',
      publishStartTime,
      publishEndTime,
      pageNo: page,
      pageSize,
    }),
    signal: AbortSignal.timeout(15000),
  })
  if (!r.ok) throw Error(`广东省公共资源交易平台响应异常 (HTTP ${r.status})`)
  const json = await r.json()
  if (json.errcode !== 0) throw Error(json.errmsg || '粤公平平台查询失败')
  const total = Number(json.data?.total || 0)
  const pageData = Array.isArray(json.data?.pageData) ? json.data.pageData : []

  const items = dedupeItems(
    pageData.map((x) => {
      const bizCode = x.bizCode || x.tradingProcess || '3822'
      const ver = x.edition || 'v3'
      const sc = String(x.siteCode || '440000')
      const pub = formatDate(x.publishDate)
      const url = `${YGP_BASE}#/44/new/jygg/${ver}/D?noticeId=${encodeURIComponent(x.noticeId)}&projectCode=${encodeURIComponent(x.projectCode || '')}&bizCode=${encodeURIComponent(bizCode)}&siteCode=${encodeURIComponent(sc)}`
      return {
        id: String(x.noticeId),
        title: decodeEntities(x.noticeTitle || '').trim(),
        areaName: x.siteName || x.regionName || '广东省',
        platformName: x.pubServicePlat || '广东省公共资源交易平台',
        purchasingUnit: x.projectOwner || x.publishOrgan || null,
        budgetAmount: null,
        publishTime: pub,
        infoType: x.noticeThirdTypeDesc || (bizCode === '3822' ? '招标公告' : bizCode === '3871' ? '成交结果公告' : '采购公告'),
        businessType: x.noticeSecondTypeDesc || '政府采购',
        projectNo: x.projectCode || '',
        status: x.noticeThirdTypeDesc || '公告已发布',
        url,
        ref: {
          noticeId: String(x.noticeId),
          projectCode: String(x.projectCode || ''),
          siteCode: sc,
          bizCode: String(bizCode),
          version: ver,
          tradingType: 'D',
        },
        source: 'ygp',
      }
    }),
  )

  const out = {
    items,
    total,
    page,
    more: page * pageSize < total && items.length > 0,
    filters: { keyword: keyword || '食材配送', days, city: siteCode, infoType: params.infoType || '不限', page },
  }
  searchCache.set(sKey, { at: Date.now(), value: out })
  if (searchCache.size > MAX_CACHE) searchCache.delete(searchCache.keys().next().value)
  return out
}

export async function ygpDetail(ref, forceRefresh = false) {
  const { noticeId, projectCode, siteCode, bizCode, version = 'v3', tradingType = 'D' } = ref || {}
  if (!noticeId || !bizCode) throw Error('粤公平公告参数不完整')
  const cacheKey = `ygp:${noticeId}:${bizCode}`
  if (!forceRefresh) {
    const cached = getCache(cacheKey)
    if (cached) return cached
  }
  const det = await fetchYgpNoticeDetail({ noticeId, projectCode, siteCode, bizCode, version, tradingType })
  setCache(cacheKey, det)
  return det
}

export async function ygpDownload(payload) {
  const detail = await ygpDetail(payload.ref, false)
  const file = (detail.files || []).find((f) => f.rowGuid === payload.rowGuid && f.fileName === payload.fileName)
  if (!file) throw Error('公告附件已更新，请重新查看详情')
  if (file.sourceFile) return { buffer: await downloadYgpSourceFile(file.sourceFile), fileName: file.fileName }
  if (file.url) return { buffer: await downloadDirectFile(file.url), fileName: file.fileName }
  throw Error('该附件不支持直连下载，请在原发布平台下载')
}

/* ============================================================================
 * 数据源 3：千里马 MCP (qlm -> https://aimcp.qianlima.com/mcp)
 * ============================================================================ */
export function interpretQlm(q) {
  const str = String(q || '')
  const dur = str.match(/(?:最近|近|过去)\s*(一个月|一周|\d+\s*天)/)?.[1]
  const days = dur === '一个月' ? 30 : dur === '一周' ? 7 : parseInt(dur, 10) || 0
  let area = str.match(
    /深圳|广州|东莞|佛山|惠州|中山|珠海|汕头|江门|湛江|北京|上海|天津|重庆|杭州|南京|武汉|成都|厦门|苏州|长沙|西安|宁波|郑州|青岛|大连|南宁|济南|福州|昆明|合肥|哈尔滨|南昌|沈阳|长春|海口|贵阳|太原|西宁|兰州|石家庄/,
  )?.[0]
  if (area) area += '市'
  else
    area =
      str.match(
        /广东|江苏|浙江|山东|福建|湖南|湖北|四川|江西|安徽|陕西|河南|河北|黑龙江|吉林|辽宁|海南|贵州|云南|甘肃|山西|青海|广西|新疆|西藏|内蒙古|宁夏/,
      )?.[0] || ''
  let key = str
    .replace(/(?:最近|近|过去)\s*(一个月|一周|\d+\s*天)/g, '')
    .replace(/广东省?|帮我|请帮忙|查找|搜索|查询|找一下|看看|全国|地区|招标公告|招标项目|项目$|招标$|^找/g, '')
  if (area) key = key.replace(area.replace(/市$/, ''), '').replace(/^[省市]/, '')
  const terms = key
    .replace(/学校|食堂|医院|小学|中学/g, ' $& ')
    .split(/[\s的，,、]+/)
    .filter(Boolean)
    .slice(0, 5)
  return { area, days, terms }
}

export async function qlmSearch(body = {}) {
  const q = String(body.q || '').trim()
  if (!q || q.length > 150) throw Error('请输入不超过 150 字的搜索关键词')
  const parsed = interpretQlm(q)
  const terms = Array.isArray(body.terms) && body.terms.length ? body.terms : parsed.terms
  const area = body.area ?? parsed.area
  const days = Number(body.days || parsed.days || 0)
  const page = Math.max(1, Math.min(100, Number(body.page) || 1))
  const annex = !!body.annex
  if (!terms.length) throw Error('请加入业务关键词，例如食材配送')

  const args = {
    keywordGroups: terms.map((t) => ({ keywords: [t], matchScopes: [2, 9, 8] })),
    currentPage: page,
    infoTypes: { 0: [3, 4] },
    sortType: 1,
  }
  if (annex) args.hasAnnex = 1
  if (area) args.areaNames = [area]
  if (days > 0) {
    args.endTime = cnToday()
    args.beginTime = new Date(Date.parse(args.endTime + 'T00:00:00Z') - (days - 1) * 86400000).toISOString().slice(0, 10)
  }

  const headers = { Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json' }
  const signal = AbortSignal.timeout(22000)
  async function rpc(id, method, params = {}) {
    const r = await fetch('https://aimcp.qianlima.com/mcp', {
      method: 'POST',
      headers,
      signal,
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
    })
    if (!r.ok) throw Error('千里马接口响应异常 HTTP ' + r.status)
    const sid = r.headers.get('mcp-session-id')
    if (sid) headers['mcp-session-id'] = sid
    const raw = await r.text()
    if (id) {
      const payload = raw.trim().startsWith('{') ? raw : raw.split('data:').pop().trim()
      return JSON.parse(payload).result
    }
  }
  await rpc(1, 'initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'BidDesk', version: '1.2' } })
  await rpc(undefined, 'notifications/initialized')
  const raw = await rpc(2, 'tools/call', { name: 'search_free_projects', arguments: args })
  const { mcp, apiResponse } = JSON.parse(raw.content[0].text)
  const list = apiResponse?.data?.list
  if (!Array.isArray(list) && mcp?.resultCount !== 0) throw Error('千里马未返回有效列表')
  const items = dedupeItems(
    (list || []).map((x) => ({
      id: sha256(`${x.title}|${x.publishTime}|${x.purchasingUnit || ''}`).slice(0, 24),
      title: decodeEntities(x.title || '').trim(),
      areaName: x.areaName || '',
      budgetAmount: x.budgetAmount,
      purchasingUnit: x.purchasingUnit || null,
      publishTime: formatDate(x.publishTime),
      infoType: x.infoType || '招标公告',
      platformName: '千里马',
      source: 'qlm',
    })),
  )
  return {
    items,
    total: Number(mcp?.resultCount || items.length),
    more: !!mcp?.nextPage,
    terms,
    area,
    days,
    page,
    annex,
  }
}

export async function checkSourcesHealth() {
  const probe = async (name, fn) => {
    const start = Date.now()
    try {
      const res = await fn()
      return { name, ok: true, ms: Date.now() - start, total: res.total, count: res.items.length }
    } catch (e) {
      return { name, ok: false, ms: Date.now() - start, error: e.message }
    }
  }
  return Promise.all([
    probe('gd', () => gdSearch({ keyword: '食材配送', province: '440000', period: '近三月', page: 1 })),
    probe('ygp', () => ygpSearch({ q: '食材配送', days: 90, page: 1 })),
    probe('qlm', () => qlmSearch({ q: '广东食材配送', days: 30, page: 1 })),
  ])
}
