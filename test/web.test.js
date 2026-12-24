import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

test('分析工作台可渲染三个步骤、原文和目录', async (t) => {
  const server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false },
    optimizeDeps: { noDiscovery: true },
    appType: 'custom',
  })
  t.after(() => server.close())
  const { Bench } = await server.ssrLoadModule('/web/workbench.jsx')
  const p = {
    id: 'p',
    name: '演示标书',
    status: 'done',
    history: [],
    updated: new Date().toISOString(),
    active: { outline: 'v1' },
    sections: [{ id: 'S1', title: '采购需求', raw: '内容', body: '内容', tag: '采购需求', via: '标题' }],
    results: { outline: { nodes: [{ id: 'N1', title: '测试章节', refs: ['S1'], requirements: [] }] } },
  }
  const html = renderToStaticMarkup(createElement(Bench, { p, meta: {}, busy: false }))
  for (const label of ['招标分析', '目录生成', '目录评审', '采购需求', '测试章节']) {
    assert.ok(html.includes(label), label)
  }
  assert.doesNotMatch(html, /正文生成|标书评估|导出初稿/)
  const { AnalysisResult } = await server.ssrLoadModule('/web/customer.jsx')
  const result = {
    nodes: [{ id: 'N1', title: '应急方案', requirements: ['R1'] }],
    requirements: [
      { id: 'R1', kind: '采购需求', source: 'S001', text: '响应时限', quote: '须在2小时内响应' },
    ],
  }
  const client = renderToStaticMarkup(createElement(AnalysisResult, { result }))
  for (const word of ['应急方案', 'S001', '响应时限', '须在2小时内响应']) assert.ok(client.includes(word))
})
