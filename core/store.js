import { flush } from './langfuse.js'
import { createRequire } from 'node:module'
import { AsyncLocalStorage } from 'node:async_hooks'
const cloud = new AsyncLocalStorage()
export const scoped = (docs, fn) => cloud.run(docs, fn)
import { fileURLToPath } from 'node:url'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { check, uid } from './source.js'

const path = process.env.BID_DB || fileURLToPath(new URL('../.local/studio.sqlite', import.meta.url))
let db
if (!process.env.VERCEL) {
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite')
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  db = new DatabaseSync(path)
  db.exec(
    'PRAGMA busy_timeout=6000; PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS docs (kind TEXT NOT NULL,id TEXT NOT NULL,updated TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(kind,id)); CREATE INDEX IF NOT EXISTS docs_recent ON docs(kind,updated DESC)',
  )
}
// Created on first use for existing databases as well as fresh installations.
export function migrate() {
  if (!db) return
  db.exec(
    "CREATE INDEX IF NOT EXISTS docs_project ON docs(kind,json_extract(data,'$.project'),updated DESC); CREATE INDEX IF NOT EXISTS docs_run ON docs(kind,json_extract(data,'$.run'),updated DESC);",
  )
}
migrate()
// Keep large payloads in SQLite while polling. Only a requested detail row
// needs the original request, prompt or model response.
const traceColumns = {
  delivery: "json_remove(data,'$.body','$.records')",
  version: "json_remove(data,'$.input','$.config','$.calls')",
  attempt: "json_remove(data,'$.cache','$.pending.config')",
  call: "json_remove(data,'$.rawResponse','$.request','$.system','$.template','$.prompt','$.input.sections','$.input.chapters','$.input.requirements','$.input.previous','$.input.related')",
}
export function related(kind, key, id, { compact = false, detail = null } = {}) {
  check(['project', 'run'].includes(key), '无效的关联字段')
  if (cloud.getStore()) return list(kind).filter((v) => v[key] === id)
  const column = compact && Object.hasOwn(traceColumns, kind) ? traceColumns[kind] : null
  return db
    .prepare(
      (column ? 'SELECT CASE WHEN id=? THEN data ELSE ' + column + ' END AS data' : 'SELECT data') +
        " FROM docs WHERE kind=? AND json_extract(data,'$." +
        key +
        "')=? ORDER BY updated DESC,rowid DESC",
    )
    .all(...(column ? [detail, kind, id] : [kind, id]))
    .map((row) => JSON.parse(row.data))
}
export function find(kind, id) {
  if (cloud.getStore()) return structuredClone(cloud.getStore()[kind + '/' + id])
  const row = db.prepare('SELECT data FROM docs WHERE kind=? and id=?').get(kind, id)
  return row && JSON.parse(row.data)
}
export function get(kind, id) {
  const data = find(kind, id)
  check(data, '记录不存在：' + kind + '/' + id)
  return data
}
export function list(kind) {
  if (cloud.getStore())
    return Object.entries(cloud.getStore())
      .filter(([k]) => k.startsWith(kind + '/'))
      .map(([, v]) => structuredClone(v))
      .sort((a, b) => b.updated.localeCompare(a.updated))
  return db
    .prepare('SELECT data FROM docs WHERE kind=? ORDER BY updated DESC,rowid DESC')
    .all(kind)
    .map((row) => JSON.parse(row.data))
}
export function overviewCalls() {
  if (cloud.getStore()) return list('call')
  return db
    .prepare(
      'SELECT json_remove(' +
        traceColumns.call +
        ",'$.parsed','$.input.index','$.input.nodes') AS data FROM docs WHERE kind='call' ORDER BY updated DESC,rowid DESC",
    )
    .all()
    .map((row) => JSON.parse(row.data))
}
export function put(kind, record, insert = false) {
  const data = { ...record, id: record.id || uid(), updated: new Date().toISOString() }
  if (cloud.getStore()) {
    const key = kind + '/' + data.id
    check(!insert || !cloud.getStore()[key], '记录已存在')
    cloud.getStore()[key] = structuredClone(data)
    return data
  }
  db.prepare(
    'INSERT INTO docs(kind,id,updated,data) VALUES(?,?,?,?)' +
      (insert ? '' : ' ON CONFLICT(kind,id) DO UPDATE SET updated=excluded.updated,data=excluded.data'),
  ).run(kind, data.id, data.updated, JSON.stringify(data))
  return data
}
export function atomic(fn) {
  if (cloud.getStore()) {
    const records = cloud.getStore(),
      snapshot = { ...records }
    try {
      return fn()
    } catch (e) {
      for (const k in records) delete records[k]
      Object.assign(records, snapshot)
      throw e
    }
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}
export function message(e) {
  if (e.issues)
    return e.issues
      .map((x) => x.path.join('.') + ' ' + x.message)
      .slice(0, 4)
      .join('，')
  return String(e.message || e)
    .replace(/(ah-|sk-)[a-zA-Z0-9_-]{10,}/g, '[已隐藏]')
    .slice(0, 1500)
}
export function live(pid) {
  if (!Number.isInteger(pid)) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
export function startTask(kind, fn) {
  const task = put(
    'task',
    { kind, status: 'running', pid: process.pid, started: new Date().toISOString() },
    true,
  )
  setImmediate(async () => {
    try {
      const output = await fn()
      await flush()
      put('task', { ...task, status: 'done', resultId: output.id })
    } catch (e) {
      put('task', { ...task, status: 'failed', error: message(e) })
    }
  })
  return task
}
