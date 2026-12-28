// Local FastAPI and the web build share this search and attachment flow.
import regions from './gd/regions.json' with {type:'json'}
const GD = '全国公共资源交易平台'
const YGP = '广东省公共资源交易平台（粤公平）'
const SUBJECT = '食材配送'
const PERIODS = ['当天','近三天','近十天','近一月','近三月','时间区间']
const INFO_TYPES = ['不限','交易公告','成交公示']
const YGP_INFO_TYPES = ['不限','招标公告','更正公告','成交公示']
const YGP_CITIES = [
  ['44','广东省全省'],['440300','深圳市'],['440100','广州市'],['441900','东莞市'],
  ['440600','佛山市'],['440400','珠海市'],['441300','惠州市'],['442000','中山市'],
  ['440700','江门市'],['440800','湛江市'],['440500','汕头市'],
]
const LIMIT = 20
const initialFilters = () => ({keyword:SUBJECT,province:'440000',city:'',platform:'',infoType:'不限',period:'近三月',start:'',end:''})
const cities = province => regions.cities[province] || {}
export function platforms(province,city){
  const codes=city?[city]:Object.keys(cities(province))
  if(!codes.length && province)codes.push(province)
  return Object.assign({},...codes.map(code=>regions.platforms[code]))
}
export function nationalQuery(f){
  const custom=f.period==='时间区间'
  return {...f,keyword:SUBJECT,page:1,start:custom?f.start:'',end:custom?f.end:''}
}
const MAX = 300 * 1024 ** 2
const REFRESH_MS = 10*60*1000
function publicationTime(item){
  const value=String(item.ref?.publishDate || item.publishTime || '').trim()
  if(/^\d{10}$/.test(value))return Number(value)*1000
  if(/^\d{13}$/.test(value))return Number(value)
  const compact=value.match(/^(\d{4})(\d\d)(\d\d)(?:(\d\d)(\d\d)(\d\d))?$/)
  if(compact){
    const [,year,month,day,hour=0,minute=0,second=0]=compact
    return Date.UTC(+year,month-1,+day,hour-8,+minute,+second)
  }
  const local=value.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d\d)(?::(\d\d))?)?$/)
  if(local){
    const [,year,month,day,hour=0,minute=0,second=0]=local
    return Date.UTC(+year,month-1,+day,hour-8,+minute,+second)
  }
  const time=Date.parse(value)
  return Number.isFinite(time)?time:-Infinity
}
export function newestFirst(items){
  return items.sort((a,b)=>publicationTime(b)-publicationTime(a))
}
const chinaDay = ms => Math.floor((ms + 8*3600000)/86400000)

// Only replay the last submitted search. The form may already contain unsent edits.
export function refreshQuery(source, list, now=Date.now()){
  if(!list || !Array.isArray(list.items))return
  const stamp=Number(list.stamp)||0
  const asOf=Math.min(stamp,Number(list.cachedAt)*1000||stamp)
  const nextDay=chinaDay(stamp)!==chinaDay(now)
  if(now>=asOf && now-asOf<REFRESH_MS && chinaDay(asOf)===chinaDay(now))return
  const page=nextDay?1:list.page||1
  if(source==='gd'){
    if(!list.filters?.keyword)return
    return nationalQuery({...list.filters,live:!!list.live})
  }
  if(!list.terms?.length)return
  return {q:list.terms.join(' '),terms:list.terms,area:list.area,days:list.days,page,annex:!!list.annex}
}
const supports = name => /\.(pdf|docx)$/i.test(name)
const $ = selector => document.querySelector(selector)
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]))
const options = (values, current) => values.map(v => '<option'+(v===current?' selected':'')+'>'+esc(v)+'</option>').join('')
const yuan = v => Number(v)>0 ? (+v>=10000 ? (+v/10000).toLocaleString('zh-CN',{maximumFractionDigits:4})+' 万元' : Number(v).toLocaleString()+' 元') : '未披露'
const qlmSite = 'https://search.vip.qianlima.com/openTender.html#?newAreas=5&tabindex=1'
const gdSite = 'https://www.ggzy.gov.cn/deal/dealList.html'
const regionOptions = (values,current) => '<option value="">不限</option>'+Object.entries(values).map(([id,name])=>`<option value="${esc(id)}"${id===current?' selected':''}>${esc(name)}</option>`).join('')
function originalSearch(f){
  const url=new URL(gdSite)
  const params={FINDTXT:SUBJECT,DEAL_PROVINCE:f.province,DEAL_CITY:f.city,DEAL_PLATFORM:f.platform,
    DEAL_STAGE:['','0001','0002'][INFO_TYPES.indexOf(f.infoType)],DEAL_TIME:f.period==='时间区间'?'':('0'+(PERIODS.indexOf(f.period)+1))}
  for(const [k,v] of Object.entries(params))if(v)url.searchParams.set(k,v)
  return url.href
}

export async function listDocuments(blob) {
  const {ZipReader,BlobReader,BlobWriter} = await import('./zip-reader.js')
  const archive = new ZipReader(new BlobReader(blob), {useWebWorkers:false})
  const documents = []
  try {
    let count=0
    for await (const entry of archive.getEntriesGenerator()) {
      if (++count > 2000) throw Error('压缩包内文件过多，请下载后手动选择文件。')
      if (entry.directory || entry.encrypted || entry.uncompressedSize > MAX || !entry.uncompressedSize) continue
      let name = entry.filename
      if (!entry.filenameUTF8 && entry.rawFilename) name = new TextDecoder('gb18030').decode(entry.rawFilename)
      name = name.replaceAll('\\','/')
      if (!supports(name) || /(^|\/)(?:__MACOSX\/|\.{2}\/|~\$|\._)/.test(name)) continue
      documents.push({name, read:async()=>{
        const content = await entry.getData(new BlobWriter(), {checkSignature:true, useWebWorkers:false})
        if (content.size > MAX || content.size !== entry.uncompressedSize) throw Error('解压文件大小异常')
        return new File([content],name.split('/').pop())
      }})
    }
    return documents
  } finally {
    await archive.close()
  }
}

