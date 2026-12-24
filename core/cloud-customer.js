import { createHash, timingSafeEqual } from 'node:crypto'
import { status, submit, advanceBid, retry } from './bids.js'
import { find, get, put } from './store.js'

export function customerTenant(header, expected = process.env.BID_CUSTOMER_SHA256) {
  const token = header?.match(/^Bearer (\S+)$/i)?.[1]
  if (!token || !/^[a-f0-9]{64}$/.test(expected || '')) return null
  const digest = createHash('sha256').update(token).digest()
  return timingSafeEqual(digest, Buffer.from(expected, 'hex')) ? 'api:customer' : null
}
function deny(status, message) {
  throw Object.assign(Error(message), { status })
}
export async function customerRequest(tenant, body = {}) {
  if (!tenant) deny(401, '请填写客户访问凭证')
  const { action, id, version } = body
  let bid
  if (action === 'submit') {
    try {
      bid = submit(tenant, body, null)
    } catch (e) {
      if (e.status === 409) deny(409, '请求键已用于其他文件')
      deny(400, '请上传含有效正文的 UTF-8 Markdown 文件（最多 100 万字符）')
    }
  } else {
    if (typeof id !== 'string' || !['status', 'retry', 'download'].includes(action))
      deny(400, '无效的任务请求')
    bid = find('bid', id)
    if (!bid || bid.tenant !== tenant) deny(404, '任务不存在')
    if (action === 'status') {
      const changed = body.advance === true && ['queued', 'running'].includes(bid.status)
      if (changed) bid = await advanceBid(bid)
      return { value: status(bid), changed }
    }
    if (action === 'retry') bid = retry(id, false, null)
  }
  let value
  if (action === 'download') {
    if (bid.status !== 'done' || !bid.delivery) deny(409, '暂无可交付的文件')
    const d = get('delivery', bid.delivery)
    if (version !== d.version) deny(409, '版本已更新，请刷新任务')
    value = Buffer.from(d.body, 'base64')
  } else value = status(bid)
  put('audit', { who: tenant, action, target: bid.id, allowed: true }, true)
  return { value, changed: true }
}
