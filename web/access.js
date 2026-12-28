import {createHash,randomBytes,scrypt,timingSafeEqual} from 'node:crypto'
import {promisify} from 'node:util'
import {get,put} from '@vercel/blob'

const derive=promisify(scrypt)
export const ACCOUNT='123456'
export const COOKIE='__Host-bid'
export const TTL=12*3600
export const BASE='bid-studio/v1/owner/'
const accountPath=BASE+'access.json'

export async function readJson(path){
  const result=await get(path,{access:'private',useCache:false})
  if(!result)return null
  if(result.statusCode!==200)throw Error('Storage unavailable')
  return {data:await new Response(result.stream).json(),etag:result.blob.etag}
}
export async function writeJson(path,data,etag){
  return put(path,JSON.stringify(data),{access:'private',contentType:'application/json',
    addRandomSuffix:false,allowOverwrite:!!etag,...(etag?{ifMatch:etag}:{})})
}
export function hash(text){
  return createHash('sha256').update(text).digest('hex')
}
export async function passwordHash(password,salt=randomBytes(16).toString('hex')){
  const digest=await derive(password,salt,64,{N:131072,r:8,p:1,maxmem:256*1024*1024})
  return salt+':'+digest.toString('hex')
}
export async function matches(password,value){
  if(typeof password!=='string'||!password||password.length>128)return false
  const actual=await passwordHash(password,value.split(':')[0])
  return actual.length===value.length && timingSafeEqual(Buffer.from(actual),Buffer.from(value))
}
export async function loadAccount(){
  const exists=await readJson(accountPath)
  if(exists)return exists
  const verifier=process.env.BID_INITIAL_HASH?.trim()
  if(!/^[a-f0-9]{32}:[a-f0-9]{128}$/.test(verifier))throw Error('Missing account configuration')
  return {data:{verifier,initial:true,sessions:[],failures:[]}}
}
export async function saveAccount(account){
  return writeJson(accountPath,account.data,account.etag)
}
export function ticket(req){
  const token=(req.headers.cookie||'').split(/;\s*/).find(s=>s.startsWith(COOKIE+'='))?.slice(COOKIE.length+1)
  if(token && /^[a-f0-9]{64}$/.test(token))return hash(token)
}
export function active(account,id){
  return account.sessions.find(s=>s.id===id && s.expires>Date.now())
}
export function protectedApi(handler){
  return async (req,res)=>{
    res.setHeader('Cache-Control','private, no-store')
    if(req.method!=='POST'||req.headers['x-bid']!=='web')return res.status(403).end()
    return handler(req,res)
  }
}
