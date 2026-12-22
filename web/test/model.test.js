import {test} from 'node:test'
import assert from 'node:assert/strict'
import handler from '../api/model.js'
import {interpret} from '../api/search.js'

test('连续请求超过 15 次均可调用模型，不依赖计数存储',async t=>{
 const old=process.env.DEEPSEEK_API_KEY
 process.env.DEEPSEEK_API_KEY='test'
 t.after(()=>{if(old===undefined)delete process.env.DEEPSEEK_API_KEY
              else process.env.DEEPSEEK_API_KEY=old})
 const mock=t.mock.method(globalThis,'fetch',async()=>Response.json({
  choices:[{message:{content:'{"name":"测试项目"}'}}]
 }))
 const req={method:'POST',headers:{'x-bid':'web'},body:{kind:'report',input:{1:'测试项目'}}}
 const res={setHeader(){},json:x=>x,status(code){assert.fail(String(code))}}
 for(let i=0;i<20;i++)assert.deepEqual(await handler(req,res),{data:{name:'测试项目'}})
 assert.equal(mock.mock.callCount(),20)
})
test('搜标不用模型',()=>{
 assert.deepEqual(interpret('最近一个月深圳学校食材配送'),{days:30,area:'深圳市',terms:['学校','食材配送']})
})
