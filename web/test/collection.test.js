import test from 'node:test'
import assert from 'node:assert/strict'
import handler,{catalogPath,collection} from '../api/collection.js'
import {Writable} from 'node:stream'

test('采集库仅转发项目和单份附件，拒绝任意地址和采集操作',()=>{
  const id='a'.repeat(64)
  assert.equal(catalogPath({action:'list',query:'?page=-2&days=600&src=u&q=a'}),'projects?q=a&days=366&page=1')
  assert.equal(catalogPath({action:'transfer',id}),'on-demand/'+id)
  assert.equal(catalogPath({action:'cached',id}),'files/'+id+'/download')
  assert.equal(catalogPath({action:'project',id:id.slice(0,24)}),'projects/'+id.slice(0,24))
  for(const action of ['transfer','project','cached','collect','retry']){
    assert.equal(catalogPath({action,id:'https://example.com'}),undefined)
  }
  assert.equal(catalogPath({action:'collect',id}),undefined)
})

test('免登录请求仍校验采集库参数',async()=>{
  const res={setHeader(){},status(code){this.code=code;return this},json(){}}
  await handler({method:'POST',headers:{'x-bid':'web'}},res)
  assert.equal(res.code,400)
})

test('单文件传输由服务端按固定地址转发，不接收浏览器传入的下载链接',async t=>{
  const old=process.env.FOOD_CATALOG_READ
  process.env.FOOD_CATALOG_READ='fixture'
  t.after(()=>{if(old===undefined)delete process.env.FOOD_CATALOG_READ;else process.env.FOOD_CATALOG_READ=old})
  const id='a'.repeat(64)
  let hit,content=''
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    hit={url,opts}
    return new Response('%PDF-1.4',{headers:{'content-type':'application/octet-stream'}})
  })
  const res=new Writable({write(chunk,enc,done){content+=chunk;done()}})
  res.setHeader=()=>{}
  await collection({body:{action:'transfer',id,url:'https://example.com'}},res)
  assert.equal(hit.url,'https://gd-food-tender.vercel.app/api/on-demand/'+id)
  assert.equal(hit.opts.method,'POST')
  assert.equal(hit.opts.headers.Authorization,undefined)
  assert.equal(content,'%PDF-1.4')
})
