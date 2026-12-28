import test from 'node:test'
import assert from 'node:assert/strict'

Object.assign(process.env, {
  BID_DB: ':memory:',
  BID_IGNORE_ENV: '1',
  ANTHROPIC_AUTH_TOKEN: 'primary',
  ANTHROPIC_FALLBACK_TOKEN: 'secondary',
  OPENAI_API_KEY: '',
  OPENAI_FALLBACK_API_KEY: '',
})
const { generate } = await import('../core/model.js')
const { within, recordCall, callsFor } = await import('../core/ledger.js')
const c = { provider: 'anthropic', model: 'test', system: 'system', engine: 4 }
const call = (run, policy = {}) =>
  within({ run, policy }, () =>
    recordCall('analyze', 'test', c, {}, (observe) => generate(c, {}, 20, observe)),
  )
const ok = () => Response.json({ content: [{ type: 'text', text: '{"ok":true}' }] })

test('timeout changes credentials, preserves payload and records both attempts', async (t) => {
  const requests = []
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    requests.push(options)
    if (requests.length === 1) throw new DOMException('deadline', 'TimeoutError')
    return ok()
  })
  assert.equal((await call('success')).output.ok, true)
  await generate(c, {})
  assert.deepEqual(
    requests.map((r) => r.headers.Authorization),
    ['Bearer primary', 'Bearer secondary', 'Bearer secondary'],
  )
  assert.equal(requests[0].body, requests[1].body)
  const rows = callsFor('success')
  assert.deepEqual(rows.map((r) => r.status).sort(), ['done', 'failed'])
  assert.doesNotMatch(JSON.stringify(rows), /primary|secondary/)
})

test('same-origin OpenAI shares failover on body timeout', async (t) => {
  const keys = []
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    keys.push(options.headers.Authorization)
    if (keys.length === 1)
      return {
        text: async () => {
          throw new DOMException('deadline', 'TimeoutError')
        },
      }
    return Response.json({ choices: [{ message: { content: '{}' } }] })
  })
  await generate({ ...c, provider: 'openai' }, {})
  assert.equal(new Set(keys).size, 2)
})

test('timeouts respect call limits and stop after both keys', async (t) => {
  const mock = t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 504 }))
  await assert.rejects(call('limited', { maxCalls: 1 }), /达到调用上限/)
  assert.equal(mock.mock.callCount(), 1)
  await assert.rejects(call('both', { retries: 3 }), /超时/)
  assert.equal(mock.mock.callCount(), 3)
})

test('caller cancellation and authentication errors never rotate keys', async (t) => {
  const controller = new AbortController()
  const mock = t.mock.method(globalThis, 'fetch', async () => {
    if (controller.signal.aborted) return new Response('', { status: 401 })
    controller.abort()
    throw new DOMException('deadline', 'TimeoutError')
  })
  await assert.rejects(generate(c, {}, 20, undefined, controller.signal), { name: 'AbortError' })
  await assert.rejects(generate(c, {}), /401/)
  assert.equal(mock.mock.callCount(), 2)
})
