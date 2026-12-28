import { activeRelease, policy, policySchema, overview } from './bids.js'
import { within, totals, now, recordCall } from './ledger.js'
import { list, put, find, overviewCalls } from './store.js'
import { uid, check } from './source.js'
import { generate, configFor } from './model.js'

export function summary() {
  const calls = overviewCalls()
  return {
    rows: overview(calls),
    usage: Object.fromEntries(
      ['production', 'manual', 'debug', 'eval'].map((m) => [m, totals(calls.filter((c) => c.mode === m))]),
    ),
  }
}

export function settings(role) {
  return {
    role,
    policy: policy(),
    release: activeRelease(),
    releases: list('release'),
    audit: role === 'admin' ? list('audit').slice(0, 100) : [],
  }
}

export const saveSettings = (body) => put('settings', { ...policySchema.parse(body), id: 'policy' })
export const probe = async (body) => {
  const config = configFor('analyze', body)
  check(config.provider !== 'offline', '请选择网关模型')
  const data = { sections: [{ id: 'S001', raw: '设备须在两小时内送达。' }] }
  const start = Date.now()
  await within({ mode: 'debug', run: uid(), started: now() }, () =>
    recordCall('analyze', '连接测试', config, data, (observe) => generate(config, data, 700, observe)),
  )
  return { ms: Date.now() - start }
}
export const issues = () =>
  list('version').flatMap((v) =>
    (v.output?.issues || []).map((i, k) => {
      const id = v.id + '-' + k
      return {
        ...i,
        lot: v.lot,
        source: i.source || i.refs?.join('、'),
        target: i.target || v.stage,
        id,
        version: v.id,
        project: v.project,
        stage: v.stage,
        updated: v.updated,
        ...find('issue', id),
      }
    }),
  )
export const updateIssue = ({ state, note, owner }, { id }) => {
  check(
    ['待处理', '修复中', '已复核'].includes(state) &&
      typeof note === 'string' &&
      typeof owner === 'string' &&
      (state !== '已复核' || note.trim()),
    '关闭问题需填写复核依据',
  )
  return put('issue', { id, state, note, owner })
}
