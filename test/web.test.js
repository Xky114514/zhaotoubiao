import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

test('生成工作台可渲染五个步骤、原文和目录', async (t) => {
  const server = await createServer({
    configFile: false, server: { middlewareMode: true, hmr: false },
    optimizeDeps: { noDiscovery: true }, appType: 'custom'
  })
  t.after(() => server.close())
  const { Bench } = await server.ssrLoadModule('/web/workbench.jsx')
  const p = {
    id: 'p', name: '演示标书', status: 'done', history: [], updated: new Date().toISOString(),
    active: { outline: 'v1' }, sections: [{ id: 'S1', title: '采购需求', raw: '内容', body: '内容', tag: '采购需求', via: '标题' }],
    results: { outline: { nodes: [{ id: 'N1', title: '测试章节', refs: ['S1'], requirements: [] }] } }
  }
  const html = renderToStaticMarkup(createElement(Bench, { p, meta: {}, busy: false }))
  for (const label of ['招标分析', '目录生成', '目录评审', '正文生成', '标书评估', '采购需求', '测试章节']) {
    assert.ok(html.includes(label), label)
  }
})
