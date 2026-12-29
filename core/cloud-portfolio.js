import { randomBytes, createHash } from 'node:crypto'
import { gzipSync, gunzipSync } from 'node:zlib'
import { get, put, list, del } from '@vercel/blob'
import { workspaceStep } from './cloud-step.js'
import { customerRequest } from './cloud-customer.js'
import { collect, nextRun, portfolioActions, portfolioRequest, portfolioTenant } from './recommendations.js'
import { check } from './source.js'
import { find } from './store.js'

const root = 'recommendation-v1/' + process.env.VERCEL_ENV + '/'
const boards = root + 'boards/'
const access = 'private'
const partSize = 3500000

function workspace(key) {
  return {
    async read() {
      const stored = await get(key, { access, useCache: false })
      if (!stored) return { docs: {} }
      const bytes = await new Response(stored.stream).arrayBuffer()
      return { docs: JSON.parse(gunzipSync(Buffer.from(bytes)).toString()), etag: stored.blob.etag }
    },
    save(docs, etag) {
      return put(key, gzipSync(JSON.stringify(docs)), {
        access,
        addRandomSuffix: false,
        contentType: 'application/gzip',
        ...(etag ? { ifMatch: etag } : {}),
      })
    },
  }
}

async function refresh() {
  const previous = find('recommendations', 'demo')
  if (previous && nextRun(previous.at) > Date.now()) return false
  await collect()
  return true
}

export async function daily() {
  let cursor
  let count = 0
  do {
    const batch = await list({ prefix: boards, cursor, limit: 10 })
    for (const blob of batch.blobs) {
      try {
        await workspaceStep({
          ...workspace(blob.pathname),
          resource: 'daily',
          execute: async () => ({ changed: await refresh() }),
        })
        count++
      } catch (e) {
        // A concurrent change wins. The next board request also checks the daily timestamp.
        if (e.name !== 'BlobPreconditionFailedError') throw e
      }
    }
    cursor = batch.cursor
  } while (cursor)
  const cutoff = Date.now() - 86400000
  do {
    const batch = await list({ prefix: root + 'parts/', cursor })
    const old = batch.blobs.filter((x) => new Date(x.uploadedAt).getTime() < cutoff).map((x) => x.pathname)
    if (old.length) await del(old)
    cursor = batch.cursor
  } while (cursor)
  return { count }
}

// Keep the original 10 MB file limit without exceeding the serverless request limit.
async function transfer(owner, body) {
  const { upload, index, parts, content } = body
  check(typeof upload === 'string' && /^[a-f0-9-]{36}$/.test(upload), '无效上传编号')
  const prefix = root + 'parts/' + owner + '/' + upload + '-'
  if (body.action === 'filePart') {
    check(
      Number.isInteger(index) &&
        index >= 0 &&
        index < 4 &&
        typeof content === 'string' &&
        content.length <= partSize,
      '文件分段无效',
    )
    await put(prefix + index + '.bin', content, {
      access,
      addRandomSuffix: false,
      contentType: 'application/octet-stream',
    })
    return
  }
  check(
    ['uploadCompany', 'uploadNotice'].includes(body.action) &&
      Number.isInteger(parts) &&
      parts > 0 &&
      parts <= 4,
    '文件分段无效',
  )
  const paths = Array.from({ length: parts }, (_, i) => prefix + i + '.bin')
  const strings = await Promise.all(
    paths.map(async (path) => {
      const file = await get(path, { access, useCache: false })
      check(file, '请重新上传文件')
      return new Response(file.stream).text()
    }),
  )
  body.content = strings.join('')
  await del(paths)
}

export async function cloudPortfolio(req, res) {
  const { body } = req
  const sid =
    req.headers.cookie?.match(/(?:^|;\s*)__Host-bid-v1=([0-9a-f]{64})(?:;|$)/)?.[1] ||
    randomBytes(32).toString('hex')
  res.setHeader(
    'Set-Cookie',
    '__Host-bid-v1=' + sid + '; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=2592000',
  )
  const owner = createHash('sha256').update(sid).digest('hex')
  const tenant = 'web:' + owner
  const company = portfolioTenant(tenant, body.company || 'yue')
  if (body.upload || body.action === 'filePart') {
    await transfer(owner, body)
    if (body.action === 'filePart') return { ok: true }
  }
  return workspaceStep({
    ...workspace(boards + owner + '.json.gz'),
    resource: 'customer',
    tenant: company,
    body,
    async execute(input) {
      if (!portfolioActions.has(input.action)) {
        check(input.action !== 'submit', '请先解析文件再启动做标')
        return customerRequest(company, input)
      }
      const fresh = await refresh()
      const value = await portfolioRequest(tenant, input, null)
      if (input.action === 'downloadDocument') {
        const start = (input.index || 0) * partSize
        check(Number.isInteger(start) && start >= 0 && start < value.content.length, '无效的下载请求')
        value.more = start + partSize < value.content.length
        value.content = value.content.slice(start, start + partSize)
      }
      return {
        value,
        changed:
          fresh ||
          !['board', 'noticeText', 'readDocument', 'downloadDocument', 'library'].includes(input.action),
      }
    },
  })
}
