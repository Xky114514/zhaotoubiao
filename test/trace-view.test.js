import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { traceTree, visibleTree } from '../web/trace-data.js'
test('扩展节点概览使用中文字段，流程图保留实际并行分支、汇合及退回路径', async (t) => {
  const server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false },
    optimizeDeps: { noDiscovery: true },
    appType: 'custom',
  })
  t.after(() => server.close())
  const { Preview } = await server.ssrLoadModule('/web/trace-inspector.jsx')
  const { arrange } = await server.ssrLoadModule('/web/trace-flow.jsx')
  const specs = [
    ['mcp', { server: '测试服务', tool: '查找文件', arguments: { name: '参数' } }, '工具名称'],
    ['retrieval', { collection: '案例库', query: '付款条件', matches: [{ text: '测试文本' }] }, '召回片段'],
    ['human', { feedback: '确认', waitMs: 2500 }, '等待时长'],
    ['subagent', { caller: '复核员', assignment: '检查' }, '委派方'],
    ['input', { instructions: '保留格式' }, '用户指令'],
  ]
  for (const [kind, attributes, label] of specs) {
    const tree = traceTree({
      nodes: [
        { id: 'task', kind: 'task' },
        { id: 'n', title: '示例', kind, status: 'done', links: [] },
      ],
    })
    const html = renderToStaticMarkup(
      createElement(Preview, { n: tree.map.get('n'), tree, detail: { attributes } }),
    )
    assert.ok(html.includes(label))
  }
  const nodes = [
    ['task', 'task'],
    ['run', 'run'],
    ['a', 'agent', 'run'],
    ['gate', 'decision', 'run', ['a']],
    ['b', 'agent', 'run', ['gate']],
    ['batch', 'parallel', 'b'],
    ['c', 'subagent', 'batch'],
    ['d', 'subagent', 'batch'],
    ['e', 'agent', 'run', ['b']],
  ].map(([id, kind, parentId, links = []]) => ({ id, title: id, kind, parentId, links }))
  const tree = traceTree({ nodes })
  const graph = arrange(visibleTree(tree, { open: new Set(tree.map.keys()) }))
  const y = (id) => graph.nodes.find((n) => n.id === id).y
  assert.equal(y('c'), y('d'))
  assert.ok(y('e') > y('join:batch') && y('join:batch') > y('c'))
  assert.ok(graph.edges.some((e) => e.style === 'repair'))
})
