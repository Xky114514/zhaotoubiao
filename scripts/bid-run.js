// No reference files or evaluation results are accepted in this process.
import fs from 'node:fs'
import path from 'node:path'
import { createProject, run, view } from '../core/workflow.js'
import { uid, check } from '../core/source.js'
import { within, now } from '../core/ledger.js'
import { render, policy } from '../core/bids.js'
import { get } from '../core/store.js'
import { createHash } from 'node:crypto'
const [, , mode, arg, out = '.local/bid-review'] = process.argv
check(
  ['new', 'resume', 'repair', 'freeze'].includes(mode) && arg,
  'node scripts/bid-run.js new <招标原文.md> | resume/repair/freeze <项目ID> [输出目录]',
)
const id =
  mode === 'new'
    ? createProject({
        name: path.basename(arg),
        markdown: fs.readFileSync(arg, 'utf8'),
        config: { provider: 'anthropic' },
      }).id
    : arg
console.log('项目', id)
const exec = (cmd) =>
  within({ run: uid(), project: id, mode: 'manual', started: now(), policy: policy() }, () => run(id, cmd))
if (mode === 'new') await exec({})
if (mode === 'resume') await exec({ resume: true })
let p = view(id)
if (
  mode !== 'freeze' &&
  p.status === 'blocked' &&
  p.results.assess?.issues.every((i) => i.node && i.target === 'write')
) {
  const issues = p.results.assess.issues
  console.log(
    '局部修订',
    issues.map((i) => i.node),
  )
  await exec({
    stage: 'write',
    nodes: [...new Set(issues.map((i) => i.node))],
    feedback: JSON.stringify(issues).slice(0, 6000),
  })
  p = view(id)
}
if (p.status !== 'done') {
  console.log(p.status, p.error, p.results.assess?.issues || p.results.review?.issues)
  process.exitCode = 1
} else {
  const document = await render(id)
  const dir = path.join(out, p.active.assess)
  fs.mkdirSync(dir, { recursive: true })
  const assessments = p.history
    .filter((v) => v.stage === 'assess')
    .map((v) => {
      const a = get('version', v.id).output
      return { version: v.version, issues: a.issues.map((i) => i.message), passed: a.passed }
    })
  const { matrix, manual } = p.results.assess
  const { index, requirements } = p.results.analyze
  const manifest = {
    project: id,
    active: p.active,
    source: p.sourceVersion,
    sha256: createHash('sha256').update(document.bytes).digest('hex'),
    fields: index.fields.map((f) => ({ name: f.name, lines: f.lines })),
    titles: index.items.map((i) => i.title),
    matrix,
    manual,
    assessments,
    clauses: requirements
      .filter((r) => r.kind === '实质性条款')
      .map((r) => ({ number: r.number, lines: r.lines, text: r.text })),
    pending: document.pending,
  }
  fs.writeFileSync(path.join(dir, '投标文件初稿.docx'), document.bytes, { flag: 'wx' })
  fs.writeFileSync(path.join(dir, '冻结记录.json'), JSON.stringify(manifest, null, 2), { flag: 'wx' })
  console.log(dir, manifest.sha256)
}
