import { env } from '../core/model.js'
import { app } from './app.js'
import { projects, createProject, run } from '../core/workflow.js'
import { get } from '../core/store.js'
const http = await app()
if (!projects().length) {
  const d = get('dataset', 'demo-campus')
  const p = createProject({ name: '青禾实验学校食堂食材配送服务', markdown: d.markdown, fixture: true })
  await run(p.id)
}
const port = Number(env.PORT || 4380)
http.listen(port, '127.0.0.1', () => console.log('标研工坊 http://127.0.0.1:' + port))
