import {historyRows,submitFile} from './agent.js'
import {listRecords,readRecord,saveRecord,removeRecord,summary} from './records.js'
const jobs=new Map()
const originalURL=src=>URL.createObjectURL(new Blob([src],{type:/\.pdf$/i.test(src.name)?'application/pdf':'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}))
let listing,lastList=0
const cloud=(action,id,record)=>post('/api/history',{action,id,record})
async function sync(j){
 const {id,file,project,report,config,draft,step,note,collectionId,attachmentId,collectionSource}=j
 const result=await cloud('save',id,{file,project,report,config,draft,step,note,collectionId,attachmentId,collectionSource})
 j.updated=result.updated
 j.synced=true
 lastList=0
}
async function persist(j){
 j.updated=Date.now()
 if(j.report&&!j.offline&&['done','ready'].includes(j.step)){
  try{await sync(j)}catch{j.synced=false}
 }
 try{await saveRecord(j);j.temporary=false}
 catch{j.temporary=true}
}
export const source=id=>id==='longhua'?'/longhua.pdf':jobs.get(id).url
export const download=async j=>(await import('./word.js')).exportDoc(j)
async function post(url,input){
 const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json','X-Bid':'web'},body:JSON.stringify(input)})
 const obj=await r.json().catch(()=>({}))
 if(!r.ok)throw Error(obj.error||obj.detail||'服务暂时不可用，请稍后重试')
 return obj
}
export async function client(path,body,progress){
 if(path.startsWith('/api/collection/foodcloud/projects')){
  const url=new URL(path,location.origin)
  return post('/api/collection',{action:'ygpList',query:url.search})
 }
 if(path==='/api/collection')return post(path,body)
 if(path==='/api/search')return post(path,body)
 if(path==='/api/jobs'){
  let records=[],temporary=false
  try{records=await listRecords()}catch{temporary=true}
  if(body?.refresh||!listing||Date.now()-lastList>15000){
   lastList=Date.now()
   listing=cloud('list').catch(()=>null)
  }
  const [remote,agents]=await Promise.all([listing,historyRows().catch(()=>null)])
  const rows=new Map((remote?.rows||[]).map(x=>[x.id,{...x,synced:true}]))
  function merge(row){
   const stored=rows.get(row.id)
   if(remote&&row.synced&&(!stored||stored.updated>row.updated)&&!['parse','write'].includes(row.step)){
    jobs.delete(row.id)
    return
   }
   rows.set(row.id,row)
  }
  records.forEach(merge)
  for(const j of jobs.values())if(j.id!=='longhua')merge(summary(j))
  return {agentUnavailable:!agents,rows:[...(agents||[]),...rows.values()].sort((a,b)=>b.updated-a.updated),model:'多 Agent 分析',demo:true,temporary,unavailable:!remote}
 }
 if(path==='/api/upload')return submitFile(body,progress)
 const [,,,id,op,n]=path.split('/')
 if(op==='remove'&&id!=='longhua'){
  const record=jobs.get(id)
  if(['parse','write'].includes(record?.step))throw Error('请等任务结束后再删除')
  const saved=record||await readRecord(id).catch(()=>null)
  if(!saved||saved.synced){
   await cloud('delete',id)
   lastList=0
  }
  if(saved)await removeRecord(id)
  if(record)URL.revokeObjectURL(record.url)
  jobs.delete(id)
  return
 }
 if(id==='longhua'&&!jobs.has(id))jobs.set(id,{...await (await fetch('/demo.json')).json(),id,step:'done',file:'龙华食堂配送.pdf'})
 if(!jobs.has(id)){
  let saved=await readRecord(id).catch(()=>null)
  if(!saved||saved.synced){
   const remote=await cloud('read',id)
   saved={...saved,...remote,synced:true}
  }
  if(saved)jobs.set(id,{...saved,url:saved.src?originalURL(saved.src):null})
 }
 const j=jobs.get(id)
 if(j&&['parse','write'].includes(j.step))Object.assign(j,{step:'error',msg:'旧任务已停止，请使用多 Agent 重新分析。'})
 if(!j)throw Error('任务已清空，请重新导入')
 if(op==='sync'){
  await sync(j)
  await saveRecord(j)
  return j
 }
 if(op==='page')return j.pages[+n-1]
 if(op==='retry'||op==='write'){
  if(!j.src)throw Error('请重新导入原件后分析')
  const form=new FormData()
  form.append('file',j.src)
  form.append('source','历史重分析')
  for(const k of ['project','collectionId','attachmentId','collectionSource'])if(j[k])form.append(k,j[k])
  return submitFile(form,progress)
 }
 if(op==='edit'){
  body.forEach((text,i)=>j.draft[i].body=text)
  if(j.src)await persist(j)
  else await sync(j)
 }
 return j
}