export function tenders({client,api,icon,btn,link,showDialog,upload,openJob,toast,home,onFind,onResults,onPicker}) {
  const modal = $('#modal')
  let source = 'gd'
  try { if(localStorage.getItem('bid.source')==='qlm') source='qlm' } catch {}
  const gd = () => source==='gd'
  const collectionSource = s=>s==='foodcloud'||(s==='food'&&client==='local')
  const food = () => collectionSource(source)
  const catalog = () => '/api/collection/'+source
  try { const pick=localStorage.getItem('bid.source'); if(collectionSource(pick))source=pick } catch {}
  let results, lastQuery, lastFile, currentDetail, active=false, position=0
  let background, revision=0, failedList, retryAt=0
  const saved={}, requests={}, key=s=>s==='gd'?'bid.search.ggzy.2':'bid.search.3.'+s
  const filters = {
    food:{keyword:SUBJECT,days:90,city:'44',infoType:'不限'},
    foodcloud:{keyword:SUBJECT,days:90,city:'44',infoType:'招标公告'},
    gd:initialFilters(),
    qlm:{keyword:'',days:0},
  }
  const remember = () => {
    if(!active || !$('#q')) return
    const f=filters[source]
    if(gd()){
      f.keyword=$('#q').value.trim()||SUBJECT
      for(const id of ['province','city','platform','period','infoType','start','end'])f[id]=$('#'+id).value
    }else if(food()){
      f.keyword=$('#q').value.trim()
      f.days=Number($('#days')?.value||0)
      f.city=$('#ygpCity')?.value||'44'
      f.infoType=$('#ygpType')?.value||'不限'
    }else{
      f.keyword=$('#q').value.trim()
      f.days=Number($('#days').value)
    }
  }

  function save(s,state){
    saved[s]=state
    try{
      // No document bodies, promises or attachment contents in search storage.
      localStorage.setItem(key(s),JSON.stringify(state,(k,v)=>['pending','loaded'].includes(k)?undefined:v))
    }catch{}
  }
  function capture(){
    if(!active)return
    remember()
    position=window.scrollY
    save(source,{filters:{...filters[source]},results,position})
    return {source,waiting:!!requests[source],filters:{...filters[source]},position,results:results && {...results,
      items:results.items.map(({pending,loaded,...row})=>row)}}
  }
  function restore(s,state,detailIndex){
    source=collectionSource(s)?s:s==='qlm'?'qlm':'gd'
    try{localStorage.setItem('bid.source',source)}catch{}
    if(!state || state.waiting){
      state=saved[source]
      if(!state)try{state=JSON.parse(localStorage.getItem(key(source)))}catch{}
    }
    if(gd() && state && state.filters?.province===undefined)state=null
    if(state?.filters)Object.assign(filters[source],state.filters)
    if(gd() && !filters.gd.keyword)filters.gd.keyword=SUBJECT
    results=state?.results
    if(results?.stamp && saved[source]?.results?.stamp===results.stamp)results=saved[source].results
    const selected=results?.items?.[detailIndex]
    if(results?.items){
      if(!gd())newestFirst(results.items)
    }
    position=state?.position||0
    lastQuery=null
    return selected?results.items.indexOf(selected):undefined
  }
  restore(source)

  function hero() {
    const f=filters[source]
    const examples=['广东食材配送','深圳学校食堂','广州物业服务','生鲜冷链运输']
    return `
      <section class="hero">
        <div class="between wrap hero-title"><h1>${gd()?'查询交易信息':food()?'广东政府采购公告':'今天想找什么项目？'}</h1>
          <label class="source-label">数据源 <select id="source" aria-label="数据源">
            <option value="gd">${GD}</option>
            <option value="foodcloud">${YGP}</option>
            <option value="qlm">千里马</option>
          </select></label>
        </div>
        ${gd()?`
        <form id="search" class="national-search">
          <div class="national-filters">
            <label>搜索关键词<span class="fixed-topic"><input id="q" value="${esc(f.keyword||SUBJECT)}" maxlength="80" placeholder="输入关键词，如食材配送" aria-label="搜索关键词"></span></label>
            <label>发布时间<select id="period">${options(PERIODS,f.period)}</select></label>
            <label>信息类型<select id="infoType">${options(INFO_TYPES,f.infoType)}</select></label>
            <label>省份<select id="province">${regionOptions(regions.provinces,f.province)}</select></label>
            <label>市<select id="city">${regionOptions(cities(f.province),f.city)}</select></label>
            <label>来源平台<select id="platform">${regionOptions(platforms(f.province,f.city),f.platform)}</select></label>
          </div>
          <div class="custom-dates" hidden><label>开始日期 <input id="start" type="date" value="${esc(f.start)}"></label>
            <label>结束日期 <input id="end" type="date" value="${esc(f.end)}"></label></div>
          <div class="between national-footer"><small>支持自定义关键词、多维地区筛选与翻页查询</small>
            <button class="primary" id="go">${icon('search')}搜索项目</button></div>
        </form>`:food()?`
        <p>直连广东省公共资源交易平台（粤公平），支持关键词、地市、公告类型与翻页实时检索及附件获取。</p>
        <form id="search"><div class="ygp-filters">
          <input id="q" aria-label="搜索项目" maxlength="150" placeholder="输入关键词，如 食材配送、学校食堂" value="${esc(f.keyword||SUBJECT)}">
          <select id="ygpCity" aria-label="地市">${YGP_CITIES.map(([c,n])=>`<option value="${c}"${c===f.city?' selected':''}>${n}</option>`).join('')}</select>
          <select id="ygpType" aria-label="公告类型">${options(YGP_INFO_TYPES,f.infoType||'不限')}</select>
          <select id="days" aria-label="发布时间"><option value="0">全部时间</option><option value="30">近 30 天</option><option value="90">近 90 天</option></select>
          <button class="primary" id="go">${icon('search')}搜索项目</button>
        </div></form>`:`
        <p>搜索千里马招标公告，或用一句话描述采购需求。</p>
        <form id="search">
          <div class="searchbox">${icon('search')}
            <input id="q" aria-label="搜索关键词" maxlength="150" placeholder="例如，最近一个月深圳学校的食材配送项目" value="${esc(f.keyword)}" required>
            <select id="days" aria-label="发布时间"><option value="0">智能识别时间</option><option value="7">近 7 天</option><option value="30">近 30 天</option><option value="90">近 90 天</option></select>
            <button class="primary" id="go">搜索项目</button>
          </div>
        </form>
        <div class="chips">试试搜索 ${examples.map(x=>btn('chip',x,'',x)).join('')}</div>`}
      </section>`
  }

  function bind() {
    active=true
    $('#source').value=source
    $('#source').onchange=e=>home(e.target.value)
    if(gd()){
      const updatePlatforms=()=>{
        const choices=platforms($('#province').value,$('#city').value)
        $('#platform').innerHTML=regionOptions(choices,'')
        $('#platform').disabled=!Object.keys(choices).length
      }
      $('#province').onchange=()=>{
        const choices=cities($('#province').value)
        $('#city').innerHTML=regionOptions(choices,'')
        $('#city').disabled=!Object.keys(choices).length
        updatePlatforms()
      }
      $('#city').onchange=updatePlatforms
      $('#city').disabled=$('#city').options.length===1
      $('#platform').disabled=$('#platform').options.length===1
      const today=new Date(Date.now()+8*3600000).toISOString().slice(0,10)
      const yearAgo=new Date(today)
      yearAgo.setUTCFullYear(yearAgo.getUTCFullYear()-1)
      const toggle=()=>{
        const custom=$('#period').value==='时间区间'
        $('.custom-dates').hidden=!custom
        for(const id of ['#start','#end']) {
          $(id).min=yearAgo.toISOString().slice(0,10)
          $(id).max=today
          $(id).disabled=!custom
          $(id).required=custom
        }
      }
      $('#period').onchange=toggle
      toggle()
    }else $('#days').value=filters[source].days
    $('#search').onsubmit=e=>{e.preventDefault(); find()}
    if(requests[source]){
      $('#go').disabled=true
      $('#results').innerHTML='<div class="panel center">正在查询招标公告…</div>'
    }else if(results) renderList()
    else if(food()) find()
    else if(!gd()&&!filters.qlm.keyword) find(1,true)
    else $('#results').innerHTML='<div class="panel center sub">点击「搜索项目」查看匹配公告</div>'
    window.scrollTo(0,position)
    queueMicrotask(refreshVisible)
  }

  async function gdRequest(body,binary=false,signal,live=false,refresh=false) {
    const headers={'X-Bid':client,'Content-Type':'application/json'}
    if(live)headers['X-Bid-Live']='1'
    if(refresh)headers['X-Bid-Refresh']='1'
    const payload=binary?{ref:body.ref,rowGuid:body.rowGuid,fileName:body.fileName}:{...body}
    delete payload.live
    const r=await fetch('/api/gd',{method:'POST',headers,body:JSON.stringify(payload),signal})
    if(!r.ok){
      const error=await r.json().catch(()=>({}))
      throw Error(typeof error.detail==='string'?error.detail:'全国平台请求未完成，请检查筛选条件或稍后再试。')
    }
    if(!binary) return r.json()
    if(!r.headers.get('content-type')?.includes('application/octet-stream')) throw Error('平台未返回附件，请查看原文。')
    const blob=await r.blob()
    if(!blob.size || blob.size>MAX) throw Error('文件为空或超过 300 MB。')
    return blob
  }

  function prepare(data,origin,p){
    if(origin!=='gd')newestFirst(data.items)
    data.stamp=Date.now()
    if(origin==='gd'){
      data.live=!!p.live
      for(const x of data.items)if(x.loaded)x.loadedAt=data.stamp
    }
    return data
  }

  function invalidate(){
    revision++
    background?.abort()
    background=null
  }
  function canRefresh(){
    return active && !document.hidden && !modal.open && !requests[source] && $('#results')?.isConnected
  }
  async function refreshVisible(){
    if(food() || background || !canRefresh() || (results===failedList && Date.now()<retryAt))return
    const previous=results, origin=source, token=revision
    const p=refreshQuery(origin,previous)
    if(!p)return
    const controller=background=new AbortController()
    const timeout=setTimeout(()=>controller.abort(),45000)
    try{
      const data=await (gd()?gdRequest(p,false,controller.signal,p.live,true):api('/api/search',p))
      if(token!==revision || previous!==results || origin!==source || !canRefresh())return
      if(!Array.isArray(data?.items) || (gd()?!data.filters:!data.terms))throw Error('无效列表')
      // Keep a reader's current notice in place when new rows are inserted above it.
      const nodes=Array.from(document.querySelectorAll('#results button.item'))
      const index=nodes.findIndex(el=>el.getBoundingClientRect().bottom>60)
      const anchor=index>0 && p.page===previous.page ? nodes[index] : null
      const top=anchor?.getBoundingClientRect().top
      results=prepare(data,origin,p)
      renderList()
      if(anchor){
        const id=x=>x.ref?.noticeId||[x.title,x.publishTime,x.purchasingUnit].join('|')
        const at=data.items.findIndex(x=>id(x)===id(previous.items[index]))
        const next=document.querySelectorAll('#results button.item')[at]
        if(next)window.scrollBy(0,next.getBoundingClientRect().top-top)
      }
      failedList=null
      onResults()
    }catch{
      // A temporary outage must not replace a usable list with an error screen.
      if(token===revision){failedList=previous;retryAt=Date.now()+60000}
    }finally{
      clearTimeout(timeout)
      if(background===controller)background=null
    }
  }
  document.addEventListener('visibilitychange',refreshVisible)
  window.addEventListener('pageshow',refreshVisible)
  window.addEventListener('online',refreshVisible)
  modal.addEventListener('close',refreshVisible)
  setInterval(refreshVisible,60000)

  async function find(page=1,initial=false,reuse=false,annex=false,retry=false,live=false){
    remember()
    const f=filters[source]
    let p
    if(food()){
      const base=reuse&&results?.filters?results.filters:f
      p={q:base.keyword||SUBJECT,days:base.days||0,city:base.city||'44',infoType:base.infoType||'不限',page}
    }
    else if(retry) p=lastQuery
    else if(gd()) {
      const base=reuse&&results?.filters?results.filters:f
      const kw=(base.keyword||SUBJECT).trim()||SUBJECT
      p={...nationalQuery({...base,live:live||(reuse&&!!results?.live)}),keyword:kw,page}
    }
    else if(initial) p={q:'食材配送',terms:['食材配送'],area:'广东省',days:30,page}
    else if(reuse) p={q:results.terms.join(' '),terms:results.terms,area:results.area,days:results.days,page,annex}
    else p={q:f.keyword,days:f.days,page,annex:!!results?.annex}
    if(!food() && !(p?.keyword||p?.q)) return toast('请输入关键词')
    if(gd() && p.period==='时间区间' && (!p.start||!p.end||p.start>p.end)) return toast('请填写有效的起止日期')
    invalidate()
    if(results&&!retry)onFind()
    lastQuery=p
    const origin=source
    requests[origin]=p
    $('#go').disabled=true
    $('#results').innerHTML='<div class="panel center">正在查询'+(gd()?GD:food()?YGP:'千里马')+'…</div>'
    try{
      const data=await (food()?api('/api/collection',{action:'ygpList',...p}):gd()?gdRequest(p,false,undefined,p.live):api('/api/search',p))
      if(requests[origin]!==p) return
      prepare(data,origin,p)
      if(!active||source!==origin){
        save(origin,{filters:{...filters[origin]},results:data,position:0})
        if(source===origin)results=data
        return
      }
      results=data
      renderList()
      delete requests[origin]
      $('#go').disabled=false
      onResults()
      queueMicrotask(refreshVisible)
    }catch(e){
      if(active&&source===origin&&requests[origin]===p){
        $('#results').innerHTML=`<div class="panel center">${esc(e.message)}<p>${btn('retrySearch','重新搜索')}　${food()?link('https://ygp.gdzwfw.gov.cn/ggzy-portal/','查看粤公平原站'):link(gd()?originalSearch(p):qlmSite,'查看原站')}</p></div>`
      }
    }finally{
      if(requests[origin]===p){
        delete requests[origin]
        if(active&&source===origin)$('#go').disabled=false
      }
    }
  }

  function renderList(){
    const {items,total,terms,area,days,page=1,more,filters:f}=results
    if(gd()){
      const location=[regions.provinces[f.province]||'全国',cities(f.province)[f.city],platforms(f.province,f.city)[f.platform]]
      const period=f.period==='时间区间'?f.start+' 至 '+f.end:f.period
      const tag=[...location,period,f.infoType==='不限'?'信息类型不限':f.infoType,f.keyword||SUBJECT].filter(Boolean).join(' · ')
      const rows=items.map((x,i)=>{
        const meta=[x.areaName,x.platformName,x.businessType,x.purchasingUnit].filter(Boolean).join(' · ')
        return btn('detail',`<div><strong>${esc(x.title)}</strong><small>${esc(meta)}</small></div>
          <div class="notice-kind">${esc(x.infoType||'—')}</div><div class="sub">${esc(x.publishTime)}</div><div class="last text right">查看详情</div>`,'item',i)
      }).join('')
      $('#results').innerHTML=`<div class="between wrap"><div class="row"><h2>交易信息</h2><span class="tag">${esc(tag)}</span></div>
        <div class="row"><small>实时查询 · 共 ${esc(total)} 条</small>${link(originalSearch(f),'查看原站')}</div></div>
        <div class="panel list national-list"><div class="item labels"><span>项目名称 / 交易来源</span><span>信息类型</span><span>发布时间</span><span class="last right">操作</span></div>
        ${rows||'<p class="center">暂无匹配信息，请调整关键词、时间或地区范围。</p>'}
        <div class="head between wrap"><small>第 ${page} 页 · 每页 20 条 · 已自动按公告编号去重</small>
          <div class="row">${page>1?btn('page','上一页','text',page-1):''} <span>第 ${page} 页</span> ${more?btn('page','下一页','text',page+1):''}</div></div></div>`
      return
    }
    if(food()){
      const cityLabel=YGP_CITIES.find(([c])=>c===(f?.city||'44'))?.[1]||'广东省全省'
      const tag=[cityLabel,f?.infoType&&f.infoType!=='不限'?f.infoType:'全部类型',f?.days?'近 '+f.days+' 天':'全部时间',f?.keyword||SUBJECT].join(' · ')
      $('#results').innerHTML=`<div class="between wrap"><div class="row"><h2>广东政府采购公告</h2><span class="tag">${esc(tag)}</span></div>
        <div class="row"><small>粤公平实时查询 · 共 ${esc(total)} 条</small>${link('https://ygp.gdzwfw.gov.cn/ggzy-portal/','查看原站')}</div></div>
        <div class="panel list national-list"><div class="item labels"><span>项目名称 / 采购主体与地市</span><span>公告类型</span><span>发布时间</span><span class="last right">操作</span></div>
        ${items.map((x,i)=>btn('detail',`<div><strong>${esc(x.title)}</strong><small>${esc([x.areaName,x.platformName,x.purchasingUnit].filter(Boolean).join(' · '))}</small></div><div class="notice-kind">${esc(x.infoType||'政府采购')}</div><div class="sub">${esc(x.publishTime)}</div><div class="last text right">查看详情</div>`,'item',i)).join('')||'<p class="center">暂无匹配公告，请调整关键词或地市筛选。</p>'}
        <div class="head between wrap"><small>第 ${page} 页 · 每页 20 条 · 支持查看公告正文、下载附件与发起 AI 分析</small><div class="row">${page>1?btn('page','上一页','text',page-1):''} <span>第 ${page} 页</span> ${more?btn('page','下一页','text',page+1):''}</div></div></div>`
      return
    }
    const tag=[area||'全国' ,terms.join(' + '),days?'近 '+days+' 天':''].filter(Boolean).join(' · ')
    $('#results').innerHTML=`<div class="between wrap"><div class="row"><h2>招标公告</h2><span class="tag">${esc(tag)}</span></div>
    <div class="row">${btn('annex',results.annex?'✓ 仅看有附件 · 取消':'仅看有附件','text')}<small>千里马实时查询　共 ${esc(total)} 条</small></div></div>
    <div class="panel list"><div class="item labels"><span>项目名称 / 采购单位</span><span>预算金额</span><span>发布时间</span><span class="last right">操作</span></div>
    ${items.map((x,i)=>btn('detail',`<div><strong>${esc(x.title)}</strong><small>${esc(x.areaName)}　·　${esc(x.purchasingUnit||'采购单位未披露')}</small></div><div class="amount">${yuan(x.budgetAmount)}</div><div class="sub">${esc(x.publishTime)}</div><div class="last text right">查看详情</div>`,'item',i)).join('')||'<p class="center">暂无匹配公告，请缩短关键词或扩大地区范围。</p>'}
    <div class="head between wrap"><small>免费查询仅含基础信息。完整公告、附件及截止时间请到千里马核实。</small><div class="row">${page>1?btn('page','上一页','text',page-1):''} 第 ${page} 页 ${more?btn('page','下一页','text',page+1):''}</div></div></div>`
  }

  function summary(x){
    return `<h2 style="margin:20px 0">${esc(x.title)}</h2>
     <dl><dt>采购单位</dt><dd>${esc(x.purchasingUnit||'未披露')}</dd><dt>项目地区</dt><dd>${esc(x.areaName)}</dd>
     <dt>预算金额</dt><dd>${gd()&&!x.loaded?'—':yuan(x.budgetAmount)}</dd><dt>发布时间</dt><dd>${esc(x.publishTime)}</dd>
     <dt>信息类型</dt><dd>${esc(x.infoType)}</dd>${gd()?'<dt>业务类型</dt><dd>'+esc(x.businessType||'未披露')+'</dd>':''}</dl>`
  }
  function loadDetail(x) {
    const refresh=!!x.loaded?.attachmentError
    if(!refresh && x.loaded && Date.now()-x.loadedAt<300000) return Promise.resolve(x.loaded)
    if(x.pending) return x.pending
    const controller=new AbortController()
    let timer
    const deadline=new Promise((_,reject)=>{
      timer=setTimeout(()=>{
        reject(Error('公告加载超时，请重试或查看公告原文。'))
        controller.abort()
      },65000)
    })
    x.pending=Promise.race([food()?api('/api/collection',{action:'ygpDetail',ref:x.ref,refresh}):gdRequest(x.ref,false,controller.signal,refresh||results.live),deadline])
      .then(d=>{
        if(!Array.isArray(d?.files))throw Error('平台未返回有效的公告详情。')
        x.loaded=d
        x.loadedAt=Date.now()
        if(d.budgetAmount)x.budgetAmount=d.budgetAmount
        if(d.purchasingUnit)x.purchasingUnit=d.purchasingUnit
        return d
      }).finally(()=>{clearTimeout(timer);x.pending=null})
    return x.pending
  }

  function noFiles(x,d){
    if(/登录深圳政府采购智慧[（(]监管[）)]平台/.test(d.content)
        && d.content.includes('https://zfcg.szggzy.com:8084/')){
      return `<div class="notice">本公告没有公开附件。按公告要求，请登录深圳政府采购智慧（监管）平台领取文件。
        ${link('https://zfcg.szggzy.com:8084/','前往深圳采购平台')}</div>`
    }
    return '<p class="notice">此公告没有可直接下载的公开附件，请查阅正文或原文中的文件获取方式。</p>'
  }

  function sourceLink(d){
    return /^https:\/\/(?:ygp\.gdzwfw\.gov\.cn|www\.ggzy\.gov\.cn|ggzyjy\.sc\.gov\.cn|ggzy\.guizhou\.gov\.cn|zfcg\.czt\.fujian\.gov\.cn)\//.test(d.sourceUrl)
      ?link(d.sourceUrl,'查看原发布平台'):''
  }

  function aiEntryBar(hasContent, index) {
    return `<div class="ai-entry-box">
      <div class="ai-entry-head">
        <strong>发起 AI 分析</strong>
        <small>${hasContent ? '基于当前公告统一解析一次，按需执行商务标 / 技术标分析' : '选择分析方式后上传招标文件，自动预选对应分析流程'}</small>
      </div>
      <div class="ai-entry-btns">
        ${btn(hasContent ? 'noticeAnalyze' : 'attachMode', '一键综合分析', 'primary', hasContent ? 'both' : `${index}:both`)}
        ${btn(hasContent ? 'noticeAnalyze' : 'attachMode', '技术标分析与标书编写', 'outline', hasContent ? 'tech' : `${index}:tech`)}
        ${btn(hasContent ? 'noticeAnalyze' : 'attachMode', '商务标分析', 'outline', hasContent ? 'commercial' : `${index}:commercial`)}
      </div>
    </div>`
  }

  async function detail(i){
    const x=results.items[i]
    if(!x)return
    currentDetail=x
    if(!gd()&&!food())return showDialog('公告详情',summary(x)+aiEntryBar(false,i)+`
      <div class="notice">千里马免费接口未提供附件正文。您可在原站核对并取得招标文件后，通过上方任意分析方式一键导入分析。</div>
      <div class="between wrap">${link('https://search.vip.qianlima.com/openTender.html#?tabindex=1&keywords='+encodeURIComponent(x.title),'在千里马搜索原题')} ${btn('attach','上传此项目文件','text',i)}</div>`)
    const original=link((food() && /^https:\/\//.test(x.url)) || x.url?.startsWith('https://www.ggzy.gov.cn/information/deal/html/a/')?x.url:gdSite,'查看公告原文')
    showDialog('公告详情','<div id="gdDetails">'+summary(x)+'<div id="detailsLoading" role="status" class="notice">正在获取公告正文和附件…</div>'+original+'</div>')
    const panel=$('#gdDetails'), loading=$('#detailsLoading')
    const slow=setTimeout(()=>{
      loading.textContent='正在核对原公告和相关附件，请稍候。您也可以先查看公告原文。'
    },4000)
    try{
      const d=await loadDetail(x)
      if(panel!==$('#gdDetails') || !modal.open)return
      const controls=d.files.map((f,n)=>`<div class="gd-file"><span>${esc(f.fileName)}${f.sourceFile&&!f.url?' <small class="tag">原站附件</small>':''}</span>
        <div class="row">${btn('gdDownload','下载文件','text',n)}
        ${/\.(md|pdf|docx|zip)$/i.test(f.fileName)?btn('gdAnalyze','AI 分析附件','outline',n):''}</div></div>`).join('')
      panel.innerHTML=summary(x)+aiEntryBar(!!d.content,i)+`<div class="between wrap"><h3>相关附件（${d.files.length}）</h3><div class="row">${sourceLink(d)} ${original}</div></div>
        ${controls||(d.attachmentError?'':noFiles(x,d))}
        ${d.attachmentError?'<div class="notice" role="status">'+esc(d.attachmentError)+'　'+btn('detail','重新获取附件','outline',i)+'</div>':''}
        <div id="gdStatus" role="status"></div>
        ${d.content?'<details class="gd-body"'+(d.files.length?'':' open')+'><summary>公告正文</summary><pre>'+esc(d.content)+'</pre></details>':''}
        <div class="gd-foot between wrap">${btn('attach','上传本机招标文件 (.md)','text',i)}<small>提示：点击附件「AI 分析附件」可直接解析招标文件</small></div>`
      renderList()
    }catch(e){
      if(panel!==$('#gdDetails') || !modal.open)return
      const message=e.name==='TypeError'?'网络连接异常，请重试或查看公告原文。':e.message
      loading.innerHTML=esc(message)+'　'+btn('detail','重新加载','outline',i)+'　'+btn('attach','上传此项目文件','text',i)
    }finally{clearTimeout(slow)}
  }

  async function analyzeNoticeContent(mode){
    const x=currentDetail
    const d=x?.loaded
    const status=$('#gdStatus')
    if(!x || !d?.content)return toast('请等待公告正文加载完成')
    const md=[
      `# ${x.title}`,
      '',
      '## 项目概况',
      `- 采购单位：${x.purchasingUnit || d.purchasingUnit || '未披露'}`,
      `- 项目地区：${x.areaName || '未披露'}`,
      `- 预算金额：${yuan(x.budgetAmount || d.budgetAmount)}`,
      `- 发布时间：${x.publishTime || '未披露'}`,
      `- 信息类型：${x.infoType || '招标公告'}`,
      ...(x.projectNo ? [`- 项目编号：${x.projectNo}`] : []),
      '',
      '## 公告正文',
      d.content,
    ].join('\n')
    const file=new File([md], `${x.title.replace(/[<>:"/\\|?*]/g,'_').slice(0,90)}.md`, {type:'text/markdown'})
    const form=new FormData()
    form.append('file',file)
    form.append('project',x.title)
    form.append('source',gd()?GD:YGP)
    form.append('analysisMode',mode||'both')
    if(status)status.textContent='正在创建统一分析任务…'
    const j=await api('/api/upload',form,(_,msg)=>{if(status)status.textContent=msg})
    if(modal.open)await openJob(j.id)
  }


  async function analyze(file,project,status,attachment,mode='both') {
    if(!modal.open || !status.isConnected)return
    const isMd=/\.md$/i.test(file.name)
    if(!isMd){
      const head=new Uint8Array(await file.slice(0,4).arrayBuffer())
      const signature=String.fromCharCode(...head)
      if(!supports(file.name)||file.size>MAX||(/\.pdf$/i.test(file.name)?signature!=='%PDF':signature!=='PK\x03\x04'))
        throw Error('该文件格式异常，请下载原件核对。')
    }
    const form=new FormData()
    form.append('file',file)
    form.append('project',project)
    form.append('analysisMode',mode||'both')
    if(!isMd)form.append('allowConvert','1')
    form.append('source',gd()?GD:YGP)
    status.textContent='正在导入并解析 '+file.name+'…'
    const j=await api('/api/upload',form,(_,msg)=>status.textContent=msg)
    if(modal.open && status.isConnected) await openJob(j.id)
  }

  async function collectionBlob(f,project){
    const r=await fetch('/api/collection',{
      method:'POST',
      headers:{'X-Bid':client,'Content-Type':'application/json'},
      body:JSON.stringify({action:'ygpDownload',ref:project.ref,rowGuid:f.rowGuid,fileName:f.fileName}),
    })
    if(!r.ok){
      const obj=await r.json().catch(()=>({}))
      throw Error(obj.error||obj.detail||'原件读取失败，请在原站核实')
    }
    if(!r.headers.get('content-type')?.includes('application/octet-stream'))throw Error('原站未返回文件')
    const blob=await r.blob()
    if(!blob.size||blob.size>MAX)throw Error('文件为空或过大，请保存到本机处理')
    return blob
  }

  function chooseFile(index,status){
    const project=currentDetail
    const input=document.createElement('input')
    input.type='file';input.accept='.pdf,.docx,.zip'
    input.onchange=async()=>{
      const file=input.files[0]
      if(!file||!status.isConnected||project!==currentDetail)return
      if(!/\.(pdf|docx|zip)$/i.test(file.name)||file.size>MAX){
        status.textContent='请选择 300 MB 以内的 PDF、DOCX 或 ZIP 文件';return
      }
      await fileAction(index,true,file)
    }
    input.click()
  }

  function localFallback(index,f,status,message){
    if(!status.isConnected)return
    status.textContent=message+' '
    const direct=f.downloadUrl||(!food()&&/^https:\/\/(?:gdgpo\.czt\.gd\.gov\.cn\/gpx-bid-file|www\.ggzy\.gov\.cn\/information)\//.test(f.url)?f.url:'')
    if(direct)status.insertAdjacentHTML('beforeend',link(direct,'在原站下载附件')+'　')
    const url=f.noticeUrl||currentDetail?.url
    if(/^https:\/\//.test(url))status.insertAdjacentHTML('beforeend',link(url,'查看原公告'))
    const pick=document.createElement('button')
    pick.type='button';pick.className='text';pick.textContent='选择本地文件分析'
    pick.onclick=()=>chooseFile(index,status)
    status.append(pick)
  }

  async function fileAction(index,analysis,chosenFile) {
    const project=currentDetail
    const f=project.loaded?.files?.[index]||{fileName:'',noticeUrl:project.url}
    const status=$('#gdStatus')
    if(!chosenFile && food() && !f.cached){
      const manual=['verify','login','origin'].includes(f.downloadMode)
      if(!analysis && (manual||f.downloadUrl)){
        const url=f.downloadUrl||f.noticeUrl
        if(/^https:\/\//.test(url))window.open(url,'_blank','noopener,noreferrer')
        localFallback(index,f,status,manual?(f.manual||'请在原公告中获取原件。'):'已请求打开原件，若链接失效请查看原公告。')
        return
      }
      if(analysis && manual){
        localFallback(index,f,status,f.manual||'请在原站获取文件，或选择本机已下载的文件。')
        return
      }
    }
    const controls=modal.querySelectorAll('.gd-file button,#gdStatus button')
    controls.forEach(el=>el.disabled=true)
    status.textContent=f.cached?'正在读取预存文件…':'正在获取附件，请稍候…'
    const slow=setTimeout(()=>{
      if(status.isConnected)status.textContent='正在核对原公告并获取附件，请稍候…'
    },5000)
    const key=JSON.stringify(f)
    try {
      const name=chosenFile?.name||f.fileName
      if(!chosenFile && lastFile?.key!==key) lastFile={key,promise:food()?collectionBlob(f,project):gdRequest({...f,ref:project.ref},true,undefined,results.live)}
      const pending=chosenFile?{promise:Promise.resolve(chosenFile)}:lastFile
      const blob=await pending.promise.catch(e=>{if(lastFile===pending)lastFile=null; throw e})
      clearTimeout(slow)
      if(!modal.open || !status.isConnected)return
      if(!analysis) {
        const a=document.createElement('a')
        a.href=URL.createObjectURL(blob)
        a.download=f.fileName
        a.click()
        setTimeout(()=>URL.revokeObjectURL(a.href),60000)
        status.textContent='已发起下载，请查看浏览器下载记录。'
      } else if(supports(name)||/\.md$/i.test(name)){
        showDialog('选择分析方式',`<p class="gd-hint">已获取文件：<strong>${esc(name)}</strong>，请选择本次分析内容：</p>
          <form id="pickMode">
            <label class="gd-choice"><input type="radio" name="analysisMode" value="both" checked><span><strong>一键综合分析</strong><small style="display:block">同时执行商务标与技术标分析，统一展示结果并支持标书编写</small></span></label>
            <label class="gd-choice"><input type="radio" name="analysisMode" value="tech"><span><strong>技术标分析与标书编写</strong><small style="display:block">提取采购要求、技术评分标准并生成技术标目录</small></span></label>
            <label class="gd-choice"><input type="radio" name="analysisMode" value="commercial"><span><strong>商务标分析</strong><small style="display:block">联动业务系统企业信息，核验资格、商务评分与废标风险</small></span></label>
            <div id="fileStatus" role="status"></div>
            <div class="between gd-foot">${btn('backDetail','返回公告')}<button class="primary" type="submit">开始分析</button></div>
          </form>`)
        const formEl=$('#pickMode'), msg=$('#fileStatus')
        formEl.querySelector('[data-act]').type='button'
        formEl.onsubmit=async event=>{
          event.preventDefault()
          const chosenMode=formEl.elements.namedItem('analysisMode').value||'both'
          formEl.querySelectorAll('input,button').forEach(x=>x.disabled=true)
          try{await analyze(new File([blob],name),project.title,msg,f,chosenMode)}
          catch(e){msg.textContent='处理失败：'+e.message;formEl.querySelectorAll('input,button').forEach(x=>x.disabled=false)}
        }
      } else {
        status.textContent='正在读取压缩包…'
        const docs=await listDocuments(blob)
        if(!modal.open || !status.isConnected)return
        if(!docs.length)throw Error('压缩包内没有可分析的未加密 PDF 或 DOCX，请下载原件查看。')
        showDialog('选择分析文件与方式',`<p class="gd-hint">请选择压缩包内的一份招标文件及分析方式：</p>
          <form id="pickDoc">${docs.map((d,i)=>`<label class="gd-choice"><input type="radio" name="document" value="${i}" ${i===0?'checked':''} required><span>${esc(d.name)}</span></label>`).join('')}
          <div style="margin-top:14px"><strong style="font-size:13px">分析方式</strong>
            <div class="row wrap" style="margin-top:8px">
              <label class="gd-choice" style="flex:1;padding:8px 10px"><input type="radio" name="analysisMode" value="both" checked><span>一键综合分析</span></label>
              <label class="gd-choice" style="flex:1;padding:8px 10px"><input type="radio" name="analysisMode" value="tech"><span>技术标分析</span></label>
              <label class="gd-choice" style="flex:1;padding:8px 10px"><input type="radio" name="analysisMode" value="commercial"><span>商务标分析</span></label>
            </div>
          </div>
          <div id="fileStatus" role="status"></div><div class="between gd-foot">${btn('backDetail','返回公告')}<button class="primary" type="submit">开始分析</button></div></form>`)
        const picker=$('#pickDoc'), submit=picker.querySelector('[type=submit]'), msg=$('#fileStatus')
        onPicker(index)
        picker.querySelector('[data-act]').type='button'
        picker.onsubmit=async event=>{
          event.preventDefault()
          const chosen=docs[picker.elements.namedItem('document').value]
          const chosenMode=picker.elements.namedItem('analysisMode').value||'both'
          if(!chosen||submit.disabled)return
          const inputs=picker.querySelectorAll('input,button')
          inputs.forEach(x=>x.disabled=true)
          msg.textContent='正在解压并解析所选文件…'
          try{await analyze(await chosen.read(),project.title,msg,f,chosenMode)}
          catch(e){msg.textContent='处理失败：'+e.message; inputs.forEach(x=>x.disabled=false)}
        }
      }
    }catch(e){
      if(food() || analysis){
        localFallback(index,f,status,e.message)
        return
      }
      status.textContent=e.message
      if(/^https:\/\/(?:gdgpo\.czt\.gd\.gov\.cn\/gpx-bid-file|www\.ggzy\.gov\.cn\/information)\//.test(f.url)){
        status.insertAdjacentHTML('beforeend','　'+link(f.url,'在原站下载附件'))
      }
    }
    finally{clearTimeout(slow);controls.forEach(el=>el.disabled=false)}
  }

  function action(a,v) {
    switch(a){
      case 'attach':
        return upload(results.items[v]?.title || currentDetail?.title || '', 'tech')
      case 'attachMode':{
        const [idx,mode]=String(v||'0:both').split(':')
        return upload(results.items[+idx]?.title || currentDetail?.title || '', mode||'both')
      }
      case 'noticeAnalyze':return analyzeNoticeContent(v||'both')
      case 'detail':return detail(v)
      case 'chip':if(!gd()){$('#q').value=v;return find()}return
      case 'retrySearch':return find(1,false,false,false,true)
      case 'live':return find(1,false,true,false,false,true)
      case 'annex':return find(1,false,true,!results.annex)
      case 'page':$('#results').scrollIntoView();return find(+v,false,true,results.annex)
      case 'gdDownload':return fileAction(v,false)
      case 'gdAnalyze':return fileAction(v,true)
      case 'backDetail':return detail(results.items.indexOf(currentDetail))
    }
  }
  function restorePicker(index){
    const f=currentDetail?.loaded?.files?.[index]
    // Returning to a screen must never trigger a fresh download or analysis.
    if(f && lastFile?.key===JSON.stringify(f) && /\.zip$/i.test(f.fileName))return fileAction(index,true)
  }
  return {hero,bind,action,capture,restore,restorePicker,get source(){return source},leave(){active=false;invalidate()}}
}
