import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { gunzipSync } from 'node:zlib'
import { configurationError, langfuseSettings } from '../core/langfuse-settings.js'

test('Langfuse 接受粘贴的配置行，拦截占位符、错误密钥类型和无效服务地址', () => {
  const settings = langfuseSettings({
    LANGFUSE_BASE_URL: ' "https://cloud.langfuse.com/" ',
    LANGFUSE_PUBLIC_KEY: 'LANGFUSE_PUBLIC_KEY="pk-lf-localtest" ',
    LANGFUSE_SECRET_KEY: " 'sk-lf-localtest' ",
  })
  assert.equal(configurationError(settings), null)
  assert.equal(settings.baseUrl, 'https://cloud.langfuse.com')
  assert.equal(configurationError({ ...settings, publicKey: '...' }), 'invalid_keys')
  assert.equal(configurationError({ ...settings, publicKey: settings.secretKey }), 'invalid_keys')
  assert.equal(configurationError({ ...settings, secretKey: 'sk-lf-…' }), 'invalid_keys')
  assert.equal(configurationError({ ...settings, baseUrl: 'https://example.org/?token=1' }), 'invalid_url')
  assert.equal(configurationError({ ...settings, secretKey: '' }), 'missing')
})

test('Langfuse 原生 SDK 经本地模拟服务发送追踪、数据集与测评结果，默认隐藏正文', async (t) => {
  const requests = [],
    items = []
  let dataset = null,
    authorized = false
  const server = createServer(async (req, res) => {
    const buffers = []
    for await (const part of req) buffers.push(part)
    const raw = Buffer.concat(buffers)
    const body = (req.headers['content-encoding'] === 'gzip' ? gunzipSync(raw) : raw).toString('utf8')
    const path = new URL(req.url, 'http://localhost').pathname
    requests.push({ path, body, method: req.method })
    res.setHeader('Content-Type', 'application/json')
    const reply = (data) => res.end(JSON.stringify(data))
    if (path.includes('/datasets') && req.method === 'POST') {
      dataset = { ...JSON.parse(body), id: 'dataset-test', projectId: 'test' }
      return reply(dataset)
    }
    if (path.includes('/datasets/')) {
      if (!dataset) {
        res.statusCode = 404
        return reply({ message: 'not found' })
      }
      return reply(dataset)
    }
    if (path.endsWith('/dataset-items')) {
      if (req.method === 'GET') return reply({ data: items, meta: { totalPages: 1 } })
      const item = {
        ...JSON.parse(body),
        id: 'item-' + items.length,
        datasetId: 'dataset-test',
        status: 'ACTIVE',
        createdAt: new Date().toISOString(),
      }
      items.push(item)
      return reply(item)
    }
    if (path.endsWith('/projects')) {
      if (authorized) return reply({ data: [{ id: 'test' }] })
      res.statusCode = 401
      return reply({ message: 'Invalid credentials' })
    }
    if (path.includes('ingestion')) return reply({ successes: [], errors: [] })
    return reply({})
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  Object.assign(process.env, {
    BID_IGNORE_ENV: '1',
    BID_ENABLE_LANGFUSE: 'true',
    BID_DB: ':memory:',
    LANGFUSE_BASE_URL: 'http://127.0.0.1:' + server.address().port,
    LANGFUSE_PUBLIC_KEY: 'pk-lf-localtest',
    LANGFUSE_SECRET_KEY: 'sk-lf-localtest',
    LANGFUSE_CAPTURE_CONTENT: 'false',
  })
  const { evaluate } = await import('../core/eval.js')
  const { langfuseStatus, chain, generation, flush } = await import('../core/langfuse.js')
  const { route } = await import('../api/entry.js')
  const meta = await route('GET', '/api/meta')
  assert.deepEqual(meta.langfuse, { enabled: false, status: 'unauthorized', url: null })
  await assert.rejects(evaluate({ stage: 'outline', langfuse: true }), /unauthorized/)
  const local = await evaluate({ stage: 'outline' })
  await flush()
  assert.equal(local.failures, 0)
  assert.deepEqual(
    requests.map((r) => r.path),
    ['/api/public/projects'],
  )
  authorized = true
  assert.deepEqual(await langfuseStatus(true), {
    enabled: true,
    status: 'connected',
    url: process.env.LANGFUSE_BASE_URL + '/project/test',
  })
  const result = await evaluate({ stage: 'outline', langfuse: true })
  assert.equal(result.failures, 0)
  assert.equal(items.length, 2)
  assert.ok(result.remote.experimentId)
  assert.ok(
    requests.some((r) => r.path.includes('traces')),
    requests.map((r) => r.path).join(','),
  )
  assert.ok(requests.some((r) => r.path.includes('ingestion') || r.path.includes('score')))
  assert.ok(requests.some((r) => r.path.includes('traces') && r.body.includes('bid.outline')))
  const config = { model: 'demo', promptVersion: 'demo-v1', provider: 'mock', system: 'private-system' }
  const trace = await chain('review', 'verification', config, async () => {
    const response = await generation('review.test', config, { text: 'private-input' }, async () => ({
      output: { text: 'private-output' },
      usage: { input_tokens: 21, output_tokens: 11 },
    }))
    return { output: response.output, calls: [{}] }
  })
  await flush()
  const spans = requests
    .filter((r) => r.path.includes('traces'))
    .flatMap((r) => JSON.parse(r.body).resourceSpans)
    .flatMap((r) => r.scopeSpans)
    .flatMap((s) => s.spans)
  const agent = spans.find((s) => s.name === 'bid.review')
  const child = spans.find((s) => s.name === 'review.test')
  assert.equal(agent.traceId, trace.traceId)
  assert.equal(child.traceId, agent.traceId)
  assert.equal(child.parentSpanId, agent.spanId)
  const usage = child.attributes.find((a) => a.key === 'langfuse.observation.usage_details')
  assert.deepEqual(JSON.parse(usage.value.stringValue), { input: 21, output: 11 })
  assert.doesNotMatch(JSON.stringify(requests), /private-(input|output|system)/)
  assert.ok(!JSON.stringify(requests).includes('青禾实验学校'))
})
