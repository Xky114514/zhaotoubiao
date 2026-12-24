import { RunnableLambda } from '@langchain/core/runnables'
import { LangfuseClient } from '@langfuse/client'
import { LangfuseSpanProcessor } from '@langfuse/otel'
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node'
import { startActiveObservation, propagateAttributes } from '@langfuse/tracing'
import { env } from './model.js'
import { check, hash } from './source.js'

import { configurationError, langfuseSettings } from './langfuse-settings.js'
const settings = langfuseSettings(env.BID_ENABLE_LANGFUSE === 'true' ? env : {})
const problem = configurationError(settings)
export const capture = env.LANGFUSE_CAPTURE_CONTENT === 'true'
process.env.LANGCHAIN_TRACING_V2 = 'false'
process.env.LANGSMITH_TRACING = 'false'
let tracer, client
if (!problem) {
  const processor = new LangfuseSpanProcessor({
    ...settings,
    mask: ({ data }) => {
      if (!capture) return '[已隐藏]'
      return JSON.parse(
        JSON.stringify(data ?? null).replace(/(?:ah-|sk-|pk-lf-)[A-Za-z0-9_-]{12,}/g, '[已隐藏]'),
      )
    },
  })
  tracer = new NodeTracerProvider({ spanProcessors: [processor] })
  tracer.register()
  client = new LangfuseClient(settings)
}
async function probe() {
  const failure = (status) => ({ enabled: false, status, url: null })
  if (problem) return failure(problem)
  try {
    const projects = await client.api.projects.get({}, { timeoutInSeconds: 3, maxRetries: 0 })
    const id = projects.data?.[0]?.id
    if (!id) return failure('unavailable')
    const url = env.LANGFUSE_PROJECT_URL || settings.baseUrl + '/project/' + encodeURIComponent(id)
    return { enabled: true, status: 'connected', url }
  } catch (error) {
    const code = error.statusCode ?? error.status
    return failure(code === 401 || code === 403 ? 'unauthorized' : 'unavailable')
  }
}

// Share a single auth check across concurrent calls and chunks. The metadata
// endpoint can request a fresh check on page load.
let connection,
  expires = 0
export function langfuseStatus(refresh = false) {
  if (refresh || !connection || Date.now() >= expires) {
    connection = probe()
    expires = Date.now() + 60_000
  }
  return connection
}
export async function flush() {
  if (tracer) await Promise.all([tracer.forceFlush(), client.flush()])
}
// Keep the span active for the whole Runnable invocation so every model call
// inherits the agent as its parent, including under a dataset experiment.
export async function chain(name, session, config, work, input) {
  const metadata = {
    agent: name,
    model: config.model,
    promptVersion: config.promptVersion,
    provider: config.provider,
  }
  const runName = 'bid.' + name
  const invoke = () => RunnableLambda.from(work).invoke(input ?? metadata, { runName, metadata })
  if (!(await langfuseStatus()).enabled) return invoke()
  return propagateAttributes(
    { ...(session ? { sessionId: session } : {}), tags: ['bid-studio', name], metadata },
    () =>
      startActiveObservation(
        runName,
        async (span) => {
          span.update({ input: capture ? input : undefined, metadata })
          const value = await invoke()
          span.update({ output: capture ? value.output : undefined })
          return { ...value, traceId: span.traceId }
        },
        { asType: 'agent' },
      ),
  )
}
export async function generation(name, config, data, work) {
  if (!(await langfuseStatus()).enabled) return work()
  return startActiveObservation(
    name,
    async (span) => {
      span.update({
        model: config.model,
        input: capture
          ? [
              { role: 'system', content: config.system },
              { role: 'user', content: JSON.stringify(data) },
            ]
          : undefined,
        metadata: { promptVersion: config.promptVersion },
      })
      const result = await work(),
        u = result.usage
      span.update({
        output: capture ? result.output : undefined,
        usageDetails: {
          input: u.input_tokens ?? u.prompt_tokens ?? 0,
          output: u.output_tokens ?? u.completion_tokens ?? 0,
        },
      })
      return result
    },
    { asType: 'generation' },
  )
}
export async function experiment({ stage, cases, suite, configs, task }) {
  const state = await langfuseStatus()
  check(state.enabled, 'Langfuse 连接失败（' + state.status + '），请核对项目密钥和服务地址')
  const full = capture
  const name = 'bid-studio/' + stage + '/' + suite.slice(0, 16) + (full ? '-full' : '-private')
  let ds
  try {
    ds = await client.dataset.get(name)
  } catch (e) {
    if ((e.statusCode ?? e.status) !== 404) throw e
    await client.api.datasets.create({
      name,
      description: '标研工坊 · ' + stage + ' · 固定样本版本 ' + suite,
    })
    ds = await client.dataset.get(name)
  }
  const byRevision = new Map(cases.map((d) => [d.revision, d]))
  for (const d of cases) {
    if (ds.items.some((item) => item.input?.revision === d.revision)) continue
    const input = { revision: d.revision, stage }
    if (full) input.material = stage === 'e2e' ? d.markdown : d.fixtures[stage]
    await client.dataset.createItem({
      datasetName: name,
      input,
      expectedOutput: full ? d.expected : { reference: hash(d.expected) },
      metadata: { revision: d.revision, builtin: !!d.builtin },
    })
  }
  const dataset = await client.dataset.get(name)
  check(
    dataset.items.length === cases.length &&
      cases.every((d) => dataset.items.some((i) => i.input?.revision === d.revision)),
    'Langfuse 固定样本版本有变化，请核对数据集',
  )
  const model = configs[0].model,
    version = hash(configs.map((c) => c.system)).slice(0, 12)
  const executed = new Map()
  const result = await dataset.runExperiment({
    name: stage + '-' + model + '-' + version,
    metadata: { stage, model, promptVersion: version, suite },
    maxConcurrency: 1,
    task: async ({ input }) => {
      const d = byRevision.get(input.revision)
      const result = await task(d)
      executed.set(d.revision, result)
      if (result.error) throw Error('执行失败，请核对本地运行结果')
      return full
        ? result.results.map((r) => r.output)
        : { revision: d.revision, completed: result.results.map((r) => r.stage) }
    },
    evaluators: [
      async ({ input }) => {
        const row = executed.get(input.revision)
        if (!row || row.error) return [{ name: 'execution', value: 0 }]
        return Object.entries(row.metrics).map(([name, m]) => ({
          name,
          value: m.score / 100,
          comment: m.matched + ' / ' + m.total,
        }))
      },
    ],
  })
  await flush()
  check(
    result.itemResults.length === cases.length && executed.size === cases.length,
    'Langfuse 实验未覆盖所有样本',
  )
  return {
    url: result.experimentUrl || result.datasetRunUrl,
    experimentId: result.experimentId,
    dataset: name,
    runName: result.runName,
  }
}
