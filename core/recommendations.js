import { readFile } from 'node:fs/promises'
import { z } from 'zod'
import { demoNotices } from '../samples/recommendations.js'
import { env } from './model.js'
import { fetchCustomerProfile } from './mcp-client.js'
import { check, hash } from './source.js'
import { atomic, find, get, list, put } from './store.js'
import { submit } from './bids.js'
import { assess, parseNotice, presets } from './tender-fit.js'
import { library, prepareFile, readFileEntry, saveFile } from './knowledge.js'

const text = z.string().trim().min(1).max(160)
const document = z
  .string()
  .trim()
  .min(1)
  .max(1000000)
  .regex(/^[^\u0000\ufffd]+$/)
const link = z
  .string()
  .url()
  .max(1500)
  .regex(/^https?:\/\//)
const sourceSchema = z
  .array(
    z
      .object({
        id: text,
        title: text,
        summary: document.optional(),
        markdown: document.optional(),
        url: link.optional(),
        award: z
          .object({ winner: text, date: text, amount: text.optional(), source: text, url: link.optional() })
          .optional(),
      })
      .refine((row) => row.markdown || row.summary),
  )
  .min(1)
  .max(500)
const synced = () => !!(env.BID_MCP_URL || env.BID_MCP_PROFILE_FILE)
const tenantKey = (tenant, company) => 'portfolio:' + hash([tenant, company])
const companies = () => [
  ...Object.entries(presets).map(([id, p]) => ({ id, name: p.companyName })),
  ...(synced() ? [{ id: 'business', name: '业务平台企业' }] : []),
]
const calc = (items, p) => Object.fromEntries(items.map((x) => [x.id, assess(x.facts, p, x.partial)]))
function parseSource(row, source, owner = '') {
  const markdown = row.markdown || row.summary
  const id = hash([source, owner, row.id])
  const ref = hash([id, row.title, markdown])
  const saved = find('notice', ref)
  const facts = saved?.parser === 1 ? saved.facts : parseNotice(markdown, row.title)
  check(facts.title && markdown.trim().length >= 10, '文件缺少可识别的招标正文')
  if (facts !== saved?.facts) put('notice', { id: ref, markdown, facts, parser: 1 })
  return { id, ref, source, facts, partial: !row.markdown, url: row.url, award: row.award }
}

function refreshCompany(board, items) {
  const complete = new Set(items.filter((x) => !x.partial).map((x) => x.id))
  const uploads = board.uploads.filter((x) => !complete.has(x.id))
  const merged = visibleItems({ uploads }, { items })
  put('portfolio', { ...board, uploads, results: calc(merged, board.meta.profile) })
}

// Publish only a complete, validated batch. A failed fetch cannot replace the last good pool.
export async function collect({ url = env.BID_FEED_URL, file = env.BID_FEED_FILE, now = Date.now() } = {}) {
  const source = url || file ? 'feed' : 'demo'
  const previous = find('recommendations', source)
  // Renew the dated demo round without changing the original files of previous tasks.
  const start =
    source === 'demo' && now - (previous?.start || 0) >= 6 * 86400000 ? now : previous?.start || now
  try {
    let input
    if (url) {
      const res = await fetch(link.parse(url), { signal: AbortSignal.timeout(15000), redirect: 'error' })
      check(res.ok, '标讯接口返回异常')
      input = await res.json()
    } else if (file) input = JSON.parse(await readFile(file, 'utf8'))
    else input = demoNotices(start)
    const rows = sourceSchema.parse(input)
    check(new Set(rows.map((x) => x.id)).size === rows.length, '标讯编号重复')
    return atomic(() => {
      const items = rows.map((row) => parseSource(row, source, source === 'demo' ? start : ''))
      // The feed may be a sliding window. Keep earlier sources for pinned projects only.
      const current = new Set(items.map((x) => x.id))
      const tracked = new Set(list('tracking').flatMap((t) => [...t.stars, ...t.tasks.map((x) => x.id)]))
      for (const prior of previous?.items || []) {
        if (!current.has(prior.id) && (tracked.has(prior.id) || (source === 'feed' && prior.award)))
          items.push({ ...prior, archived: true })
      }
      const results = Object.fromEntries(Object.entries(presets).map(([key, p]) => [key, calc(items, p)]))
      for (const board of list('portfolio')) refreshCompany(board, items)
      return put('recommendations', { id: source, items, results, start, at: now })
    })
  } catch (error) {
    put('recommendations', { ...previous, id: source, failedAt: now })
    throw error
  }
}
const pool = () => find('recommendations', env.BID_FEED_URL || env.BID_FEED_FILE ? 'feed' : 'demo')
// 18:00 Asia/Shanghai = 10:00 UTC. Independent of the host time zone.
export function nextRun(now = Date.now()) {
  const day = 86400000,
    hour = 3600000
  const today = Math.floor(now / day) * day + 10 * hour
  return now < today ? today : today + day
}
export async function startCollection() {
  async function run() {
    try {
      await collect()
    } catch {
      console.warn('标讯采集未通过校验或连接失败，保留上次成功结果。')
    }
    if (synced()) {
      for (const board of list('portfolio').filter((b) => b.company === 'business')) {
        await syncBusiness(board.tenant).catch(() => console.warn('企业画像同步失败，保留上次结果。'))
      }
    }
  }
  // Collect on startup as well, so downtime does not cost a whole day.
  function schedule() {
    const delay = nextRun() - Date.now()
    setTimeout(async () => {
      try {
        await run()
      } finally {
        schedule()
      }
    }, delay).unref()
  }
  await run()
  schedule()
}

const optionalText = z.string().trim().max(80)
const patchSchema = z
  .object({
    contact: optionalText,
    preference: optionalText,
    arrival: z.string().regex(/^$|^(?:[01]\d|2[0-3]):[0-5]\d$/),
    regions: z.array(text).max(40),
    categories: z.array(text).max(40),
    temperatureLog: z.boolean().nullable(),
    chilled: z.boolean().nullable(),
    registeredCapitalWan: z.number().nonnegative().nullable(),
    warehouseAreaSqm: z.number().nonnegative().nullable(),
    licenseExpiry: z.union([z.literal(''), z.iso.date()]),
    refrigeratedVehicles: z.number().int().min(0).max(100000).nullable(),
  })
  .partial()
  .strict()
function applyProfile(board, patch) {
  const { chilled, refrigeratedVehicles, warehouseAreaSqm, licenseExpiry, ...fields } = patch
  const base = board.base.profile || {}
  const resources = { ...base.resources }
  if (chilled !== undefined) resources.chilled = chilled
  if (refrigeratedVehicles !== undefined) resources.refrigeratedVehicles = refrigeratedVehicles
  if (warehouseAreaSqm !== undefined) resources.warehouseAreaSqm = warehouseAreaSqm
  if (
    licenseExpiry !== undefined &&
    (board.company !== 'business' ||
      !base.qualifications?.some((q) => /食品经营许可/.test(q.name) && q.valid != null && q.expiryDate))
  ) {
    fields.qualifications = (base.qualifications || []).filter((q) => !/食品经营许可/.test(q.name))
    if (licenseExpiry)
      fields.qualifications.push({
        name: '食品经营许可证',
        expiryDate: licenseExpiry,
        valid: true,
        source: '手动补充',
      })
  }
  const meta = { ...board.base, profile: { ...base, ...fields, resources } }
  refreshCompany({ ...board, meta, patch }, pool()?.items || [])
}
function boardFor(tenant, company) {
  const id = tenantKey(tenant, company)
  const base = { status: 'sandbox', source: '预设企业画像', profile: presets[company] }
  const board = find('portfolio', id)
  return board || { id, tenant, company, base, meta: base, uploads: [] }
}
async function syncBusiness(tenant) {
  const base = await fetchCustomerProfile(tenant, { refresh: true })
  check(base.status === 'live' && base.profile?.companyName, '企业资料暂不可用，请检查业务平台连接')
  const board = boardFor(tenant, 'business')
  applyProfile({ ...board, base }, board.patch || {})
}
function visibleItems(board, batch) {
  const own = new Set(board.uploads.map((x) => x.id))
  return [...board.uploads, ...(batch?.items || []).filter((x) => !own.has(x.id))]
}

function expired(item) {
  const match = item.facts.deadline?.match(
    /(\d{4})[-年/.](\d{1,2})[-月/.](\d{1,2})日?(?:\s+(\d{1,2})[:：](\d{2}))?/,
  )
  if (!match) return false
  const [, y, m, d, h = '23', min = '59'] = match
  return Date.UTC(+y, m - 1, +d, h - 8, +min, 59) < Date.now()
}
function view(board) {
  const batch = pool()
  const saved = find('tracking', board.id) || {}
  const stars = new Set(saved.stars)
  const items = visibleItems(board, batch)
  const results = board.results || batch?.results?.[board.company] || {}
  const row = (x) => ({
    ...x,
    fit: results[x.id],
    star: stars.has(x.id),
    expired: expired(x) || !!x.archived,
  })
  const tasks = (saved.tasks || [])
    .map((t) => {
      const b = find('bid', t.bid)
      if (b?.tenant !== board.id) return null
      return { ...t, status: b.status, updated: b.updated }
    })
    .filter(Boolean)
  const p = board.meta.profile
  const license = p.qualifications?.find((q) => /食品经营许可/.test(q.name))
  const {
    companyName,
    regions,
    categories,
    arrival,
    temperatureLog,
    registeredCapitalWan,
    contact,
    preference,
  } = p
  const { refrigeratedVehicles, chilled, warehouseAreaSqm } = p.resources || {}
  return {
    companies: companies(),
    company: board.company,
    profileSource: board.meta.source,
    profile: {
      companyName,
      regions,
      categories,
      arrival,
      temperatureLog,
      registeredCapitalWan,
      contact,
      preference,
      resources: { refrigeratedVehicles, chilled, warehouseAreaSqm },
      qualifications: p.qualifications?.map((q) => q.name),
      performanceCount: p.performances?.length,
      licenseExpiry: license?.expiryDate,
      canFillLicense:
        board.company !== 'business' ||
        !license?.expiryDate ||
        license.valid == null ||
        license.source === '手动补充',
    },
    source: batch?.id,
    at: batch?.at,
    nextRun: nextRun(),
    failed: !!batch?.failedAt,
    items: items
      .map(row)
      .filter((x) => !x.award && (!x.expired || x.star || tasks.some((t) => t.id === x.id))),
    awards: items.filter((x) => x.award).map(row),
    tasks,
  }
}

export const portfolioActions = new Set([
  'board',
  'star',
  'uploadNotice',
  'startBid',
  'saveProfile',
  'syncProfile',
  'noticeText',
  'uploadCompany',
  'library',
  'readDocument',
  'downloadDocument',
])
export function portfolioTenant(tenant, company) {
  check(
    companies().some((c) => c.id === company),
    '请选择有效的企业',
  )
  return tenantKey(tenant, company)
}
export async function portfolioRequest(tenant, body, enqueue) {
  const { action, company = 'yue', id } = body
  const key = portfolioTenant(tenant, company)
  if (action === 'library') return library(key)
  if (action === 'readDocument' || action === 'downloadDocument')
    return readFileEntry(key, id, action === 'downloadDocument')
  // Parse outside the database transaction and reload the board afterwards.
  const file =
    action === 'uploadCompany' || action === 'uploadNotice'
      ? await prepareFile(key, action === 'uploadCompany' ? 'company' : 'tender', body)
      : null
  if (action === 'uploadCompany') {
    atomic(() => saveFile(file))
    return { id: file.id, filename: file.filename, fields: file.fields, readable: !!file.text }
  }
  if (company === 'business' && (action === 'syncProfile' || !find('portfolio', key)))
    await syncBusiness(tenant)
  const board = boardFor(tenant, company)
  if (action === 'board' || action === 'syncProfile') return view(board)
  if (action === 'saveProfile') {
    const patch = patchSchema.safeParse(body.profile)
    check(patch.success, '请检查企业资料中的日期、数字、地区和品类')
    applyProfile(board, { ...board.patch, ...patch.data })
    return view(get('portfolio', key))
  }
  const items = visibleItems(board, pool())
  const item = items.find((x) => x.id === id)
  if (action === 'noticeText') {
    check(item && body.ref === item.ref, '文件已更新，请重新查看')
    return { markdown: get('notice', item.ref).markdown }
  }
  if (action === 'uploadNotice') {
    return atomic(() => {
      const markdown = file.text
      const title = file.filename.replace(/\.[^.]+$/, '')
      if (id) check(item?.partial, '该标讯已更新，请重新查看')
      if (item) check(markdown.includes(item.facts.title), '文件与所选项目名称不一致')
      const parsed = parseSource(
        { id: hash(markdown), title: item?.facts.title || title, markdown },
        'upload',
        key,
      )
      if (item) {
        check(parsed.facts.title === item.facts.title, '文件与所选项目名称不一致')
        parsed.id = item.id
        parsed.url = item.url
      }
      board.uploads = [parsed, ...board.uploads.filter((x) => x.id !== parsed.id)]
      saveFile(file, parsed)
      refreshCompany(board, pool()?.items || [])
      return { ...view(get('portfolio', key)), selected: parsed.id }
    })
  }
  check(item && !item.award, '标讯已更新，请重新查看')
  const tracked = find('tracking', key) || { id: key, stars: [], tasks: [] }
  if (action === 'star') {
    const stars = new Set(tracked.stars)
    if (body.star === true) stars.add(id)
    else stars.delete(id)
    put('tracking', { ...tracked, stars: [...stars] })
    return view(board)
  }
  check(action === 'startBid' && !item.partial, '请先补充完整招标文件')
  check(!item.archived && !expired(item), '该标讯已下架或截止')
  check(body.ref === item.ref, '文件已更新，请重新查看')
  const existing = tracked.tasks.find((t) => t.id === id && t.ref === item.ref)
  if (existing) return { bid: existing.bid }
  const title = item.facts.title
  const fit = (board.results || pool().results[company])[id]
  check(fit, '适配结果尚未就绪，请稍后再试')
  const bid = submit(
    key,
    {
      filename: title + '.md',
      markdown: get('notice', item.ref).markdown,
      analysisMode: 'both',
      key: hash([id, item.ref]),
      origin: { file: title, company: board.meta.profile.companyName, notice: id },
    },
    enqueue,
    4,
    null,
    { ...board.meta, fit },
  )
  put('tracking', { ...tracked, tasks: [{ id, ref: item.ref, title, bid: bid.id }, ...tracked.tasks] })
  return { bid: bid.id }
}
