import test from 'node:test'
import assert from 'node:assert/strict'
import auth from '../api/auth.js'
import model from '../api/model.js'
import search from '../api/search.js'
import history from '../api/history.js'
import {active,COOKIE,hash,ticket,matches,passwordHash} from '../access.js'

function response(){
  return {headers:{},setHeader(k,v){this.headers[k]=v},status(code){this.code=code;return this},json(body){this.body=body},end(){}}
}

test('搜索和历史仍需工作台请求头',async()=>{
  for(const handler of [search,history]){
    const res=response()
    await handler({headers:{},method:'POST'},res)
    assert.equal(res.code,403)
  }
})
test('旧账号接口已停用',async()=>{
  for(const method of ['GET','POST']){
    const res=response()
    await auth({headers:{'x-bid':'web'},method,body:{action:'change'}},res)
    assert.equal(res.code,410)
  }
})
test('只接受账号中仍然有效的会话',()=>{
  const raw='a'.repeat(64)
  const id=ticket({headers:{cookie:'other=x; '+COOKIE+'='+raw}})
  assert.equal(id,hash(raw))
  const valid={id,expires:Date.now()+60000}
  assert.equal(active({sessions:[valid]},id),valid)
  assert.equal(active({sessions:[valid]},hash('bogus')),undefined)
  assert.equal(active({sessions:[{id,expires:0}]},id),undefined)
  assert.equal(active({sessions:[]},id),undefined)
})
test('密码校验使用加盐摘要',async()=>{
  const stored=await passwordHash('test-only-secret')
  assert.ok(await matches('test-only-secret',stored))
  assert.ok(!await matches('wrong',stored))
})
