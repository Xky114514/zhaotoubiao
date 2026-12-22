import {extract} from './files.js'
const jobs=new Map()
export const source=id=>id==='longhua'?'/longhua.pdf':jobs.get(id).url
export const download=async j=>(await import('./word.js')).exportDoc(j)
const topics={
 '项目概况':/项目名称|项目编号|预算金额|最高限价|投标截止|开标时间/,
 '资格审查':/资格要求|资格条件|特定资格|许可证|资质要求|资格性审查|联合体/,
 '采购需求':/采购需求|技术要求|项目需求|服务范围|交货期|配送时间|服务要求|技术规格/,
 '商务条款':/付款方式|支付方式|结算方式|服务期限|履约保证金|验收标准|违约责任/,
 '评分办法':/评分标准|评分细则|分值|得分|评分因素|评审标准|评分项|评标方法/,
 '无效投标':/废标|投标无效|无效投标|否决投标|符合性审查|不得出现|不予受理|实质性条款/,
 '材料与格式':/投标文件格式|文件夹\/文件名称|投标文件组成|证明材料|签字盖章|必须提供|须提供|投标函/
}
async function post(url,input){
 const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json','X-Bid':'web'},body:JSON.stringify(input)})
 const obj=await r.json().catch(()=>({}))
 if(!r.ok)throw Error(obj.error||obj.detail||'服务暂时不可用，请稍后重试')
 return obj
}
function local(j,reason){
 j.fallback=true
 j.note=reason+'。使用浏览器规则提取或生成，标注为本地的章节需补写和核对。'
}
async function model(j,kind,input){
 if(j.offline||j.fallback)return
 try{
  const {data,remaining}=await post('/api/model',{kind,input})
  j.remaining=remaining
  return data
 }catch(e){local(j,e.message)}
}
const valid=(n,pages)=>Number.isInteger(+n)&&+n>=1&&+n<=pages.length
async function analyze(j){
 const p=j.pages
 const groups={},summary=[]
 const chosen=new Set([1,2,3,4])
 for(const page of p)if(/文件夹\/文件名称|^投标文件格式|第.{1,4}章\s*投标文件格式/m.test(page.text))chosen.add(page.n)
 for(const [label,re] of Object.entries(topics)){
  const found=[]
  for(const {n,text} of p){
   const i=text.search(re)
   if(i>=0)found.push({n,quote:text.slice(Math.max(0,i-35),i+260),score:text.match(new RegExp(re.source,'g')).length})
  }
  groups[label]=found.sort((a,b)=>b.score-a.score)
  for(const x of found.slice(0,2))chosen.add(x.n)
  if(found.length)summary.push({label,n:found[0].n,text:found[0].quote})
 }
 const material=Object.fromEntries([...chosen].filter(n=>p[n-1]).slice(0,23).map(n=>[n,p[n-1].text.slice(0,1550)]))
 const info=await model(j,'report',material)
 const full=p.slice(0,12).map(x=>x.text).join('\n')
 const value=(key,pattern,fallback='未明确')=>typeof info?.[key]==='string'&&info[key]&&info[key]!=='未明确'?info[key].slice(0,180):full.match(pattern)?.[1].trim()||fallback
 const list=Array.isArray(info?.outline)?info.outline.filter(x=>typeof x==='string'&&x.trim()).slice(0,100):[]
 const items=Array.isArray(info?.summary)?info.summary.filter(x=>x&&material[x.n]&&valid(x.n,p)&&typeof x.text==='string').map(x=>({...x,n:Number(x.n)})):[]
 j.report={count:p.length,unit:/\.pdf$/i.test(j.file)?'页':'段',chars:p.reduce((s,x)=>s+x.text.length,0),ocr:p.filter(x=>x.ocr).length,empty:p.filter(x=>!x.text).map(x=>x.n),groups,
  name:value('name',/项目名称\s*[:：]\s*([^\n]{2,95})/,j.project||j.file.replace(/\.\w+$/,'')),
  buyer:value('buyer',/采购人(?:名称)?\s*[:：]\s*([^\n]{2,80})/),
  number:value('number',/项目编号\s*[:：]\s*([^\n]{2,80})/),
  budget:value('budget',/(?:预算金额|最高限价)\s*[:：]\s*([^\n]{1,80})/),
  deadline:value('deadline',/投标截止时间\s*[:：]\s*([^\n]{1,80})/),
  summary:items.length?items:summary,formatPage:valid(info?.formatPage,p)?Number(info.formatPage):0,
  outline:list.length?list:['投标函','投标人资格及证明材料','报价明细','技术与服务方案','商务条款响应表','评分响应及佐证清单','实质性条款自查']}
}
function template(j,title){
 const {config:c,report:r}=j
 const group=/报价|投标函/.test(title)?'项目概况':/资格|证明|业绩/.test(title)?'资格审查':/商务/.test(title)?'商务条款':/评分/.test(title)?'评分办法':/实质|自查/.test(title)?'无效投标':'采购需求'
 const evidence=r.groups[group].slice(0,2)
 const text=title.includes('投标函')?'致 '+r.buyer+'\n'+(c.company||'【待补充：投标单位】')+'拟参加“'+c.name+'”（'+r.number+'）的投标。投标有效期、签署人和日期【待补充】。':title.includes('报价')?'报价单位　'+(c.company||'【待补充】')+'\n报价口径、数量、单价及税费【待补充】\n投标总报价【待补充】':'针对“'+c.name+'”项目，请按原件逐项填写'+title+'。'
 return {title,body:[text,...evidence.map(x=>'招标原文摘录（第 '+x.n+' '+r.unit+'）\n'+x.quote+'\n响应说明【待补充】\n证明材料及偏离情况【待补充】')].join('\n\n'),refs:evidence.map(x=>x.n),local:true}
}
async function compose(j){
 const {outline,name,company}=j.config,r=j.report
 const draft=[]
 for(let i=0;i<outline.length;i+=4){
  j.msg='正在编写第 '+(i+1)+' 至 '+Math.min(i+4,outline.length)+' 章';j.pct=Math.round(100*i/outline.length)
  const requested=outline.slice(i,i+4)
  const words=new Set(requested.flatMap(t=>Array.from(t.matchAll(/(?=([\u4e00-\u9fff]{2}))/g),m=>m[1])))
  const ranked=j.pages.map(p=>({p,score:[...words].filter(w=>p.text.includes(w)).length+requested.filter(h=>p.text.includes(h)).length*8})).sort((a,b)=>b.score-a.score)
  const evidence=Object.fromEntries(ranked.slice(0,8).map(({p})=>[p.n,p.text.slice(0,1900)]))
  const data=await model(j,'write',{name,company,requested,number:r.number,buyer:r.buyer,summary:r.summary.slice(0,12),evidence})
  requested.forEach((title,k)=>{
   const x=data?.sections?.[k]
   if(typeof x?.body==='string'&&x.body.trim()&&data.sections.length===requested.length)draft.push({title,body:x.body,refs:Array.isArray(x.refs)?x.refs.filter(n=>valid(n,j.pages)&&evidence[n]).map(Number):[]})
   else {if(!j.fallback)local(j,'部分章节未取得模型结果');draft.push(template(j,title))}
  })
 }
 j.draft=draft
}
function run(j,phase){
 Object.assign(j,{step:phase,phase,pct:1,msg:'正在准备文件',fallback:false,note:''})
 if(j.offline)local(j,'已选择仅在浏览器处理')
 ;(async()=>{
  if(phase==='parse'){
   j.pages=await extract(j.src,(pct,msg)=>Object.assign(j,{pct,msg}))
   Object.assign(j,{pct:80,msg:'正在提取条款和投标目录'})
   await analyze(j);j.step='ready'
  }else{await compose(j);j.step='done'}
 })().catch(e=>Object.assign(j,{step:'error',msg:'处理未完成，请检查文件或重新导入。'+e.message}))
 return j
}
export async function client(path,body){
 if(path==='/api/search')return post(path,body)
 if(path==='/api/jobs')return {rows:[...jobs.values()].filter(x=>x.id!=='longhua').reverse(),model:'DeepSeek · 15 次/天',demo:true}
 if(path==='/api/upload'){
  const src=body.get('file'),id=crypto.randomUUID()
  const j={id,src,file:src.name,project:body.get('project'),url:URL.createObjectURL(new Blob([src],{type:/\.pdf$/i.test(src.name)?'application/pdf':'application/vnd.openxmlformats-officedocument.wordprocessingml.document'})),offline:body.get('offline')==='1'}
  jobs.set(id,j);return run(j,'parse')
 }
 const [,,,id,op,n]=path.split('/')
 if(id==='longhua'&&!jobs.has(id))jobs.set(id,{...await (await fetch('/demo.json')).json(),id,step:'done',file:'龙华食堂配送.pdf'})
 const j=jobs.get(id)
 if(!j)throw Error('任务已清空，请重新导入')
 if(op==='page')return j.pages[+n-1]
 if(op==='retry')return run(j,j.phase)
 if(op==='write'){j.config=body;return run(j,'write')}
 if(op==='edit')body.forEach((text,i)=>j.draft[i].body=text)
 return j
}
