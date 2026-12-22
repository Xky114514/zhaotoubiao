import {get,put,BlobPreconditionFailedError} from '@vercel/blob'
export const today=()=>new Date(Date.now()+28800000).toISOString().slice(0,10)
export async function reserve(store={get,put}, day=today()){
 const path='quota/'+day+'.json'
 for(let i=0;i<5;i++){
  const old=await store.get(path,{access:'private',useCache:false})
  if(old && (old.statusCode!==200||!old.blob.etag)) throw Error('quota unavailable')
  const used=old ? (await new Response(old.stream).json()).used : 0
  if(!Number.isInteger(used)||used<0) throw Error('invalid quota')
  if(used>=15) return null
  try {
   await store.put(path,JSON.stringify({used:used+1}),{
    access:'private',contentType:'application/json',addRandomSuffix:false,
    ...(old?{allowOverwrite:true,ifMatch:old.blob.etag}:{allowOverwrite:false})
   })
   return 14-used
  } catch(e) {
   if(!(e instanceof BlobPreconditionFailedError || /already exists|precondition/i.test(e.message)))throw e
  }
 }
 throw Error('quota busy')
}
