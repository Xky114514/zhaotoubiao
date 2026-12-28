import { scoped, get, put, list } from './store.js'
import { current } from './ledger.js'
import { uid, check, hash, contains, normalize } from './source.js'
import { advanceAnalysis, customerAction, newAnalysis } from './analysis.js'
import { createProject } from './workflow.js'
import { scopedRows } from './evidence.js'
import { buildReports, reportMarkdown } from './reports.js'

// Each case has a private store. A simulated approval must never become a customer's confirmation.
export async function tenderCase(d, stage, configs, results, metrics, score, scratch = {}, slice = false) {
  const run = current().run
  try {
    return await scoped(scratch, async () => {
      let b = list('bid')[0]
      if (!b) {
        const p = createProject({
          markdown: d.markdown,
          fixture: true,
          name: d.name,
          config: configs.analyze,
          configs,
          policy: { retries: 1, rounds: 1 },
        })
        b = put(
          'bid',
          {
            id: p.id,
            run,
            tenant: 'evaluation',
            filename: d.name + '.md',
            status: 'running',
            ...newAnalysis(p),
          },
          true,
        )
      }
      const act = (body) => {
        customerAction(b, body)
        b = get('bid', b.id)
      }
      let advanced = false
      for (;;) {
        if (b.status === 'select') {
          act({ action: 'selectPackages', lots: (d.expected.packs || b.packs).map((t) => t.lot) })
          continue
        }
        if (b.status === 'queued' || b.status === 'running') {
          if (slice && advanced) return false
          b = await advanceAnalysis(b, slice)
          advanced = true
          continue
        }
        if (b.status === 'confirm' && stage !== 'analyze') {
          for (const t of b.packs.filter((x) => x.state === 'confirm')) {
            check(!t.active.outline, '确认前已有目录')
            act({ action: 'confirm', revision: t.revision, lot: t.lot })
          }
          continue
        }
        break
      }
      const versions = list('version').reverse()
      for (const { stage, input, output, config, calls, lot } of versions)
        results.push({ stage, input, output, config, calls, lot })
      check(b.packs.length && !b.error, b.error || '分包失败')
      const idx = get('evidence', b.id)
      const packs = b.packs.filter((t) => t.state !== 'unselected')
      const entries = packs.flatMap((t) => [...t.draft.requirements, ...t.draft.factors])
      metrics['关键短语覆盖率'] = score(d.expected.terms, (t) =>
        entries.some((r) => contains(r.text, t) || contains(r.quote, t)),
      )
      metrics['按包证据有效率'] = score(
        packs.map((t) => t.lot),
        (l) => {
          const t = packs.find((t) => t.lot === l)
          const rows = scopedRows(idx, l)
          return [...t.draft.requirements, ...t.draft.factors].every(
            (r) =>
              r.refs.length &&
              r.refs.every((id) => rows.some((x) => x.id === id)) &&
              rows.some((x) => x.id === r.refs[0] && x.raw === r.quote),
          )
        },
      )
      if (d.expected.packs) {
        const refsEqual = (a, b) =>
          a.refs.length === b.refs.length && a.refs.every((id) => b.refs.includes(id))
        metrics['分包参考一致率'] = score(
          d.expected.packs.map((t) => t.lot),
          (lot) => {
            const expected = d.expected.packs.find((x) => x.lot === lot)
            const actual = packs.find((x) => x.lot === lot)
            return (
              actual &&
              ['requirements', 'factors'].every((key) =>
                expected[key].every((e) =>
                  actual.draft[key].some(
                    (r) =>
                      refsEqual(e, r) &&
                      e.kind === r.kind &&
                      normalize(e.text) === normalize(r.text) &&
                      ['points', 'weight', 'cap'].every((k) => (r[k] ?? null) === (e[k] ?? null)),
                  ),
                ),
              )
            )
          },
        )
      }
      if (stage === 'analyze') return true
      metrics['全流程完成率'] = score(
        packs.map((t) => t.lot),
        (l) => packs.find((t) => t.lot === l).state === 'done',
      )
      metrics['确认与版本一致率'] = score(
        packs.map((t) => t.lot),
        (l) => {
          const t = packs.find((t) => t.lot === l)
          if (!t.confirmation || !t.result) return false
          const record = get('confirmation', t.confirmation)
          const plan = get('version', t.result.outline)
          const rows = scopedRows(idx, l)
          const exports = buildReports(record.draft, undefined, rows)
          const reports = buildReports(t.draft, undefined, rows)
          return (
            record.lot === l &&
            record.analysis === t.result.analyze &&
            record.version === idx.version &&
            record.revision === t.revision &&
            record.updated <= plan.started &&
            ['requirements', 'scoring'].every(
              (k) => reportMarkdown(exports[k]) === reportMarkdown(reports[k]),
            ) &&
            plan.parents.analyze === record.analysis &&
            plan.output.confirmation === record.id &&
            plan.input.confirmation === record.id &&
            plan.lot === l
          )
        },
      )
      const titles = packs.flatMap((t) =>
        t.result
          ? get('version', t.result.outline)
              .output.nodes.filter((n) => !n.parent)
              .map((n) => n.title)
          : [],
      )
      metrics['目录顺序符合率'] = d.expected.packs
        ? score(
            d.expected.packs.map((t) => t.lot),
            (lot) => {
              const actual = packs.find((t) => t.lot === lot)
              const expected = d.expected.packs.find((t) => t.lot === lot)
              return (
                actual?.result &&
                hash(
                  get('version', actual.result.outline)
                    .output.nodes.filter((n) => !n.parent)
                    .map((n) => normalize(n.title)),
                ) === hash(expected.titles.map((x) => normalize(x)))
              )
            },
          )
        : score(d.expected.titles, (t, i) => normalize(t) === normalize(titles[i] || ''))
      return true
    })
  } finally {
    // Synchronize the ledger after leaving the sandbox, including failed calls.
    for (const [key, row] of Object.entries(scratch))
      if (key.startsWith('call/')) put('call', { ...row, project: undefined, mode: 'eval' })
  }
}
