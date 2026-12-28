import test from 'node:test'
import assert from 'node:assert/strict'
import { client } from '../client.js'
import { track, historyRows, studio, sendAction, fetchAnalysis, fetchSource } from '../agent.js'
import { reportMarkdown, reportDocument, outlineMarkdown, outlineDocument } from '../report-word.js'
import { Packer } from 'docx'

test('工作台仅接受 UTF-8 Markdown 上传，拒绝 PDF/DOCX，并完整对接 v4 多 Agent 分析与交互接口', async (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: { getItem() {}, setItem() {}, removeItem() {} },
  })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'sessionStorage', original)
    else delete globalThis.sessionStorage
  })

  for (const bad of ['招标文件.pdf', '采购需求.docx']) {
    const form = new FormData()
    form.set('file', new File(['%PDF-1.4 fake'], bad))
    await assert.rejects(client('/api/upload', form), /仅支持上传.*Markdown.*不支持 PDF 或 DOCX/)
  }

  const bids = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, studio + '/v1/bids')
    const data = JSON.parse(options.body)
    if (data.action === 'history') return Response.json(bids)
    if (data.action === 'submit') {
      assert.equal(data.scope, 'document')
      assert.match(data.filename, /\.md$/i)
      const id = crypto.randomUUID()
      const state = {
        id,
        engine: 4,
        filename: data.filename,
        origin: data.origin,
        status: 'queued',
        packs: [],
      }
      bids.push({ ...state, markdown: data.markdown, updated: Date.now() })
      return Response.json(state)
    }
    const found = bids.find((b) => b.id === data.id)
    assert.ok(found)
    if (data.action === 'status') {
      return Response.json({
        id: found.id,
        engine: 4,
        filename: found.filename,
        origin: found.origin,
        status: 'confirm',
        stage: 'analyze',
        packs: [
          {
            lot: '全项目',
            state: 'confirm',
            phase: 'check',
            revision: 'rev-1',
            available: ['requirements', 'scoring'],
            failedReports: [],
          },
        ],
      })
    }
    if (data.action === 'analysis') {
      return Response.json({
        revision: 'rev-1',
        history: [],
        nodes: null,
        draft: { requirements: [{ id: 'R1', text: '每日 6:00 前送达', refs: ['B2'] }], factors: [] },
        reports: {
          requirements: [
            { kind: 'heading', text: '1. 项目基本信息', level: 1 },
            {
              kind: 'table',
              columns: ['项目识别信息', '内容'],
              widths: [20, 80],
              rows: [{ cells: ['项目名称', '云溪实验学校食堂食材配送'], refs: ['B1'] }],
              bold: true,
            },
          ],
          scoring: [{ kind: 'heading', text: '1. 技术评分总览', level: 1 }],
        },
      })
    }
    if (data.action === 'source') {
      return Response.json({ row: { id: data.ref, path: '采购需求', page: 1, text: '每日 6:00 前送达' } })
    }
    if (data.action === 'generateOutline') {
      return Response.json({
        id: found.id,
        engine: 4,
        filename: found.filename,
        status: 'running',
        packs: [{ lot: '全项目', state: 'running', phase: 'plan', revision: 'rev-1', available: ['requirements', 'scoring'] }],
      })
    }
    throw Error('unexpected action ' + data.action)
  })

  const form = new FormData()
  form.set('file', new File(['# 采购要求\n每日 6:00 前送达'], '云溪食材配送.md'))
  form.set('source', 'Markdown 上传')
  const { id } = await client('/api/upload', form)
  const key = id.slice(6)
  const job = track(key)
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(job.error, undefined)
  assert.equal(job.state.engine, 4)
  assert.equal(job.state.status, 'confirm')

  const analysis = await fetchAnalysis(key, '全项目')
  assert.ok(analysis.reports.requirements.length > 0)
  const md = reportMarkdown(analysis.reports.requirements)
  assert.match(md, /云溪实验学校食堂食材配送/)
  const docxBuf = await Packer.toBuffer(reportDocument(analysis.reports.requirements, 'requirements'))
  assert.ok(docxBuf.length > 500)

  const srcRows = await fetchSource(key, '全项目', ['B2'])
  assert.equal(srcRows[0].text, '每日 6:00 前送达')

  const next = await sendAction(key, { action: 'generateOutline', lot: '全项目', revision: 'rev-1' })
  assert.equal(next.packs[0].phase, 'plan')

  const rows = await historyRows()
  assert.equal(rows.length, 1)
  assert.equal(rows[0].file, '云溪食材配送.md')
  assert.equal(rows[0].source, 'Markdown 上传')

  const pureNodes = [
    { id: 'N1', number: '1', title: '配送服务方案', parent: null, scope: '技术' },
    { id: 'N1.1', number: '1.1', title: '货源与采购渠道', parent: 'N1', scope: '技术' },
    { id: 'N2', number: '2', title: '应急保障方案', parent: null, scope: '技术' },
  ]
  const olMd = outlineMarkdown(pureNodes)
  assert.match(olMd, /^# 技术标目录/m)
  assert.match(olMd, /## 1 配送服务方案/)
  assert.match(olMd, /### 1\.1 货源与采购渠道/)
  assert.doesNotMatch(olMd, /采购要求|评分标准/)
  const olDocx = await Packer.toBuffer(outlineDocument(pureNodes))
  assert.ok(olDocx.length > 500)
})
