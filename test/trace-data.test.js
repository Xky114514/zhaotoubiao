import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildRuns, tokenCount } from '../web/trace-data.js'

const start = '2026-12-24T06:00:00.000Z'
const at = (ms) => new Date(Date.parse(start) + ms).toISOString()
const call = {
  run: 'second',
  stage: 'write',
  provider: 'anthropic',
  status: 'done',
  started: at(100),
  ms: 2000,
  tokens: { input: 20, output: 10, cache: 5, total: 35 },
}
test('按开始时间排列并行调用，分批汇总，缓存不重复累计', () => {
  const [latest, first] = buildRuns(
    {
      attempts: [],
      deliveries: [],
      calls: [
        {
          ...call,
          id: 'fast',
          started: at(500),
          ms: 500,
          tokens: { input: 10, output: 2, cache: 3, total: 12 },
        },
        { ...call, id: 'slow', input: { node: { title: '应急方案' } } },
        { ...call, id: 'old', run: 'first', started: at(-10000) },
      ],
    },
    {},
  )
  assert.equal(latest.ms, 2000)
  assert.equal(latest.total, 47)
  assert.equal(first.total, 35)
  assert.equal(latest.rows[0].title, '应急方案')
  assert.deepEqual(
    latest.rows.map((x) => x.id),
    ['slow', 'fast'],
  )
})
test('区分程序、失败重试和未返回用量，保留历史交付', () => {
  const [r] = buildRuns(
    {
      calls: [
        { ...call, id: 'retry', retry: 1 },
        {
          ...call,
          id: 'failed',
          started: at(50),
          status: 'failed',
          error: '连接中断',
          tokens: { total: 0 },
          attempt: 'w',
        },
        { run: 'second', id: 'rule', provider: 'offline', started: at(10) },
      ],
      attempts: [
        {
          id: 'w',
          stage: 'write',
          run: 'second',
          started: start,
          programs: [{ id: 'check', started: at(30), ms: 5, status: 'done' }],
          errors: [{ message: '连接中断', at: at(60) }],
        },
      ],
      events: [{ id: 'file', run: 'second', updated: start, type: '受理文件', sections: 2 }],
      deliveries: [{ id: 'word', run: 'second', updated: at(3000), chapters: [], version: 1 }],
    },
    { sections: [] },
  )
  assert.equal(r.models, 2)
  assert.equal(r.programs, 4)
  assert.equal(r.failed, 1)
  assert.equal(r.missing, 1)
  assert.equal(r.total, 35)
  assert.equal(tokenCount(r.rows.find((c) => c.id === 'failed')), null)
  assert.equal(tokenCount(r.rows[0]), 0)
  assert.equal(r.rows.at(-1).delivery, 'word')
  assert.equal(r.rows.at(-1).ms, undefined)
})
