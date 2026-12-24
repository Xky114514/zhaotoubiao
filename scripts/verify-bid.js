import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
process.env.BID_DB = ':memory:'
const online = process.argv.includes('--gateway')
process.env.BID_ENABLE_LANGFUSE = 'false'
if (!online) {
  process.env.BID_IGNORE_ENV = '1'
  delete process.env.ANTHROPIC_AUTH_TOKEN
}
const { submit, status } = await import('../core/bids.js')
const { get, list } = await import('../core/store.js')
const { totals } = await import('../core/ledger.js')
const { view } = await import('../core/workflow.js')
const b = submit('synthetic', {
  key: 'demo-maintenance',
  filename: '图书馆运维.md',
  markdown: readFileSync('samples/maintenance.md', 'utf8'),
})
let task
do {
  await wait(200)
  task = get('bid', b.id)
} while (['queued', 'running'].includes(task.status))
const p = view(task.id)
const report = {
  ...status(task),
  rounds: task.rounds,
  error: task.error,
  usage: totals(list('call')),
  issues: p.results.assess?.issues || p.results.review?.issues,
}
console.log(JSON.stringify(report, null, 2))
if (task.delivery) {
  const folder = online ? '.local' : 'examples'
  mkdirSync(folder, { recursive: true })
  writeFileSync(folder + '/图书馆运维初稿.docx', Buffer.from(get('delivery', task.delivery).body, 'base64'))
} else process.exitCode = 2
