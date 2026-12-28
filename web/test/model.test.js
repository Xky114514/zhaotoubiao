import {test} from 'node:test'
import assert from 'node:assert/strict'
import handler from '../api/model.js'
import {interpret} from '../api/search.js'

test('旧入口已停用，不再直接调用模型',async t=>{
 const mock=t.mock.method(globalThis,'fetch',async()=>{throw Error('unexpected model call')})
 const res={setHeader(){},status(n){this.code=n;return this},json(){}}
 await handler({method:'POST',headers:{'x-bid':'web'}},res)
 assert.equal(res.code,410)
 assert.equal(mock.mock.callCount(),0)
})
test('搜标不用模型',()=>{
 assert.deepEqual(interpret('最近一个月深圳学校食材配送'),{days:30,area:'深圳市',terms:['学校','食材配送']})
})
