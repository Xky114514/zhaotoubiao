// Keep documents on the device. List only metadata until the user opens a task.
let connection
function database(){
  if(!connection) connection=new Promise((resolve,reject)=>{
    const request=indexedDB.open('bid-studio',1)
    request.onupgradeneeded=()=>{
      request.result.createObjectStore('summaries',{keyPath:'id'})
      request.result.createObjectStore('jobs',{keyPath:'id'})
    }
    request.onsuccess=()=>resolve(request.result)
    request.onerror=()=>reject(request.error)
    request.onblocked=()=>reject(Error('浏览器存储被占用'))
  })
  return connection
}
async function transact(stores,mode,callback){
  const db=await database()
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(stores,mode)
    tx.onerror=tx.onabort=()=>reject(tx.error||Error('浏览器存储不可用'))
    const result=callback(tx)
    tx.oncomplete=()=>resolve(result?.result)
  })
}
export const listRecords=()=>transact(['summaries'],'readonly',tx=>tx.objectStore('summaries').getAll())
export const readRecord=id=>transact(['jobs'],'readonly',tx=>tx.objectStore('jobs').get(id))
export function summary(j){
  return {id:j.id,file:j.file,project:j.project||j.report?.name,step:j.step,updated:j.updated,temporary:j.temporary,synced:j.synced}
}
export function saveRecord(j){
  const {url,temporary,...data}=j
  return transact(['jobs','summaries'],'readwrite',tx=>{
    tx.objectStore('jobs').put(data)
    tx.objectStore('summaries').put(summary(data))
  })
}
export function removeRecord(id){
  return transact(['jobs','summaries'],'readwrite',tx=>{
    tx.objectStore('jobs').delete(id)
    tx.objectStore('summaries').delete(id)
  })
}
