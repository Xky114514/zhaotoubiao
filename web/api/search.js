import {protectedApi} from '../access.js'
const today=()=>new Date(Date.now()+28800000).toISOString().slice(0,10)
async function search(args){
 const headers={Accept:'application/json, text/event-stream','Content-Type':'application/json'}
 const signal=AbortSignal.timeout(22000)
 async function rpc(id,method,params={}){
  const r=await fetch('https://aimcp.qianlima.com/mcp',{method:'POST',headers,signal,body:JSON.stringify({jsonrpc:'2.0',id,method,params})})
  if(!r.ok)throw Error('upstream '+r.status)
  const sid=r.headers.get('mcp-session-id')
  if(sid)headers['mcp-session-id']=sid
  const raw=await r.text()
  if(id)return JSON.parse(raw.trim().startsWith('{')?raw:raw.split('data:').pop().trim()).result
 }
 await rpc(1,'initialize',{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'BidDesk',version:'1.1'}})
 await rpc(undefined,'notifications/initialized')
 const raw=await rpc(2,'tools/call',{name:'search_free_projects',arguments:args})
 const {mcp,apiResponse}=JSON.parse(raw.content[0].text)
 const items=apiResponse?.data?.list
 if(!Array.isArray(items)&&mcp?.resultCount!==0)throw Error('no list')
 return {items:(items||[]).map(x=>Object.fromEntries(['title','areaName','budgetAmount','purchasingUnit','publishTime','infoType'].map(k=>[k,x[k]]))),total:mcp.resultCount,more:!!mcp.nextPage}
}
export function interpret(q){
 const dur=q.match(/(?:最近|近|过去)\s*(一个月|一周|\d+\s*天)/)?.[1]
 const days=dur==='一个月'?30:dur==='一周'?7:parseInt(dur)||0
 let area=q.match(/深圳|广州|东莞|佛山|惠州|中山|珠海|汕头|江门|湛江|北京|上海|天津|重庆|杭州|南京|武汉|成都|厦门|苏州|长沙|西安|宁波|郑州|青岛|大连|南宁|济南|福州|昆明|合肥|哈尔滨|南昌|沈阳|长春|海口|贵阳|太原|西宁|兰州|石家庄/)?.[0]
 if(area)area+='市'
 else area=q.match(/广东|江苏|浙江|山东|福建|湖南|湖北|四川|江西|安徽|陕西|河南|河北|黑龙江|吉林|辽宁|海南|贵州|云南|甘肃|山西|青海|广西|新疆|西藏|内蒙古|宁夏/)?.[0]||''
 let key=q.replace(/(?:最近|近|过去)\s*(一个月|一周|\d+\s*天)/g,'').replace(/广东省?|帮我|请帮忙|查找|搜索|查询|找一下|看看|全国|地区|招标公告|招标项目|项目$|招标$|^找/g,'')
 if(area)key=key.replace(area.replace(/市$/,''),'').replace(/^[省市]/,'')
 const terms=key.replace(/学校|食堂|医院|小学|中学/g,' $& ').split(/[\s的，,、]+/).filter(Boolean).slice(0,5)
 return {area,days,terms}
}
export async function handleRequest(req,res){
 if(req.method!=='POST'||req.headers['x-bid']!=='web')return res.status(403).end()
 const b=req.body||{}
 if(typeof b.q!=='string'||b.q.length>150)return res.status(400).end()
 const p=interpret(b.q)
 const terms=b.terms||p.terms,area=b.area??p.area,days=Number(b.days||p.days),page=Number(b.page||1),annex=!!b.annex
 if(!Array.isArray(terms)||!terms.length||terms.length>5||terms.some(t=>typeof t!=='string'||!t||t.length>80)||typeof area!=='string'||area.length>40||!Number.isInteger(days)||days>3650||days<0||!Number.isInteger(page)||page<1||page>100)return res.status(400).json({detail:'请加入业务关键词，例如食材配送'})
 const args={keywordGroups:terms.map(t=>({keywords:[t],matchScopes:[2,9,8]})),currentPage:page,infoTypes:{'0':[3,4]},sortType:1}
 if(annex)args.hasAnnex=1
 if(area)args.areaNames=[area]
 if(days){args.endTime=today();args.beginTime=new Date(Date.parse(args.endTime)-(days-1)*86400000).toISOString().slice(0,10)}
 try{return res.json({...await search(args),terms,area,days,page,annex})}
 catch(e){console.warn('Search unavailable',e.name);return res.status(502).json({detail:'千里马未返回结果，请检查地区、关键词或稍后再试。'})}
}
export default protectedApi(handleRequest)
