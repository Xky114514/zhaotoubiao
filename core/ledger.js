import { AsyncLocalStorage } from 'node:async_hooks'
import { setTimeout as wait } from 'node:timers/promises'
import { put, list, message, find, live, related } from './store.js'
import { uid, check } from './source.js'
import { env, GatewayTimeout } from './model.js'
const scope = new AsyncLocalStorage()
export const within = (data, fn) => scope.run({ ...scope.getStore(), ...data }, fn)
export const current = () => scope.getStore() || {}
export const now = () => new Date().toISOString()
export function scrub(data) {
  const secret = [
    ...Object.values(JSON.parse(env.BID_STAFF || '{}')),
    ...Object.values(JSON.parse(env.BID_CLIENTS || '{}')),
    env.ANTHROPIC_AUTH_TOKEN,
    env.OPENAI_API_KEY,
    env.OPENAI_FALLBACK_API_KEY,
    env.ANTHROPIC_FALLBACK_TOKEN,
    env.BID_ADMIN_KEY,
  ].filter(Boolean)
  return JSON.parse(
    JSON.stringify(data, (_, v) => {
      if (typeof v !== 'string') return v
      for (const key of secret) v = v.replaceAll(key, '[已隐藏]')
      return v.replace(/(?:ah-|sk-|Bearer\s+)[a-zA-Z0-9._-]{10,}/gi, '[已隐藏]')
    }),
  )
}
function billing(c) {
  const u = c.usage || {},
    rate = c.rate
  const input = u.input_tokens ?? u.prompt_tokens,
    output = u.output_tokens ?? u.completion_tokens
  const cache = u.cache_read_input_tokens ?? u.prompt_tokens_details?.cached_tokens ?? 0,
    write = u.cache_creation_input_tokens ?? 0
  const tokens = {
    input,
    output,
    cache,
    write,
    total: (input || 0) + (output || 0) + (u.cache_read_input_tokens || 0) + write,
  }
  if (c.provider === 'offline') return { tokens, cost: 0, basis: '离线' }
  if (Number.isFinite(u.cost)) return { tokens, cost: u.cost, currency: u.currency || 'USD', basis: '网关' }
  if (
    rate &&
    Number.isFinite(input) &&
    Number.isFinite(output) &&
    (!cache || rate.cache != null) &&
    (!write || rate.write != null)
  )
    return {
      tokens,
      cost:
        ((input - (u.prompt_tokens_details?.cached_tokens || 0)) * rate.input +
          output * rate.output +
          cache * (rate.cache || 0) +
          write * (rate.write || 0)) /
        1e6,
      currency: rate.currency,
      basis: '估算',
    }
  return { tokens, cost: null, basis: '未知' }
}
export function totals(rows) {
  let sum = { tokens: 0, missing: 0, count: 0, costs: {}, ms: 0, failed: 0 }
  for (const row of new Map(rows.map((x) => [x.id, x])).values()) {
    sum.count++
    sum.tokens += row.tokens?.total || 0
    if (row.cost == null) sum.missing++
    else if (row.currency) sum.costs[row.currency] = (sum.costs[row.currency] || 0) + row.cost
    sum.ms += row.ms || 0
    if (row.status === 'failed') sum.failed++
  }
  return sum
}
export function callsFor(run) {
  return related('call', 'run', run).reverse()
}
export async function recordCall(stage, label, config, input, invoke) {
  const { project, run, attempt, mode = 'debug', policy = {}, dataset } = current()
  const invocation = uid()
  const rate = (policy.rates ?? find('settings', 'policy')?.rates)?.[config.model]
  let validationRetried = false
  let attemptNumber = 0
  for (let retry = 0; ; retry++) {
    let clock, c
    function begin() {
      current().signal?.throwIfAborted()
      const start = Date.now()
      clock = performance.now()
      if (policy.maxCalls || policy.budget || policy.minutes) {
        const previous = run ? callsFor(run) : []
        if (policy.maxCalls) check(previous.length < policy.maxCalls, '达到调用上限')
        if (policy.minutes)
          check(start - Date.parse(current().started) < policy.minutes * 60000, '达到任务时间上限')
        if (policy.budget) {
          const s = totals(previous.filter((c) => c.status !== 'running'))
          check(
            !s.missing &&
              Object.keys(s.costs).every((k) => k === policy.currency) &&
              (s.costs[policy.currency] || 0) < policy.budget,
            '费用未知、币种不符或达到费用上限',
          )
        }
      }
      c = put(
        'call',
        scrub({
          id: uid(),
          pid: process.pid,
          project,
          run,
          attempt,
          invocation,
          parentId: current().span?.id,
          dataset,
          mode,
          stage,
          label,
          retry: attemptNumber++,
          started: now(),
          status: 'running',
          input,
          ...config,
          rate,
        }),
        true,
      )
    }
    begin()
    const observe = (data) => {
      if (data.gatewayTimeout) {
        const request = c.request
        observe({
          http: data.http,
          status: 'failed',
          error: '模型网关超时',
          ms: Math.round(performance.now() - clock),
          ...billing(c),
        })
        c = null
        begin()
        data = { request }
      }
      c = put('call', scrub({ ...c, ...data }))
    }
    try {
      const result = await invoke(observe)
      observe({
        status: 'done',
        ms: Math.round(performance.now() - clock),
        parsed: result.output,
        repaired: result.repaired,
        ...billing(c),
      })
      return { ...result, callId: c.id, cost: c.cost, currency: c.currency, tokens: c.tokens }
    } catch (err) {
      if (!c) throw err
      const reason = message(current().signal?.reason || err)
      observe({ status: 'failed', error: reason, ms: Math.round(performance.now() - clock), ...billing(c) })
      current().signal?.throwIfAborted()
      if (err instanceof GatewayTimeout) throw err
      if (config.engine === 4 && /连接失败|HTTP 408|超时|abort/i.test(reason)) throw err
      const reportFailure =
        config.engine === 4 &&
        ['a2', 'a3'].includes(config.role) &&
        /未返回.*JSON|角色输出校验失败|模型输出达到长度上限/.test(reason)
      if (reportFailure) {
        if (input.singlePass) throw err
        if (validationRetried) throw err
        validationRetried = true
      } else if (
        retry >= (policy.retries ?? 0) ||
        !/连接失败|HTTP (408|429|5\d\d)|未返回.*JSON|角色输出校验失败/.test(reason)
      )
        throw err
      await wait(reportFailure ? 100 : 500 * 2 ** retry)
    }
  }
}
export function interruptCalls() {
  for (const c of list('call'))
    if (
      c.status === 'running' &&
      (c.mode === 'production' || (c.engine === 4 && c.mode === 'manual')) &&
      !live(c.pid)
    )
      put('call', { ...c, status: 'failed', error: '服务中断', ...billing(c) })
}
