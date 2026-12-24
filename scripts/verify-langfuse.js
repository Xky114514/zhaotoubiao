import { LangfuseClient } from '@langfuse/client'
import { setTimeout as wait } from 'node:timers/promises'
import { configurationError, langfuseSettings } from '../core/langfuse-settings.js'

// Run in a dedicated process. No access to any saved project or real upload.
process.env.BID_DB = ':memory:'
const { env, ids } = await import('../core/model.js')
const execute = process.argv.includes('--run-synthetic')
if (execute) env.LANGFUSE_CAPTURE_CONTENT = 'true'
const { scoped } = await import('../core/store.js')
const { flush } = await import('../core/langfuse.js')
const { evaluate } = await import('../core/eval.js')
const settings = langfuseSettings(env)
const summary = { authenticated: false, step: 'auth', verified: false }
function format(value) {
  if (!value) return 'missing'
  if (/\s|[='"…*]/.test(value)) return 'invalid-format'
  if (value.startsWith('pk-lf-')) return 'public'
  if (value.startsWith('sk-lf-')) return 'secret'
  return 'unknown'
}
summary.format = {
  public: format(settings.publicKey),
  secret: format(settings.secretKey),
  normalized:
    settings.publicKey !== env.LANGFUSE_PUBLIC_KEY || settings.secretKey !== env.LANGFUSE_SECRET_KEY,
  root: /^https:\/\/cloud\.langfuse\.com$/.test(settings.baseUrl),
}
async function check() {
  if (configurationError(settings)) {
    summary.hint = configurationError(settings)
    return
  }
  const client = new LangfuseClient(settings)
  const project = (await client.api.projects.get()).data[0]
  if (!project?.id) throw new Error('project')
  summary.authenticated = true
  summary.project = project.id
  const fromStartTime = new Date(Date.now() - 86400000).toISOString()
  let experimentId = process.argv.find((v) => v.startsWith('--experiment='))?.slice(13)
  if (execute) {
    summary.step = 'run'
    const report = await scoped({}, () =>
      evaluate({
        stage: 'e2e',
        datasets: ['demo-maintenance'],
        langfuse: true,
        config: {
          provider: 'anthropic',
          prompt: '遵守指定的目录清单，保留编号引用。正文按章简明回答，区分待人工补充的材料。',
        },
      }),
    )
    experimentId = report.remote.experimentId
    summary.dataset = report.remote.dataset
    summary.completed = report.cases[0]?.results.map((r) => r.stage)
    summary.failures = report.failures
    summary.expectedScores = Object.keys(report.cases[0]?.metrics ?? {}).length
    summary.score = report.score
    if (report.cases[0]?.error)
      summary.stageError = report.cases[0].error.match(/HTTP \d{3}/)?.[0] || 'stage validation or gateway'
  }
  if (!experimentId) return
  summary.experimentId = experimentId
  summary.experimentUrl = await client.getExperimentUrl(experimentId)
  console.log('BID_EXPERIMENT ' + JSON.stringify(summary))
  for (const delay of [1500, 4500, 9000, 15000, 20000]) {
    await wait(delay)
    summary.step = 'experiment'
    const items = (
      await client.api.experiments.listItems({ experimentId, fromStartTime, fields: 'core,dataset,scores' })
    ).data
    const item = items.find((i) => i.experimentId === experimentId)
    if (!item?.traceId) continue
    summary.traceUrl = await client.getTraceUrl(item.traceId)
    summary.scores = item.scores?.length ?? 0
    summary.step = 'observations'
    const rows = (
      await client.api.observations.getMany({
        traceId: item.traceId,
        fromStartTime,
        fields: 'core,basic,usage,model,io',
        limit: 100,
      })
    ).data
    const agents = rows.filter((r) => ids.some((id) => r.name === 'bid.' + id))
    const gens = rows.filter((r) => r.type === 'GENERATION')
    summary.agents = agents.map((a) => a.name)
    summary.generations = gens.length
    summary.linked = gens.filter((g) => agents.some((a) => a.id === g.parentObservationId)).length
    summary.inputTokens = gens.reduce((sum, g) => sum + (g.usageDetails?.input ?? 0), 0)
    summary.outputTokens = gens.reduce((sum, g) => sum + (g.usageDetails?.output ?? 0), 0)
    summary.prompts = gens.filter((g) => JSON.stringify(g.input ?? '').includes('system')).length
    summary.outputs = gens.filter((g) => g.output && !JSON.stringify(g.output).includes('已隐藏')).length
    summary.verified =
      ids.every((id) => agents.some((a) => a.name === 'bid.' + id)) &&
      gens.length >= 5 &&
      summary.linked === gens.length &&
      summary.inputTokens > 0 &&
      summary.outputTokens > 0 &&
      summary.prompts === gens.length &&
      summary.outputs === gens.length &&
      summary.scores > 0 &&
      (!summary.expectedScores || summary.scores === summary.expectedScores)
    if (summary.verified) {
      summary.step = 'complete'
      break
    }
  }
}
try {
  await check()
} catch (e) {
  summary.http = e.statusCode || e.status || null
  summary.problem = e.name
  const msg = String(e.body?.message || e.message || '')
  if (/invalid public key/i.test(msg)) summary.hint = 'public-key-or-host'
  else if (/invalid secret key/i.test(msg)) summary.hint = 'secret-key'
  else if (/base url|host|region/i.test(msg)) summary.hint = 'check-host'
  else if (/invalid credentials/i.test(msg)) summary.hint = 'credentials'
} finally {
  await flush().catch(() => {})
  console.log('BID_VERIFY ' + JSON.stringify(summary))
  if (!summary.authenticated || ((execute || summary.experimentId) && !summary.verified)) process.exitCode = 1
}
