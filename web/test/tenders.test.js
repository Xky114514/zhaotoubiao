import {test} from 'node:test'
import assert from 'node:assert/strict'
import {zipSync,strToU8} from 'fflate'
import {listDocuments,refreshQuery,newestFirst,nationalQuery,platforms} from '../tenders.js'

test('同日优先按具体发布时间排序，缺少日期的公告排最后',()=>{
  const items=[
    {title:'未知'},
    {title:'上午',publishTime:'2026-12-23',ref:{publishDate:'20261223090101'}},
    {title:'昨天',publishTime:'2026-12-22 23:59:59'},
    {title:'下午',publishTime:'2026-12-23',ref:{publishDate:'20261223140000'}},
    {title:'中午',publishTime:'2026-12-23T04:00:00Z'}
  ]
  assert.deepEqual(newestFirst(items).map(x=>x.title),['下午','中午','上午','昨天','未知'])
})

test('相同时间保持原顺序，兼容秒和毫秒时间戳',()=>{
  const ms=Date.parse('2026-11-25T12:30:00+08:00')
  const items=[{publishTime:ms/1000},{publishTime:ms},{publishTime:'2026/11/26'}]
  assert.deepEqual(newestFirst(items).map(x=>x.publishTime),['2026/11/26',ms/1000,ms])
})

test('全国平台跨日和同日静默更新都只查询首页',()=>{
  const stamp=Date.parse('2026-12-22T23:58:00+08:00')
  const filters={province:'440000',city:'440300',period:'近十天',keyword:'食材配送',infoType:'交易公告',page:3,start:'',end:''}
  const list={items:[],stamp,page:3,filters}
  assert.equal(refreshQuery('gd',list,stamp+60000),undefined)
  assert.deepEqual(refreshQuery('gd',list,stamp+120000),{...filters,page:1,live:false})
  const noon=stamp-10*3600000
  assert.equal(refreshQuery('gd',{...list,stamp:noon},noon+600000).page,1)
  assert.equal(refreshQuery('gd',undefined,noon),undefined)
})

test('刚取回的旧索引也会刷新，自定义日期和实时查询模式保持不变',()=>{
  const stamp=Date.now()
  const filters={province:'440000',city:'440100',period:'时间区间',start:'2026-08-01',end:'2026-08-31',keyword:'食材配送'}
  const list={items:[],filters,stamp,cachedAt:Math.floor(stamp/1000)-3600}
  assert.deepEqual(refreshQuery('gd',list,stamp),{...filters,page:1,live:false})
  assert.ok(refreshQuery('gd',{...list,live:true},stamp).live)
})

test('全国查询固定主题、页码，清除不适用的日期和地区选项',()=>{
  const params=nationalQuery({keyword:'物业',page:9,period:'近三月',start:'2026-02-01',end:'2026-03-01'})
  assert.deepEqual(params,{keyword:'食材配送',page:1,period:'近三月',start:'',end:''})
  assert.equal(platforms('440000','440300')['124403004557484022'],'深圳市政府采购中心')
  assert.ok(!platforms('440000','440100')['124403004557484022'])
  assert.deepEqual(platforms('',''),{})
})

test('千里马复用解析好的关键词、地区和附件条件',()=>{
  const params={terms:['学校','食材配送'],area:'深圳市',days:7,page:1,annex:true}
  assert.deepEqual(refreshQuery('qlm',{...params,stamp:0,items:[]}),{...params,q:'学校 食材配送'})
})

test('ZIP 中只提供可分析的单个原件，保留中文文件名',async()=>{
  const pdf=strToU8('%PDF-1.7')
  const docx=zipSync({'word/document.xml':strToU8('<doc/>')})
  const archive=zipSync({'磋商文件.pdf':pdf,'附件/磋商文件.docx':docx,
    '附件/报价.xlsx':pdf,'__MACOSX/._项目.pdf':pdf,'~$文档.docx':pdf})
  const docs=await listDocuments(new Blob([archive]))
  assert.deepEqual(docs.map(d=>d.name),['磋商文件.pdf','附件/磋商文件.docx'])
  const chosen=await docs[1].read()
  assert.equal(chosen.name,'磋商文件.docx')
  assert.deepEqual(new Uint8Array(await chosen.arrayBuffer()),docx)
})

test('损坏的 ZIP 不提交分析',async()=>{
  await assert.rejects(()=>listDocuments(new Blob(['not a zip'])))
})

