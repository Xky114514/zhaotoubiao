import { render } from './core/bids.js'
import { flush } from './core/langfuse.js'
import { parseArgs } from 'node:util'
import { readFileSync, writeFileSync } from 'node:fs'
import { split, check } from './core/source.js'
import { ids } from './core/model.js'
import { get, message } from './core/store.js'
import {
  createProject,
  projects,
  view,
  run,
  standalone,
  exportDraft,
  history,
  restore,
  trace,
} from './core/workflow.js'
import { seed, datasets, publish, candidate, evaluate, reports } from './core/eval.js'
const help = [
  '标研工坊 · node cli.js <command> [参数]',
  'split file.md | create file.md [--name 项目名称] | list | show <项目ID>',
  'run <项目ID> [--stage analyze] [--through assess] [--node N1] [--feedback 说明]',
  'resume <项目ID> | history [项目ID] | version <版本ID> | restore <项目ID> <版本ID>',
  'trace <项目ID> | export <项目ID> --out draft.md 或 draft.docx',
  'agent <Agent> (--input input.json | --version 版本ID | --sample demo-campus)',
  'datasets | dataset <样本ID> | candidate <项目ID> --out reference.json | publish reference.json --confirm',
  'eval <Agent|e2e> [--datasets demo-campus,demo-maintenance] [--baseline 报告ID] [--fail-on-regression]',
  'reports | report <报告ID>',
  'Agent 可选 ' + ids.join(' / '),
  '模型参数 --provider offline|anthropic|openai --model 模型名 --prompt 提示词文件 --out 输出文件',
].join('\n')
const read = (path) => readFileSync(path, 'utf8').replace(/^\uFEFF/, '')
async function main() {
  const {
    values: o,
    positionals: [cmd, arg, extra],
  } = parseArgs({
    allowPositionals: true,
    options: {
      ...Object.fromEntries(
        'name provider model prompt out stage through node feedback input version datasets baseline sample'
          .split(' ')
          .map((k) => [k, { type: 'string' }]),
      ),
      langfuse: { type: 'boolean' },
      confirm: { type: 'boolean' },
      'fail-on-regression': { type: 'boolean' },
    },
  })
  const config =
    o.provider || o.model || o.prompt
      ? { provider: o.provider || 'anthropic', model: o.model, prompt: o.prompt ? read(o.prompt) : '' }
      : undefined
  const action = async () => {
    switch (cmd) {
      case 'split':
        return split(read(arg))
      case 'create':
        return createProject({ name: o.name, markdown: read(arg), config })
      case 'list':
        return projects()
      case 'show':
        return view(arg)
      case 'run':
      case 'resume':
        return run(arg, {
          stage: o.stage,
          through: o.through,
          node: o.node,
          feedback: o.feedback,
          resume: cmd === 'resume',
          config,
        })
      case 'history':
        return history(arg)
      case 'version':
        return get('version', arg)
      case 'restore':
        return restore(arg, extra)
      case 'trace':
        return trace(arg)
      case 'export':
        if (o.out?.toLowerCase().endsWith('.docx')) return (await render(arg)).bytes
        return exportDraft(arg)
      case 'agent': {
        await seed()
        const v = o.version && get('version', o.version)
        check(!v || v.stage === arg, '版本与 Agent 不匹配')
        const input = v
          ? v.input
          : o.input
            ? JSON.parse(read(o.input))
            : get('dataset', o.sample || 'demo-campus').fixtures[arg]
        const original = v && {
          provider: v.config.provider,
          model: v.config.model,
          prompt: v.config.prompt,
          template: v.config.template,
          temperature: v.config.temperature,
        }
        return standalone(arg, input, config || original, o.feedback)
      }
      case 'eval': {
        const report = await evaluate({
          stage: arg,
          config,
          datasets: o.datasets?.split(','),
          baseline: o.baseline,
          langfuse: o.langfuse,
        })
        if (
          report.failures ||
          (o['fail-on-regression'] &&
            report.cases.some((c) => c.delta < 0 || Object.values(c.metrics).some((m) => m.delta < 0)))
        )
          process.exitCode = 2
        return report
      }
      case 'datasets':
        await seed()
        return datasets()
      case 'dataset':
        await seed()
        return get('dataset', arg)
      case 'candidate':
        return candidate(arg)
      case 'publish':
        return publish({ ...JSON.parse(read(arg)), confirmed: o.confirm })
      case 'reports':
        return reports()
      case 'report':
        return get('report', arg)
      default:
        if (cmd && cmd !== 'help') process.exitCode = 1
        return help
    }
  }
  const data = await action()
  if (Buffer.isBuffer(data)) return writeFileSync(o.out, data)
  const content = typeof data === 'string' ? data : JSON.stringify(data, null, 2)
  if (o.out) writeFileSync(o.out, content + '\n', 'utf8')
  else console.log(content)
}
main()
  .finally(flush)
  .catch((e) => {
    console.error(message(e))
    process.exitCode = 1
  })
