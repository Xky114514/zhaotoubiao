import { readFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
process.env.BID_DB = ':memory:'
const online = process.argv.includes('--gateway')
process.env.BID_ENABLE_LANGFUSE = 'false'
if (!online) {
  process.env.BID_IGNORE_ENV = '1'
  delete process.env.ANTHROPIC_AUTH_TOKEN
  delete process.env.OPENAI_API_KEY
}
const { customerRequest } = await import('../core/cloud-customer.js')
const { submit, status, wake } = await import('../core/bids.js')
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
if (task.status === 'confirm') {
  const { lot, revision } = task.packs[0]
  await customerRequest('synthetic', { action: 'generateOutline', id: b.id, lot, revision }, wake)
  do {
    await wait(100)
    task = get('bid', b.id)
  } while (['queued', 'running'].includes(task.status))
}
const p = view(task.id)
const report = {
  ...status(task),
  simulatedConfirmation: true,
  result: p.results,
  rounds: task.packs[0]?.rounds || 0,
  error: task.error,
  usage: totals(list('call')),
  roles: list('call').map((c) => c.role),
}
console.log(JSON.stringify(report, null, 2))
if (
  task.status !== 'done' ||
  !report.result.outline?.nodes?.length ||
  report.roles.some((role) => ['a4', 'audit'].includes(role))
)
  process.exitCode = 2
