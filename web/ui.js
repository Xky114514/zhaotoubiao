import {track,taskView,resume,downloadBid} from './agent.js'
import {mountDesk,isDeskDirty,clearDeskDirty} from './desk.js'
import {renderCommercialUpload,renderCommercialResult,commercialDemoData} from './commercial-view.js'
import {navigation,recordsPage} from './navigation.js'
import {tenders} from './tenders.js'
import {client,download,source} from './client.js'
const $=q=>document.querySelector(q), app=$('#app'), modal=$('#modal')
const paths={back:'M20 12H4m7-7-7 7 7 7',clock:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M12 7v5l3 2',logo:'M3 6l9-4 9 4-9 5z M3 11l9 5 9-5 M3 16l9 5 9-5',search:'M20 20l-5-5 M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0',write:'M13 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-8 M17 3a2 2 0 0 1 3 3L11 15l-4 1 1-4z',shield:'M12 3l7 3v5c0 5-3.2 8.4-7 10-3.8-1.6-7-5-7-10V6l7-3z M9 12l2 2 4-4',upload:'M12 16V3m-5 5 5-5 5 5 M3 14v5a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5',next:'M9 5l7 7-7 7',file:'M14 2H5v20h14V7z M14 2v6h5 M9 13h6 M9 17h4',link:'M10 5H4v15h15v-6 M13 4h7v7 M20 4L10 14',down:'M12 3v13m-5-5 5 5 5-5 M3 16v5h18v-5'}
const icon=k=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+paths[k]+'"/></svg>'
document.querySelectorAll('[data-icon]').forEach(x=>x.innerHTML=icon(x.dataset.icon))
const esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
const btn=(a,t,c='text',v='')=>`<button class="${c}" data-act="${a}" data-v="${esc(v)}">${t}</button>`
const link=(url,label)=>`<a target="_blank" rel="noopener noreferrer" href="${esc(url)}">${label} ${icon('link')}</a>`
let dirty=false
let job,selected='',timer,tab='report',sequence=0,demo=true,toastTimer
const api=client
const search=tenders({client:'web',api,icon,btn,link,showDialog,toast,
 home:source=>nav.go('home',{source}),upload:(title,mode='tech')=>nav.go('upload',{title,mode}),
 openJob:id=>nav.openJob(id),onResults:()=>nav.snapshot(),
 onPicker:i=>nav.picker(i),onFind:()=>nav.newQuery()
})
const nav=navigation({search,home,upload,commercial,openJob,records,cite:openCitation,canLeave,toast})
function toast(t){let el=$('#toast');el.textContent=t;el.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.hidden=true,4400)}
function view(t){
 search.leave();clearTimeout(timer);sequence++;modal.close();window.scrollTo(0,0)
 $('#crumb').textContent=t

}
async function historyList(){
 let data=await api('/api/jobs');demo=data.demo
 const modelEl=$('#model');if(modelEl)modelEl.textContent=data.model
 $('#history').innerHTML=data.rows.map(x=>btn('job',esc(x.file),'hist',x.id)).join('')||'<div class="hist" style="color:#90aeb2">暂无导入文件</div>'
}
async function records(){
 view('分析历史')
 app.innerHTML='<div class="center">正在读取分析历史…</div>'
 const seq=sequence
 async function refresh(){
  const data=await api('/api/jobs',{refresh:true})
  if(seq!==sequence)return
  app.innerHTML=recordsPage(data,{esc,btn,web:true})
  if(data.rows.some(x=>x.running||['parse','write'].includes(x.step)))timer=setTimeout(()=>refresh().catch(e=>toast(e.message)),2000)
 }
 await refresh()
}
function home(){
 view('智能搜标')
 app.innerHTML=`${search.hero()}
 <div class="grid">${btn('upload',`<span class="blockicon">${icon('upload')}</span><div><strong>导入招标文件</strong><small>上传 .md 文件，生成采购要求、评分标准与技术标目录</small></div>${icon('next')}`,'card')}
 ${btn('sampleMd',`<span class="blockicon blue">${icon('file')}</span><div><strong>试用示例</strong><small>学校食堂食材配送示例（.md）</small></div>${icon('next')}`,'card')}</div>
 <div id="results"></div>`
 search.bind()
}
function showDialog(title,html){
 modal.innerHTML=`<div class="between"><h2>${esc(title)}</h2>${btn('close','关闭')}</div>${html}`;if(!modal.open)modal.showModal()
}
let uploadMode='tech'
function upload(title='',mode='tech'){
 view('标书编写 / 导入文件');selected=title
 uploadMode=['tech','commercial','both'].includes(mode)?mode:'tech'
 const modeOptions=[
  ['tech','技术标分析与标书编写','提取采购要求、技术评分并生成可编辑技术标目录'],
  ['commercial','商务标分析','联动业务系统 MCP 核验资格、商务评分与废标风险'],
  ['both','一键综合分析','同时完成商务标与技术标分析，统一展示与编标']
 ]
 app.innerHTML=`<h1>导入招标文件</h1><div class="panel">
 ${title?'<h3>'+esc(title)+'</h3><br>':''}
 <div class="ai-mode-pills" id="uploadModes">
  ${modeOptions.map(([k,lbl,desc])=>`<button type="button" class="ai-mode-pill ${uploadMode===k?'on':''}" data-umode="${k}"><strong>${lbl}</strong><small>${desc}</small></button>`).join('')}
 </div>
 <label class="drop" id="drop">${icon('upload')}<span id="filename">点击或拖放 .md 文件到这里</span><p class="sub">仅支持 Markdown（.md）文件</p><input type="file" id="file" accept=".md" hidden style="display:none"></label>
 <p id="processing" role="status"></p>
 <div class="between">${btn('sampleMd','试用示例')}${btn('parse','开始分析','primary')}</div></div>`
 $('#uploadModes').onclick=e=>{
  const b=e.target.closest('[data-umode]')
  if(!b)return
  uploadMode=b.dataset.umode
  document.querySelectorAll('#uploadModes .ai-mode-pill').forEach(x=>x.classList.toggle('on',x.dataset.umode===uploadMode))
 }
 let f=$('#file'),drop=$('#drop')
 f.onchange=()=>{
  const picked=f.files[0]
  if(picked&&!/\.md$/i.test(picked.name)){
   f.value=''
   $('#filename').textContent='点击或拖放 .md 文件到这里'
   return toast('仅支持上传 Markdown（.md）文件，不支持 PDF 或 DOCX')
  }
  $('#filename').textContent=picked?.name||'点击或拖放 .md 文件到这里'
 }
 drop.ondragover=e=>e.preventDefault()
 drop.ondrop=e=>{
  e.preventDefault()
  if(e.dataTransfer.files.length!==1)return toast('每次仅支持导入一个 .md 文件')
  const dropped=e.dataTransfer.files[0]
  if(!/\.md$/i.test(dropped.name))return toast('仅支持上传 Markdown（.md）文件，不支持 PDF 或 DOCX')
  f.files=e.dataTransfer.files
  f.onchange()
 }
}
async function parse(sample=false,forcedMode=''){
 let f
 if(sample){
  const text=await (await fetch('/delivery-sample.md')).text()
  f=new File([text],'学校食材配送示例.md',{type:'text/markdown'})
 }else{
  f=$('#file')?.files?.[0]
 }
 if(!f||!/\.md$/i.test(f.name))throw Error('仅支持上传 UTF-8 编码的 Markdown（.md）文件，不支持 PDF 或 DOCX')
 if(f.size>4000000)throw Error('请选择不超过 100 万字符（4 MB 内）的 .md 文件')
 const mode=forcedMode||uploadMode||'tech'
 const form=new FormData();form.append('file',f);form.append('project',sample?'':selected);form.append('source',sample?'示例文件':'Markdown 上传');form.append('analysisMode',mode)
 const progress=$('#processing')
 const j=await api('/api/upload',form,(_,msg)=>{if(progress)progress.textContent=msg;else toast(msg)})
 await nav.openJob(j.id)
}
const cbState={mode:'upload',fileName:'',fileObj:null,filter:'all',data:null}
function commercial(){
 view('商务标分析')
 cbState.mode='upload'
 renderCommercial()
}
function renderCommercial(){
 if(cbState.mode==='result'){
  app.innerHTML=`<div id="cbHost">${renderCommercialResult(cbState.data,{filter:cbState.filter,esc})}</div>`
  bindCommercialEvents()
  return
 }
 app.innerHTML=`<div id="cbHost">${renderCommercialUpload({fileName:cbState.fileName,iconUpload:icon('upload'),esc})}</div>`
 const f=$('#cbFile'),drop=$('#cbDrop')
 if(f){
  f.onchange=()=>{
   const picked=f.files[0]
   if(picked&&!/\.md$/i.test(picked.name)){
    f.value=''
    cbState.fileName='';cbState.fileObj=null
    $('#cbFilename').textContent='点击或拖放招标文件（.md）到这里'
    return toast('仅支持上传 Markdown（.md）文件，不支持 PDF 或 DOCX')
   }
   cbState.fileObj=picked||null
   cbState.fileName=picked?.name||''
   $('#cbFilename').textContent=cbState.fileName||'点击或拖放招标文件（.md）到这里'
  }
 }
 if(drop){
  drop.ondragover=e=>e.preventDefault()
  drop.ondrop=e=>{
   e.preventDefault()
   if(e.dataTransfer.files.length!==1)return toast('每次仅支持导入一个 .md 文件')
   const dropped=e.dataTransfer.files[0]
   if(!/\.md$/i.test(dropped.name))return toast('仅支持上传 Markdown（.md）文件，不支持 PDF 或 DOCX')
   f.files=e.dataTransfer.files
   f.onchange()
  }
 }
 bindCommercialEvents()
}
function bindCommercialEvents(){
 const host=$('#cbHost')
 if(!host)return
 host.onclick=async e=>{
  const el=e.target.closest('[data-cb]')
  if(!el)return
  const cmd=el.dataset.cb
  if(cmd==='demo'){
   el.disabled=true
   try{
    await parse(true,'commercial')
   }catch(err){
    toast(err.message)
   }finally{el.disabled=false}
   return
  }
  if(cmd==='analyze'){
   if(!cbState.fileObj)return toast('请先选择要分析的招标文件（.md）')
   el.disabled=true
   try{
    const form=new FormData()
    form.append('file',cbState.fileObj)
    form.append('source','商务标分析')
    form.append('analysisMode','commercial')
    const j=await api('/api/upload',form,(_,msg)=>toast(msg))
    await nav.openJob(j.id)
   }catch(err){
    toast(err.message)
   }finally{el.disabled=false}
   return
  }
  if(cmd==='reupload'){
   cbState.mode='upload'
   cbState.fileName='';cbState.fileObj=null
   renderCommercial()
   return
  }
  if(cmd==='filter'){
   cbState.filter=el.dataset.val||'all'
   renderCommercial()
   return
  }
  if(cmd==='sync'){
   toast('MCP 业务系统接口已连接，正在同步最新企业数据')
  }
 }
}
async function openJob(id,prefer=''){
 view('标书编写 / 任务详情')
 let seq=sequence
 if(id.startsWith('agent-')){
  const key=id.slice(6), task=track(key)
  let previousVersion=-1
  let desk=null
  function show(){
   if(sequence!==seq)return
   if(previousVersion!==task.version||task.finished){
    previousVersion=task.version
    if(task.state?.engine===4){
     if(!desk){
      app.innerHTML='<div id="agentDesk"></div>'
      desk=mountDesk($('#agentDesk'),key,task,{
       esc,
       link,
       showDialog,
       toast,
       onStateChange:()=>{
        previousVersion=-1
        clearTimeout(timer)
        timer=setTimeout(show,200)
        historyList().catch(()=>{})
       }
      })
     }else{
      desk.render()
     }
    }else{
     desk=null
     app.innerHTML=taskView(key,task,{esc,btn,link})
    }
   }
   if(!task.finished)timer=setTimeout(show,800)
   else historyList().catch(e=>toast(e.message))
  }
  show()
  historyList().catch(e=>toast(e.message))
  return
 }
 const poll=async()=>{
  let j=await api('/api/job/'+id)
  if(seq!==sequence)return
  job=j
  if(['parse','write','error'].includes(j.step)){
   app.innerHTML=`<div class="panel center"><h2>${esc(j.file)}</h2><p>${esc(j.msg)}</p><progress max="100" value="${j.pct}"></progress><p>${j.step==='error'?btn('retry','继续处理','primary'):'任务正在运行，请勿刷新或关闭标签页。'}</p></div>`
   if(j.step!=='error')timer=setTimeout(()=>poll().catch(e=>toast(e.message)),1600)
  }else{
   tab=prefer||(j.step==='done'?'draft':'report')
   if(tab==='draft'&&!j.draft)tab='report'
   nav.replace({tab})
   renderJob();historyList()
  }
 }
 await poll();historyList()
}
const path=()=>'/api/job/'+job.id
const cite=n=>job.pages?btn('cite','第 '+esc(n)+' '+esc(job.report.unit),'tag',n):'<span class="tag">第 '+esc(n)+' '+esc(job.report.unit)+'</span>'
function renderJob(){
 const r=job.report,c=job.config||r
 app.innerHTML=`<div class="between wrap"><h2>${esc(r.name)}</h2>${source(job.id)?link(source(job.id),'查看原件'):'<small>账号历史</small>'}</div>
 <p class="sub">${esc(job.file)}　·　${esc(r.count)} ${esc(r.unit)}　·　${esc(r.chars.toLocaleString())} 字符　·　OCR ${esc(r.ocr)} 页</p>
 ${!job.pages?'<p class="notice">原件保存在首次分析的浏览器中，请在原设备查看完整原文或重新生成初稿。</p>':''}
 ${job.id!=='longhua'&&!job.synced&&!job.offline?'<div class="notice">此记录尚未同步到账号。 '+btn('sync','同步报告和初稿')+'</div>':''}
 ${job.temporary?'<div class="notice">浏览器存储不可用，当前任务仅本次有效，请及时下载。</div>':''}
 ${job.note?'<div class="notice">'+esc(job.note)+'</div>':''}
 ${job.project?'<p>关联公告　'+esc(job.project)+'（请核对文件与公告是否一致）</p>':''}
 ${job.id==='longhua'?'<p class="notice">历史实测样本，仅供试用。当前查看已生成内容，不消耗模型额度。'+btn('reparse','重新解析为新任务（调用模型）')+'</p>':''}
 ${r.empty.length?'<p class="notice">以下位置未提取文字，请核对原件。'+esc(r.empty.join('、'))+'</p>':''}
 <div class="tabs">${[['report','解析结果'],['raw','条款原文'],['outline','编写目录'],...(job.draft?[['draft','标书预览']]:[])].map(([v,t])=>btn('tab',t,v===tab?'active':'',v)).join('')}</div><div id="body"></div>`
 let body=$('#body')
 if(tab==='report')body.innerHTML=`<div class="panel"><div class="between"><h2>项目信息</h2>${btn('tab','查看历史目录','primary','outline')}</div>
 <dl>${[['项目编号',r.number],['采购单位',r.buyer],['项目预算',r.budget],['投标截止',r.deadline]].map(([k,v])=>'<dt>'+k+'</dt><dd>'+esc(v)+'</dd>').join('')}</dl>
 <p class="sub">根据重点片段提取，引用位置仅作定位。请对照原件复核金额、评分与无效投标条件。</p>
 ${r.summary.map(x=>`<div class="clause"><div class="between"><h3>${esc(x.label)}</h3>${cite(x.n)}</div><p>${esc(x.text)}</p></div>`).join('')}</div>`
 if(tab==='raw')body.innerHTML=`<div class="panel"><p class="sub">按关键词定位的原文片段，点击页码或段号查看上下文。</p>${Object.entries(r.groups).map(([k,g])=>`<details><summary>${esc(k)}　${g.length} 处</summary>${g.map(x=>`<div class="clause">${cite(x.n)}<pre>${esc(x.quote)}</pre></div>`).join('')}</details>`).join('')}</div>`
 if(tab==='outline')body.innerHTML='<div class="panel"><h3>历史目录</h3>'+c.outline.map((title,i)=>'<p>'+(i+1)+'. '+esc(title)+'</p>').join('')+(job.id==='longhua'?btn('reparse','使用多 Agent 重新分析','primary'):job.src?btn('write','使用多 Agent 重新分析','primary'):btn('upload','重新导入原件','primary'))+'</div>'
 if(tab==='draft')body.innerHTML=`<div class="action between wrap"><small>${job.draft.length} 章 · 请核对所有事实、承诺及【待补充】字段。</small><div class="row">${job.id==='longhua'?'':btn('save','保存修改','outline')}${btn('download',icon('down')+'下载 Word','primary')}</div></div>
 <div class="editor"><nav class="panel">${job.draft.map((x,i)=>`<a href="#ch${i}">${i+1}. ${esc(x.title)}</a>`).join('')}</nav><div>${job.draft.map((x,i)=>`<section class="panel" id="ch${i}"><h3>${i+1}. ${esc(x.title)} ${x.local?"（本地提纲）":""}</h3><div class="chips">${x.refs.map(cite).join('')}</div><textarea class="body" ${job.id==='longhua'?'readonly':''} rows="${Math.min(24,Math.max(8,Math.ceil(x.body.length/32)))}">${esc(x.body)}</textarea></section>`).join('')}</div></div>`
}
document.addEventListener('input',e=>{if(e.target.matches('.body'))dirty=true})
window.addEventListener('beforeunload',e=>{if((dirty||isDeskDirty())&&app.isConnected){e.preventDefault();e.returnValue=''}})
window.addEventListener('before-signout',e=>{if(!canLeave())e.preventDefault()})
function canLeave(){
 if((dirty||isDeskDirty())&&!confirm('当前有未保存的目录修改，确定放弃并离开吗？'))return false
 dirty=false
 clearDeskDirty()
 return true
}
async function openCitation(v){let x=await api(path()+'/page/'+v);showDialog('原文 · 第 '+v+' '+job.report.unit,`<pre>${esc(x.text)}</pre>${link(source(job.id)+'#page='+v,'查看原件')}`)}
async function action(a,v){
 if(!['save','download','close','back','cite'].includes(a)&&!canLeave())return
 switch(a){
 case 'close':return nav.closeModal()
 case 'back':case 'backDetail':return nav.prev()
 case 'home':return nav.go('home')
 case 'upload':return nav.go('upload')
 case 'commercial':return nav.go('commercial')
 case 'records':return nav.go('records')
 case 'demo':return demo?nav.openJob('longhua','report'):parse(true)
 case 'sampleMd':return parse(true)
 case 'detail':return nav.openDetail(v)
 case 'attach':case 'attachMode':case 'noticeAnalyze':case 'chip':case 'retrySearch':case 'live':case 'annex':case 'page':
 case 'gdDownload':case 'gdAnalyze':return search.action(a,v)
 case 'job':return nav.openJob(v)
 case 'parse':return parse()
 case 'reparse':return parse(true)
 case 'retryAgent':case 'resumeAgent':
  await resume(v,a==='retryAgent');return openJob('agent-'+v)
 case 'downloadAgent':return downloadBid(v)
 case 'retry':case 'write':{
  const j=await api(path()+'/retry',{},(_,msg)=>toast(msg))
  return nav.openJob(j.id)
 }
 case 'tab':return nav.openJob(job.id,v)
 case 'cite':await openCitation(v);nav.overlay({cite:v});return
 case 'sync':await api(path()+'/sync',{});renderJob();await historyList();return toast('已同步到账号')
 case 'remove':{
  if(!confirm('删除此记录、当前浏览器的原件和已同步的报告及初稿？删除后无法恢复。'))return
  await api('/api/job/'+v+'/remove',{})
  await historyList()
  return records()
 }
 case 'save':case 'download':
 if(job.id!=='longhua'){let bodies=Array.from(document.querySelectorAll('.body'),x=>x.value);await api(path()+'/edit',bodies);dirty=false;bodies.forEach((x,i)=>job.draft[i].body=x)}
 if(a==='download')await download(job);else toast(job.synced?'已保存至账号':job.temporary?'仅保存在当前标签页':'已保存至当前浏览器')
 }
}
document.addEventListener('click',async e=>{
 let b=e.target.closest('[data-act]');if(!b)return
 b.disabled=true
 try{await action(b.dataset.act,b.dataset.v)}catch(err){toast(err.message)}finally{b.disabled=false}
})
nav.start().catch(e=>toast(e.message))
historyList().catch(e=>toast(e.message))
