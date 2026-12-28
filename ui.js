import {navigation,recordsPage} from './navigation.js'
import {tenders} from './tenders.js'
const $=q=>document.querySelector(q), app=$('#app'), modal=$('#modal')
const paths={back:'M20 12H4m7-7-7 7 7 7',clock:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M12 7v5l3 2',logo:'M3 6l9-4 9 4-9 5z M3 11l9 5 9-5 M3 16l9 5 9-5',search:'M20 20l-5-5 M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0',write:'M13 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-8 M17 3a2 2 0 0 1 3 3L11 15l-4 1 1-4z',upload:'M12 16V3m-5 5 5-5 5 5 M3 14v5a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5',next:'M9 5l7 7-7 7',file:'M14 2H5v20h14V7z M14 2v6h5 M9 13h6 M9 17h4',link:'M10 5H4v15h15v-6 M13 4h7v7 M20 4L10 14',down:'M12 3v13m-5-5 5 5 5-5 M3 16v5h18v-5'}
const icon=k=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+paths[k]+'"/></svg>'
document.querySelectorAll('[data-icon]').forEach(x=>x.innerHTML=icon(x.dataset.icon))
const esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
const btn=(a,t,c='text',v='')=>`<button class="${c}" data-act="${a}" data-v="${esc(v)}">${t}</button>`
const link=(url,label)=>`<a target="_blank" rel="noopener noreferrer" href="${esc(url)}">${label} ${icon('link')}</a>`
let dirty=false
let job,selected='',timer,tab='report',sequence=0,demo=false,toastTimer
async function api(path,body){
 const form=body instanceof FormData
 const r=await fetch(path,body===undefined?{}:{method:'POST',headers:{'X-Bid':'local',...form?{}:{'Content-Type':'application/json'}},body:form?body:JSON.stringify(body)})
 if(!r.ok){let err=await r.json().catch(()=>({}));throw Error(typeof err.detail==='string'?err.detail:'请求未完成，请检查输入和服务状态')}
 return r.json()
}
const search=tenders({client:'local',api,icon,btn,link,showDialog,toast,
 home:source=>nav.go('home',{source}),upload:title=>nav.go('upload',{title}),
 openJob:id=>nav.openJob(id),onResults:()=>nav.snapshot(),
 onPicker:i=>nav.picker(i),onFind:()=>nav.newQuery()
})
const nav=navigation({search,home,upload,openJob,records,cite:openCitation,canLeave,toast})
function toast(t){let el=$('#toast');el.textContent=t;el.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.hidden=true,4400)}
function view(t){
 search.leave();clearTimeout(timer);sequence++;modal.close();window.scrollTo(0,0)
 $('#crumb').textContent=t

}
async function historyList(){
 let data=await api('/api/jobs');demo=data.demo;$('#model').textContent=data.model
 $('#history').innerHTML=data.rows.map(x=>btn('job',esc(x.file),'hist',x.id)).join('')||'<div class="hist" style="color:#90aeb2">暂无导入文件</div>'
}
async function records(){
 view('分析历史')
 app.innerHTML='<div class="center">正在读取分析历史…</div>'
 const seq=sequence
 async function refresh(){
  const data=await api('/api/jobs')
  if(seq!==sequence)return
  app.innerHTML=recordsPage(data,{esc,btn,web:false})
  if(data.rows.some(x=>['parse','write'].includes(x.step)))timer=setTimeout(()=>refresh().catch(e=>toast(e.message)),2000)
 }
 await refresh()
}
function home(){
 view('智能搜标')
 app.innerHTML=`${search.hero()}
 <div class="grid">${btn('upload',`<span class="blockicon">${icon('upload')}</span><div><strong>导入招标文件</strong><small>上传 PDF 或 DOCX，提取条款和目录</small></div>${icon('next')}`,'card')}
 ${btn('demo',`<span class="blockicon blue">${icon('file')}</span><div><strong>${demo?'查看实测标书':'试用真实文件'}</strong><small>龙华食堂配送 · 59 页历史招标文件</small></div>${icon('next')}`,'card')}</div>
 <div id="results"></div>`
 search.bind()
}
function showDialog(title,html){
 modal.innerHTML=`<div class="between"><h2>${esc(title)}</h2>${btn('close','关闭')}</div>${html}`;if(!modal.open)modal.showModal()
}
function upload(title=''){
 view('标书编写 / 导入文件');selected=title
 app.innerHTML=`<h1>导入招标文件</h1><div class="panel">
 ${title?'<h3>'+esc(title)+'</h3><p class="sub">请确认上传的文件与所选公告一致。</p><br>':''}
 <label class="drop" id="drop">${icon('upload')}<span id="filename">点击或拖放文件到这里</span><p class="sub">PDF、DOCX · 最大 300 MB · 扫描版 PDF 支持本地 OCR</p><input type="file" id="file" accept=".docx,.pdf" hidden style="display:none"></label>
 <p class="sub">原件和结果留在本机。开始解析后，相关原文片段将发送到观麦 AI 网关。请确认文件可用于该服务。</p><br>
 <div class="between">${btn('demo','查看龙华配送历史样本')}${btn('parse','开始解析','primary')}</div></div>`
 let f=$('#file'),drop=$('#drop')
 f.onchange=()=>$('#filename').textContent=f.files[0]?.name||'点击选择文件'
 drop.ondragover=e=>e.preventDefault()
 drop.ondrop=e=>{e.preventDefault();if(e.dataTransfer.files.length!==1)return toast('每次只能导入一个文件');f.files=e.dataTransfer.files;f.onchange()}
}
async function parse(sample=false){
 const f=sample?new File([await (await fetch('/sample')).blob()],'龙华食堂配送.pdf'):$('#file').files[0]
 if(!f||!/\.(pdf|docx)$/i.test(f.name)||f.size>300*1024**2)throw Error('请选择 300 MB 内的 PDF 或 DOCX')
 const form=new FormData();form.append('file',f);form.append('project',sample?'':selected)
 const j=await api('/api/upload',form);await nav.openJob(j.id)
}
async function openJob(id,prefer=''){
 view('标书编写 / 任务详情')
 let seq=sequence
 const poll=async()=>{
  let j=await api('/api/job/'+id)
  if(seq!==sequence)return
  job=j
  if(['parse','write','error'].includes(j.step)){
   app.innerHTML=`<div class="panel center"><h2>${esc(j.file)}</h2><p>${esc(j.msg)}</p><progress max="100" value="${j.pct}"></progress><p>${j.step==='error'?btn('retry','继续处理','primary'):'任务在后台运行，可从最近任务返回查看。'}</p></div>`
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
const cite=n=>btn('cite','第 '+n+' '+job.report.unit,'tag',n)
function renderJob(){
 const r=job.report,c=job.config||r
 app.innerHTML=`<div class="between wrap"><h2>${esc(r.name)}</h2>${link(path()+'/source','查看原件')}</div>
 <p class="sub">${esc(job.file)}　·　${r.count} ${r.unit}　·　${r.chars.toLocaleString()} 字符　·　OCR ${r.ocr} 页</p>
 ${job.project?'<p>关联公告　'+esc(job.project)+'（请核对文件与公告是否一致）</p>':''}
 ${job.id==='longhua'?'<p class="notice">历史实测样本，仅供试用。当前查看已生成内容，不消耗模型额度。'+btn('reparse','重新解析为新任务（调用模型）')+'</p>':''}
 ${r.empty.length?'<p class="notice">以下位置未提取文字，请核对原件。'+r.empty.join('、')+'</p>':''}
 <div class="tabs">${[['report','解析结果'],['raw','条款原文'],['outline','编写目录'],...(job.draft?[['draft','标书预览']]:[])].map(([v,t])=>btn('tab',t,v===tab?'active':'',v)).join('')}</div><div id="body"></div>`
 let body=$('#body')
 if(tab==='report')body.innerHTML=`<div class="panel"><div class="between"><h2>项目信息</h2>${btn('tab','确认目录并编写','primary','outline')}</div>
 <dl>${[['项目编号',r.number],['采购单位',r.buyer],['项目预算',r.budget],['投标截止',r.deadline]].map(([k,v])=>'<dt>'+k+'</dt><dd>'+esc(v)+'</dd>').join('')}</dl>
 <p class="sub">AI 根据重点片段提取，引用位置仅作定位。请对照原件复核金额、评分与无效投标条件。</p>
 ${r.summary.map(x=>`<div class="clause"><div class="between"><h3>${esc(x.label)}</h3>${cite(x.n)}</div><p>${esc(x.text)}</p></div>`).join('')}</div>`
 if(tab==='raw')body.innerHTML=`<div class="panel"><p class="sub">按关键词定位的原文片段，点击页码或段号查看上下文。</p>${Object.entries(r.groups).map(([k,g])=>`<details><summary>${esc(k)}　${g.length} 处</summary>${g.map(x=>`<div class="clause">${cite(x.n)}<pre>${esc(x.quote)}</pre></div>`).join('')}</details>`).join('')}</div>`
 if(tab==='outline')body.innerHTML=`<div class="panel"><label>项目名称<input id="name" value="${esc(c.name)}"></label><label>投标单位（选填）<input id="company" placeholder="留空时标记为待补充" value="${esc(c.company)}"></label>
 <div class="between"><strong>章节目录 · 每行一章</strong>${r.formatPage?cite(r.formatPage):'<small>AI 建议目录，请核对原件</small>'}</div>
 <textarea rows="12" id="outline">${esc(c.outline.join('\n'))}</textarea><p class="sub">按目录分批编写，相关内容将发往观麦 AI 网关。重新生成会覆盖当前编辑内容，请先下载留存。</p><br>${job.id==='longhua'?btn('reparse','新建样本解析任务','primary'):btn('write','生成投标初稿','primary')}</div>`
 if(tab==='outline'&&job.id==='longhua')body.querySelectorAll('input,textarea').forEach(x=>x.readOnly=true)
 if(tab==='draft')body.innerHTML=`<div class="action between wrap"><small>${job.draft.length} 章 · 请核对所有事实、承诺及【待补充】字段。</small><div class="row">${job.id==='longhua'?'':btn('save','保存修改','outline')}${btn('download',icon('down')+'下载 Word','primary')}</div></div>
 <div class="editor"><nav class="panel">${job.draft.map((x,i)=>`<a href="#ch${i}">${i+1}. ${esc(x.title)}</a>`).join('')}</nav><div>${job.draft.map((x,i)=>`<section class="panel" id="ch${i}"><h3>${i+1}. ${esc(x.title)}</h3><div class="chips">${x.refs.map(cite).join('')}</div><textarea class="body" ${job.id==='longhua'?'readonly':''} rows="${Math.min(24,Math.max(8,Math.ceil(x.body.length/32)))}">${esc(x.body)}</textarea></section>`).join('')}</div></div>`
}
document.addEventListener('input',e=>{if(e.target.matches('.body'))dirty=true})
window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue=''}})
function canLeave(){
 if(dirty&&!confirm('章节有未保存的修改，确定放弃修改并离开吗？'))return false
 dirty=false
 return true
}
async function openCitation(v){let x=await api(path()+'/page/'+v);showDialog('原文 · 第 '+v+' '+job.report.unit,`<pre>${esc(x.text)}</pre>${link(path()+'/source#page='+v,'查看原件')}`)}
async function action(a,v){
 if(!['save','download','close','back','cite'].includes(a)&&!canLeave())return
 switch(a){
 case 'close':case 'back':case 'backDetail':return nav.prev()
 case 'home':return nav.go('home')
 case 'upload':return nav.go('upload')
 case 'records':return nav.go('records')
 case 'demo':return demo?nav.openJob('longhua','report'):parse(true)
 case 'detail':return nav.openDetail(v)
 case 'attach':case 'chip':case 'retrySearch':case 'live':case 'annex':case 'page':
 case 'gdDownload':case 'gdAnalyze':return search.action(a,v)
 case 'job':return nav.openJob(v)
 case 'parse':return parse()
 case 'reparse':return parse(true)
 case 'retry':await api(path()+'/retry',{});return openJob(job.id)
 case 'tab':return nav.openJob(job.id,v)
 case 'cite':await openCitation(v);nav.overlay({cite:v});return
 case 'write':{
 let cfg={name:$('#name').value.trim(),company:$('#company').value.trim(),outline:$('#outline').value.split('\n').map(x=>x.trim()).filter(Boolean)}
 if(!cfg.name||!cfg.outline.length)throw Error('请补充项目名称和章节目录')
 await api(path()+'/write',cfg);return nav.openJob(job.id,'draft')}
 case 'save':case 'download':
 if(job.id!=='longhua'){let bodies=Array.from(document.querySelectorAll('.body'),x=>x.value);await api(path()+'/edit',bodies);dirty=false;bodies.forEach((x,i)=>job.draft[i].body=x)}
 if(a==='download')location.href=path()+'/file';else toast('已保存至本机')
 }
}
document.addEventListener('click',async e=>{
 let b=e.target.closest('[data-act]');if(!b)return
 b.disabled=true
 try{await action(b.dataset.act,b.dataset.v)}catch(err){toast(err.message)}finally{b.disabled=false}
})
historyList().then(nav.start).catch(e=>toast(e.message))
