/**
 * 标研 · 招投标工作台本机服务（端口 4390）
 * 提供静态资源 + 三大实时招投标数据源 API（/api/gd、/api/collection、/api/search、/api/sources/health）
 */
import http from 'node:http'
import { readFileSync, existsSync, statSync } from 'node:fs'
import { extname, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  gdSearch,
  gdDetail,
  gdDownload,
  ygpSearch,
  ygpDetail,
  ygpDownload,
  qlmSearch,
  checkSourcesHealth,
} from './sources.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const distDir = resolve(here, 'dist')
const port = Number(process.env.WORKBENCH_PORT || 4390)

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.pdf': 'application/pdf',
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(data))
}

async function readJson(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 2 * 1024 * 1024) throw Error('请求体过大')
    chunks.push(chunk)
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  return raw ? JSON.parse(raw) : {}
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${port}`)
  try {
    // 1. 数据源健康探活
    if (url.pathname === '/api/sources/health' && req.method === 'GET') {
      return sendJson(res, 200, { checkedAt: new Date().toISOString(), sources: await checkSourcesHealth() })
    }

    // 2. 历史记录兼容接口
    if (url.pathname === '/api/history') {
      return sendJson(res, 200, { rows: [] })
    }

    // 3. 数据源 1：全国公共资源交易平台 (/api/gd)
    if (url.pathname === '/api/gd' && req.method === 'POST') {
      const body = await readJson(req)
      const forceLive = req.headers['x-bid-live'] === '1' || req.headers['x-bid-refresh'] === '1'
      // 附件下载
      if (body.ref && body.rowGuid && body.fileName) {
        const { buffer, fileName } = await gdDownload(body)
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        })
        return res.end(buffer)
      }
      // 公告详情
      if (body.noticeId && body.regionCode && body.stage && body.publishDate) {
        return sendJson(res, 200, await gdDetail(body, forceLive))
      }
      // 列表搜索
      return sendJson(res, 200, await gdSearch(body))
    }

    // 4. 数据源 2：广东省公共资源交易平台 · 粤公平 (/api/collection)
    if (url.pathname === '/api/collection' && req.method === 'POST') {
      const body = await readJson(req)
      const action = body.action || 'list'
      if (action === 'list' || action === 'ygpList') {
        const qs = new URLSearchParams(body.query || '')
        return sendJson(
          res,
          200,
          await ygpSearch({
            q: body.q ?? qs.get('q') ?? '',
            days: body.days ?? qs.get('days') ?? 0,
            page: body.page ?? qs.get('page') ?? 1,
            city: body.city ?? qs.get('city') ?? '44',
            infoType: body.infoType ?? qs.get('infoType') ?? '不限',
          }),
        )
      }
      if (action === 'detail' || action === 'ygpDetail') {
        return sendJson(res, 200, await ygpDetail(body.ref, !!body.refresh))
      }
      if (action === 'download' || action === 'ygpDownload') {
        const { buffer, fileName } = await ygpDownload(body)
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        })
        return res.end(buffer)
      }
      return sendJson(res, 400, { error: '不支持的粤公平请求动作' })
    }

    // 5. 数据源 3：千里马 MCP (/api/search)
    if (url.pathname === '/api/search' && req.method === 'POST') {
      const body = await readJson(req)
      return sendJson(res, 200, await qlmSearch(body))
    }

    // 6. 静态工作台资源
    const rel = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '')
    const filePath = resolve(distDir, rel)
    if (!filePath.startsWith(distDir) || !existsSync(filePath) || statSync(filePath).isDirectory()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      return res.end('Not found')
    }
    const ext = extname(filePath).toLowerCase()
    res.writeHead(200, { 'Content-Type': mime[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' })
    return res.end(readFileSync(filePath))
  } catch (e) {
    if (!res.headersSent) {
      return sendJson(res, 502, { detail: e.message || '数据源请求失败，请稍后重试', error: e.message || '请求失败' })
    }
    res.end()
  }
})

server.listen(port, '127.0.0.1', () => {
  console.log(`标研统一工作台 http://127.0.0.1:${port} (已挂载全国平台/粤公平/千里马实时数据源)`)
})
