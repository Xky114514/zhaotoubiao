import { composeTrace } from '../core/trace-projection.js'
import { api, stages } from './common'

// A previously started local service may already be serving the new static
// bundle. Reuse its authenticated full trace until that service is upgraded.
export async function legacyTrace(p) {
  const base = 'projects/' + p.id
  const raw = await api(base + '/trace')
  if (
    p.status === 'running' ||
    raw.job?.status === 'running' ||
    raw.attempts.some((a) => a.completed && !p.history.some((v) => v.id === a.completed))
  )
    p = await api(base)
  const versions = new Map(
    p.history.map((v) => [
      v.id,
      { ...v, output: p.active[v.stage] === v.id ? p.results[v.stage] : undefined },
    ]),
  )
  for (const e of raw.events) {
    const v = versions.get(e.version)
    if (e.type === '评审退回' && v && !v.output) v.output = { passed: false }
  }
  const records = {
    p,
    versions,
    ids: stages,
    attempts: raw.attempts.slice().reverse(),
    calls: raw.calls,
    events: raw.events.slice().reverse(),
    deliveries: raw.deliveries.slice().reverse(),
    job: raw.job,
    readCall: (id) => raw.calls.find((c) => c.id === id),
  }
  return {
    ...composeTrace(records),
    records: raw.records,
    async loadNode(n) {
      if (n.version && versions.has(n.version) && (n.kind === 'agent' || n.kind === 'decision')) {
        const v = await api('versions/' + n.version)
        versions.set(v.id, v)
      }
      return composeTrace(records, n.id)
    },
  }
}
