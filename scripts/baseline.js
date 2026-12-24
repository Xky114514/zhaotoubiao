// Only synthetic fixtures and isolated SQLite. No external calls.
import { writeFileSync, mkdirSync } from 'node:fs'
process.env.BID_DB = ':memory:'
process.env.BID_IGNORE_ENV = '1'
process.env.BID_ENABLE_LANGFUSE = 'false'
const { evaluate, datasets, seed } = await import('../core/eval.js')
const { ids } = await import('../core/model.js')
await seed()
const fixed = datasets()
  .filter((x) => x.builtin)
  .map((x) => x.id)
const reports = []
for (const stage of [...ids, 'e2e']) {
  const r = await evaluate({ stage, datasets: fixed })
  const { cases, ...summary } = r
  reports.push({ ...summary, cases: cases.map(({ results, ...c }) => c) })
  console.log(
    stage,
    'score',
    r.score,
    'errors',
    r.failures,
    'trace',
    cases.filter((c) => c.traceComplete).length,
    '/',
    fixed.length,
  )
  if (r.failures) process.exitCode = 2
}
mkdirSync('examples', { recursive: true })
writeFileSync('examples/offline-baseline.json', JSON.stringify(reports, null, 2) + '\n')
