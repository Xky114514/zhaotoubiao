import {test} from 'node:test'
import assert from 'node:assert/strict'
import {reserve} from '../lib/quota.js'
import {interpret} from '../api/search.js'
test('全站并发配额和次日重置',async()=>{
 const db=new Map()
 const store={
  async get(path){
   const row=db.get(path)
   return row?{stream:row,statusCode:200,blob:{etag:row}}:null
  },
  async put(path,value,opts){
   if(db.has(path)&&(!opts.allowOverwrite||opts.ifMatch!==db.get(path))) throw Error('Precondition failed')
   db.set(path,value)
  }
 }
 const got=[]
 for(let i=0;i<8;i++)got.push(...await Promise.allSettled(Array.from({length:10},()=>reserve(store,'2026-12-22'))))
 assert.equal(got.filter(x=>x.status==='fulfilled'&&x.value!==null).length,15)
 assert.equal(await reserve(store,'2026-12-22'),null)
 assert.equal(await reserve(store,'2026-12-23'),14)
})
test('存储异常时禁止调用',async()=>{
 await assert.rejects(reserve({get:()=>{throw Error('offline')}}))
})
test('搜标不用模型',()=>{
 assert.deepEqual(interpret('最近一个月深圳学校食材配送'),{days:30,area:'深圳市',terms:['学校','食材配送']})
})
