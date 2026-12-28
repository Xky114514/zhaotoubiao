import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
Object.assign(process.env, {
  BID_DB: ':memory:',
  BID_IGNORE_ENV: '1',
  ANTHROPIC_AUTH_TOKEN: '',
  OPENAI_API_KEY: '',
  BID_ENABLE_LANGFUSE: 'false',
})
const { scoped } = await import('../core/store.js')
const { customerTenant, customerRequest } = await import('../core/cloud-customer.js')
test('客户上传、隔离、跨请求恢复和目录直出', async () => {
  const hash = createHash('sha256').update('test').digest('hex')
  assert.equal(customerTenant('Bearer invalid', hash), null)
  const tenant = customerTenant('Bearer test', hash)
  let docs = {}
  async function request(data, who = tenant) {
    const result = await scoped(docs, () => customerRequest(who, data))
    docs = JSON.parse(JSON.stringify(docs))
    return result.value
  }
  const input = {
    action: 'submit',
    filename: 'test.md',
    key: 'request-1',
    markdown: readFileSync(new URL('../samples/maintenance.md', import.meta.url), 'utf8'),
  }
  const { id } = await request(input)
  assert.equal((await request(input)).id, id)
  await assert.rejects(request({ action: 'status', id }, 'other'), /任务不存在/)
  assert.equal((await request({ action: 'status', id })).status, 'queued')
  let state
  for (let i = 0; i < 100; i++) {
    state = await request({ action: 'status', id, advance: true })
    if (!['queued', 'running'].includes(state.status)) break
  }
  assert.equal(state.status, 'confirm')
  const { lot, revision } = state.packs[0]
  assert.equal((await request({ action: 'analysis', id, lot })).nodes, null)
  await request({ action: 'confirm', id, lot, revision })
  for (let i = 0; i < 10; i++) {
    state = await request({ action: 'status', id, advance: true })
    if (state.status === 'done') break
  }
  assert.equal(state.status, 'done')
  const detail = await request({ action: 'analysis', id, lot })
  assert.equal(detail.review, null)
  assert.equal(detail.nodes.length, 3)
  assert.ok(detail.draft.requirements.length)
  assert.deepEqual(await request({ action: 'status', id }), state)
  await assert.rejects(request({ action: 'download', id }), /无效的任务请求/)
})
