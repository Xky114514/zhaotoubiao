// Allow only specific read operations. Never accept a URL from a browser.
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { protectedApi } from '../access.js'
import { ygpSearch, ygpDetail, ygpDownload } from '../sources.mjs'

const base = 'https://gd-food-tender.vercel.app/api/'

export function catalogPath(body) {
  const { action, id, query } = body || {}
  if (action === 'list') {
    const q = new URLSearchParams(query || '')
    const p = new URLSearchParams({
      q: (q.get('q') || '').slice(0, 150),
      days: String(Math.max(0, Math.min(366, parseInt(q.get('days')) || 0))),
      page: String(Math.max(1, parseInt(q.get('page')) || 1)),
    })
    return 'projects?' + p
  }
  if (typeof id !== 'string') return
  if (action === 'project' && /^[0-9a-f]{24}$/.test(id)) return 'projects/' + id
  if (!/^[0-9a-f]{64}$/.test(id)) return
  if (action === 'cached') return 'files/' + id + '/download'
  if (action === 'transfer') return 'on-demand/' + id
}

export async function collection(req, res) {
  const body = req.body || {}
  const action = body.action
  // 粤公平实时直连接口（稳定替代不可达的 Vercel 采集代理）
  if (action === 'ygpList' || action === 'ygpDetail' || action === 'ygpDownload') {
    try {
      if (action === 'ygpList') {
        const qs = new URLSearchParams(body.query || '')
        return res.json(
          await ygpSearch({
            q: body.q ?? qs.get('q') ?? '',
            days: body.days ?? qs.get('days') ?? 0,
            page: body.page ?? qs.get('page') ?? 1,
            city: body.city ?? qs.get('city') ?? '44',
            infoType: body.infoType ?? qs.get('infoType') ?? '不限',
          }),
        )
      }
      if (action === 'ygpDetail') return res.json(await ygpDetail(body.ref, !!body.refresh))
      const { buffer, fileName } = await ygpDownload(body)
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('Content-Type', 'application/octet-stream')
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`)
      return res.end(buffer)
    } catch (e) {
      if (!res.headersSent) return res.status(503).json({ error: e.message || '读取广东省平台失败，请重试' })
      return res.end()
    }
  }

  const path = catalogPath(body)
  if (!path) return res.status(400).json({ error: '采集库请求无效' })
  try {
    const r = await fetch(base + path, {
      method: action === 'transfer' ? 'POST' : 'GET',
      redirect: 'error',
      headers: { 'X-Collector': 'manual' },
      signal: AbortSignal.timeout(52000),
    })
    if (!r.ok) {
      const data = await r.json().catch(() => ({}))
      return res
        .status(r.status)
        .json({ error: typeof data.detail === 'string' ? data.detail.slice(0, 160) : '请在原站核对附件' })
    }
    if (['transfer', 'cached'].includes(action)) {
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('Content-Type', 'application/octet-stream')
      res.setHeader('Content-Disposition', 'attachment')
      await pipeline(Readable.fromWeb(r.body), res)
    } else res.json(await r.json())
  } catch {
    if (!res.headersSent) return res.status(503).json({ error: '读取采集库超时，请重试或从原站获取' })
    res.end()
  }
}
export default protectedApi(collection)
