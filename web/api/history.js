import {del,put} from '@vercel/blob'
import {BASE,protectedApi,readJson,writeJson} from '../access.js'

const indexPath=BASE+'history/index.json'
const path=id=>BASE+'history/jobs/'+id+'.json'
async function changeIndex(id,row){
  for(let i=0;i<3;i++){
    const index=await readJson(indexPath)
    const rows=(index?.data||[]).filter(x=>x.id!==id)
    if(row)rows.unshift(row)
    try{return await writeJson(indexPath,rows,index?.etag)}
    catch(e){if(i===2)throw e}
  }
}

async function history(req,res){
  const {action,id,record}=req.body||{}
  try{
    if(action==='list')return res.json({rows:(await readJson(indexPath))?.data||[]})
    if(typeof id!=='string'||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id))return res.status(400).end()
    if(action==='read'){
      const stored=await readJson(path(id))
      if(!stored)return res.status(404).json({error:'历史记录不存在'})
      return res.json(stored.data)
    }
    if(action==='delete'){
      await changeIndex(id,null)
      await del(path(id))
      return res.json({ok:true})
    }
    if(action!=='save'||!record?.report||typeof record.file!=='string'||!['ready','done'].includes(record.step))
      return res.status(400).json({error:'无效的分析记录'})
    const {file,step,report,draft,config,note}=record
    const row={id,file:file.slice(0,500),step,updated:Date.now(),project:String(record.project||report.name||'').slice(0,400)}
    if(/^[0-9a-f]{24}$/.test(record.collectionId)&&['food','foodcloud'].includes(record.collectionSource)){
      row.collectionId=record.collectionId
      row.collectionSource=record.collectionSource
      if(/^[0-9a-f]{64}$/.test(record.attachmentId))row.attachmentId=record.attachmentId
    }
    const json=JSON.stringify({...row,report,draft,config,note})
    if(Buffer.byteLength(json)>3500000)return res.status(413).json({error:'报告过大，仅保留在本机'})
    await put(path(id),json,{access:'private',addRandomSuffix:false,allowOverwrite:true,contentType:'application/json'})
    await changeIndex(id,row)
    return res.json(row)
  }catch(e){
    console.error('history store',e.name)
    return res.status(503).json({error:'暂时无法同步账号历史'})
  }
}
export default protectedApi(history)
