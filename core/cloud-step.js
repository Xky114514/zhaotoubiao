import { isDeepStrictEqual } from 'node:util'
import { uid } from './source.js'
import { put, scoped } from './store.js'
import { interruptAnalysis } from './analysis.js'

const conflict = () => Object.assign(Error('当前步骤正在保存，请稍后重试'), { status: 409 })

// Reserve the job before the first paid call. A second poll can still read the last checkpoint.
export async function workspaceStep({ read, save, resource, tenant, body = {}, execute }) {
  const { docs, etag } = await read()
  const id = resource === 'customer' ? body.id : resource.match(/^tasks\/([^/]+)\/advance$/)?.[1]
  const job = docs[(tenant ? 'bid/' : 'task/') + id]
  const owned = job && (!tenant || job.tenant === tenant)
  const leaseKey = 'lease/' + id
  const lease = owned && docs[leaseKey]
  const advancing =
    owned &&
    (tenant
      ? body.action === 'status' && body.advance === true && ['queued', 'running'].includes(job.status)
      : job.advance)
  const mutation = tenant && !['analysis', 'source', 'export', 'status'].includes(body.action)
  let tag = etag
  if (lease && lease.expires > Date.now()) {
    if (mutation && body.action !== 'pause') throw conflict()
    if (advancing)
      return scoped(docs, () =>
        tenant ? execute({ ...body, advance: false }, true).then((r) => r.value) : job,
      )
  }
  if (owned && tenant && body.action === 'resume' && job.paused && lease) delete docs[leaseKey]
  if (advancing && lease) {
    // An interrupted provider request may have succeeded. Never automatically bill it again.
    delete docs[leaseKey]
    const value = await scoped(docs, async () => {
      if (tenant) {
        if (job.engine === 4) interruptAnalysis(job)
        else put('bid', { ...job, status: 'failed', error: '外部调用结果未知' })
        return (await execute({ ...body, advance: false }, true)).value
      }
      return put('task', {
        ...job,
        status: 'failed',
        advance: false,
        error: '执行超时，外部调用结果未知，请检查后再试',
      })
    })
    await save(docs, tag)
    return value
  }
  if (advancing) {
    docs[leaseKey] = { owner: uid(), expires: Date.now() + 310000 }
    tag = (await save(docs, tag)).etag
  }
  const before = { ...docs }
  const { value, changed } = await scoped(docs, () => execute(body, !!etag))
  if (!changed && !advancing && etag) return value
  if (advancing) delete docs[leaseKey]
  const dirty = Object.keys({ ...before, ...docs }).filter((k) => before[k] !== docs[k])
  let next = docs
  for (let i = 0; ; i++) {
    try {
      await save(next, tag)
      return value
    } catch (e) {
      if (i >= 4 || e.name !== 'BlobPreconditionFailedError' || !advancing) throw e
      const latest = await read()
      // Another instance can accept a pause while the provider is answering.
      // Preserve the finished batch, but never schedule its successor.
      const bidKey = 'bid/' + id,
        projectKey = 'project/' + id
      const paused =
        tenant &&
        latest.docs[bidKey]?.paused &&
        latest.docs[bidKey].run === job.run &&
        latest.docs[leaseKey]?.owner === before[leaseKey]?.owner
      if (
        dirty.some(
          (k) =>
            !(paused && [bidKey, projectKey].includes(k)) && !isDeepStrictEqual(latest.docs[k], before[k]),
        )
      )
        throw conflict()
      if (paused && ['running', 'queued'].includes(docs[bidKey].status)) {
        Object.assign(docs[bidKey], { paused: true, status: 'paused' })
        docs[projectKey].status = 'paused'
        Object.assign(value, { paused: true, status: 'paused' })
      }
      next = latest.docs
      tag = latest.etag
      for (const k of dirty)
        if (k in docs) next[k] = docs[k]
        else delete next[k]
    }
  }
}
