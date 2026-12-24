import { related, find } from './store.js'
import { project } from './workflow.js'
import { ids } from './model.js'
import { composeTrace } from './trace-projection.js'
export { progressOf, taskStatus } from './trace-projection.js'

export function projectTrace(id, target) {
  const p = project(id)
  const job = find('bid', id)
  const records = (kind) =>
    related(kind, 'project', id, {
      compact: !target || kind === 'delivery' || kind === 'call',
      detail: target,
    }).reverse()
  const attempts = records('attempt')
  const calls = records('call')
  const events = records('event')
  const deliveries = records('delivery').map(({ body, records, ...d }) => d)
  const versions = new Map(records('version').map((v) => [v.id, v]))
  return composeTrace(
    { p, job, attempts, calls, events, deliveries, versions, ids, readCall: (key) => find('call', key) },
    target,
  )
}
