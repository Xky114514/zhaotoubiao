import {client,download,source} from './client.js'
const $=q=>document.querySelector(q), app=$('#app'), modal=$('#modal')
const paths={logo:'M3 6l9-4 9 4-9 5z M3 11l9 5 9-5 M3 16l9 5 9-5',search:'M20 20l-5-5 M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0',write:'M13 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-8 M17 3a2 2 0 0 1 3 3L11 15l-4 1 1-4z',upload:'M12 16V3m-5 5 5-5 5 5 M3 14v5a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5',next:'M9 5l7 7-7 7',file:'M14 2H5v20h14V7z M14 2v6h5 M9 13h6 M9 17h4',link:'M10 5H4v15h15v-6 M13 4h7v7 M20 4L10 14',down:'M12 3v13m-5-5 5 5 5-5 M3 16v5h18v-5'}
const icon=k=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+paths[k]+'"/></svg>'
document.querySelectorAll('[data-icon]').forEach(x=>x.innerHTML=icon(x.dataset.icon))
const esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
const btn=(a,t,c='text',v='')=>`<button class="${c}" data-act="${a}" data-v="${esc(v)}">${t}</button>`
const site='https://search.vip.qianlima.com/openTender.html#?newAreas=5&tabindex=1'
const link=(url,label)=>`<a target="_blank" rel="noopener noreferrer" href="${esc(url)}">${label} ${icon('link')}</a>`
const yuan=v=>Number(v)>0?(+v>=10000?(+v/10000).toLocaleString('zh-CN',{maximumFractionDigits:4})+' 万元':Number(v).toLocaleString()+' 元'):'未披露'
let dirty=false
let results,query='',job,selected='',timer,tab='report',sequence=0,demo=false,toastTimer
const api=client
function toast(t){let el=$('#toast');el.textContent=t;el.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.hidden=true,4400)}
function view(t,home=false){
 clearTimeout(timer);sequence++;modal.close();window.scrollTo(0,0)
 $('#crumb').textContent=t
 document.querySelectorAll('.nav').forEach((x,i)=>x.classList.toggle('on',i===Number(!home)))
}
async function historyList(){
 let data=await api('/api/jobs');demo=data.demo;$('#model').textContent=data.model
 $('#history').innerHTML=data.rows.map(x=>btn('job',esc(x.file),'hist',x.id)).join('')||'<div class="hist" style="color:#90aeb2">暂无导入文件</div>'
}
function home(){
 view('智能搜标',true)
 app.innerHTML=`<section class="hero"><h1>今天想找什么项目？</h1><p>搜索千里马招标公告，或用一句话描述采购需求。</p>
 <form class="searchbox" id="search">${icon('search')}<input id="q" aria-label="搜索关键词" maxlength="150" placeholder="例如，最近一个月深圳学校的食材配送项目" value="${esc(query)}" required>
 <select id="days" aria-label="发布时间"><option value="0">智能识别时间</option><option value="7">近 7 天</option><option value="30">近 30 天</option><option value="90">近 90 天</option></select>
 <button class="primary" id="go">搜索项目</button></form>
 <div class="chips">试试搜索 ${['广东食材配送','深圳学校食堂','广州物业服务','生鲜冷链运输'].map(x=>btn('chip',x,'',x)).join('')}</div></section>
 <div class="grid">${btn('upload',`<span class="blockicon">${icon('upload')}</span><div><strong>导入招标文件</strong><small>上传 PDF 或 DOCX，提取条款和目录</small></div>${icon('next')}`,'card')}
 ${btn('demo',`<span class="blockicon blue">${icon('file')}</span><div><strong>${demo?'查看实测标书':'试用真实文件'}</strong><small>龙华食堂配送 · 59 页历史招标文件</small></div>${icon('next')}`,'card')}</div>
 <div id="results"></div>`
 $('#search').onsubmit=e=>{e.preventDefault();find()}
 if(results){renderList()}
 else find(1,true)
}
async function find(page=1,initial=false,reuse=false,annex=results?.annex||false){
 const seq=++sequence
 query=$('#q').value.trim()
 let p=initial?{q:'食材配送',terms:['食材配送'],area:'广东省',days:30,page}:reuse?{q:query||results.terms.join(' '),terms:results.terms,area:results.area,days:results.days,page}:{q:query,days:+$('#days').value,page}
 p.annex=annex
 if(!p.q)return toast('请输入关键词')
 $('#go').disabled=true;$('#results').innerHTML='<div class="panel center">正在查询千里马招标公告…</div>'
 try{
  let data=await api('/api/search',p)
  if(seq!==sequence)return
  results=data;renderList()
 }catch(e){if(seq===sequence){results=null;$('#results').innerHTML=`<div class="panel center">${esc(e.message)}<p>${btn('retrySearch','重新搜索')}　${link(site,'前往千里马')}</p></div>`}}
 finally{if(seq===sequence&&$('#go'))$('#go').disabled=false}
}
function renderList(){
 const {items,total,terms,area,days,page,more}=results
 $('#results').innerHTML=`<div class="between wrap"><div class="row"><h2>招标公告</h2><span class="tag">${esc(area||'全国')} · ${esc(terms.join(' + '))}${days?' · 近 '+days+' 天':''}</span></div>
 <div class="row">${btn('annex',results.annex?'✓ 仅看有附件 · 取消':'仅看有附件','text')}<small>千里马实时查询　共 ${esc(total)} 条</small></div></div>
 <div class="panel list"><div class="item labels"><span>项目名称 / 采购单位</span><span>预算金额</span><span>发布时间</span><span class="last right">操作</span></div>
 ${items.map((x,i)=>btn('detail',`<div><strong>${esc(x.title)}</strong><small>${esc(x.areaName)}　·　${esc(x.purchasingUnit||'采购单位未披露')}</small></div><div class="amount">${yuan(x.budgetAmount)}</div><div class="sub">${esc(x.publishTime)}</div><div class="last text right">查看详情</div>`,'item',i)).join('')||'<p class="center">暂无匹配公告，请缩短关键词或扩大地区范围。</p>'}
 <div class="head between wrap"><small>免费查询仅含基础信息。完整公告、附件及截止时间请到千里马核实。</small><div class="row">${page>1?btn('page','上一页','text',page-1):''} 第 ${page} 页 ${more?btn('page','下一页','text',page+1):''}</div></div></div>`
}
function showDialog(title,html){
 modal.innerHTML=`<div class="between"><h2>${esc(title)}</h2>${btn('close','关闭')}</div>${html}`;modal.showModal()
}
function detail(i){
 const x=results.items[i]
 showDialog('公告详情',`<h2 style="margin:20px 0">${esc(x.title)}</h2>
 <dl><dt>采购单位</dt><dd>${esc(x.purchasingUnit||'未披露')}</dd><dt>项目地区</dt><dd>${esc(x.areaName)}</dd><dt>预算金额</dt><dd>${yuan(x.budgetAmount)}</dd><dt>发布时间</dt><dd>${esc(x.publishTime)}</dd><dt>公告阶段</dt><dd>${esc(x.infoType)}</dd></dl>
 <div class="notice">千里马免费接口未提供附件及截止时间。请在原站核对公告，取得文件后返回上传。登录或下载可能需要会员权限或积分。</div>
 <div class="between wrap">${link('https://search.vip.qianlima.com/openTender.html#?tabindex=1&keywords='+encodeURIComponent(x.title),'在千里马搜索原题')} ${btn('attach','上传此项目文件','primary',i)}</div>`)
}
function upload(title=''){
 view('标书编写 / 导入文件');selected=title
 app.innerHTML=`<h1>导入招标文件</h1><div class="panel">
 ${title?'<h3>'+esc(title)+'</h3><p class="sub">请确认上传的文件与所选公告一致。</p><br>':''}
 <label class="drop" id="drop">${icon('upload')}<span id="filename">点击或拖放文件到这里</span><p class="sub">PDF、DOCX · 最大 300 MB · 扫描版 PDF 支持本地 OCR</p><input type="file" id="file" accept=".docx,.pdf" hidden style="display:none"></label>
 <p class="sub">原文件仅在浏览器读取，刷新或关闭页面将清空任务，请及时下载。默认通过服务端将相关文字片段发送给 DeepSeek。全站每天共享 15 次模型请求，超限后自动改用本地规则。<br><label><input id="offline" type="checkbox" style="width:auto"> 仅在浏览器中提取和生成，不发送内容给模型</label></p><br>
 <div class="between">${btn('demo','查看龙华配送历史样本')}${btn('parse','开始解析','primary')}</div></div>`
 let f=$('#file'),drop=$('#drop')
 f.onchange=()=>$('#filename').textContent=f.files[0]?.name||'点击选择文件'
 drop.ondragover=e=>e.preventDefault()
 drop.ondrop=e=>{e.preventDefault();f.files=e.dataTransfer.files;f.onchange()}
}
async function parse(sample=false){
 const f=sample?new File([await (await fetch('/longhua.pdf')).blob()],'龙华食堂配送.pdf'):$('#file').files[0]
 if(!f||!/\.(pdf|docx)$/i.test(f.name)||f.size>300*1024**2)throw Error('请选择 300 MB 内的 PDF 或 DOCX')
 const form=new FormData();form.append('file',f);form.append('offline',!sample&&$('#offline').checked?'1':'0');form.append('project',sample?'':selected)
 const j=await api('/api/upload',form);await openJob(j.id)
}
async function openJob(id,prefer=''){
 view('标书编写 / 任务详情')
 let seq=sequence
 const poll=async()=>{
  let j=await api('/api/job/'+id)
  if(seq!==sequence)return
  job=j
  if(['parse','write','error'].includes(j.step)){
   app.innerHTML=`<div class="panel center"><h2>${esc(j.file)}</h2><p>${esc(j.msg)}</p><progress max="100" value="${j.pct}"></progress><p>${j.step==='error'?btn('retry','继续处理','primary'):'任务正在运行，请勿刷新或关闭标签页。'}</p></div>`
   if(j.step!=='error')timer=setTimeout(()=>poll().catch(e=>toast(e.message)),1600)
  }else{tab=prefer||(j.step==='done'?'draft':'report');renderJob();historyList()}
 }
 await poll();historyList()
}
const path=()=>'/api/job/'+job.id
const cite=n=>btn('cite','第 '+n+' '+job.report.unit,'tag',n)
function renderJob(){
 const r=job.report,c=job.config||r
 app.innerHTML=`<div class="between wrap"><h2>${esc(r.name)}</h2>${link(source(job.id),'查看原件')}</div>
 <p class="sub">${esc(job.file)}　·　${r.count} ${r.unit}　·　${r.chars.toLocaleString()} 字符　·　OCR ${r.ocr} 页</p>
 ${job.note?'<div class="notice">'+esc(job.note)+'</div>':''}
 ${job.remaining!=null?'<p class="sub">本次调用后全站今日剩余模型请求 '+esc(job.remaining)+' / 15 次，北京时间零点重置。</p>':''}
 ${job.project?'<p>关联公告　'+esc(job.project)+'（请核对文件与公告是否一致）</p>':''}
 ${job.id==='longhua'?'<p class="notice">历史实测样本，仅供试用。当前查看已生成内容，不消耗模型额度。'+btn('reparse','重新解析为新任务（调用模型）')+'</p>':''}
 ${r.empty.length?'<p class="notice">以下位置未提取文字，请核对原件。'+r.empty.join('、')+'</p>':''}
 <div class="tabs">${[['report','解析结果'],['raw','条款原文'],['outline','编写目录'],...(job.draft?[['draft','标书预览']]:[])].map(([v,t])=>btn('tab',t,v===tab?'active':'',v)).join('')}</div><div id="body"></div>`
 let body=$('#body')
 if(tab==='report')body.innerHTML=`<div class="panel"><div class="between"><h2>项目信息</h2>${btn('tab','确认目录并编写','primary','outline')}</div>
 <dl>${[['项目编号',r.number],['采购单位',r.buyer],['项目预算',r.budget],['投标截止',r.deadline]].map(([k,v])=>'<dt>'+k+'</dt><dd>'+esc(v)+'</dd>').join('')}</dl>
 <p class="sub">根据重点片段提取，引用位置仅作定位。请对照原件复核金额、评分与无效投标条件。</p>
 ${r.summary.map(x=>`<div class="clause"><div class="between"><h3>${esc(x.label)}</h3>${cite(x.n)}</div><p>${esc(x.text)}</p></div>`).join('')}</div>`
 if(tab==='raw')body.innerHTML=`<div class="panel"><p class="sub">按关键词定位的原文片段，点击页码或段号查看上下文。</p>${Object.entries(r.groups).map(([k,g])=>`<details><summary>${esc(k)}　${g.length} 处</summary>${g.map(x=>`<div class="clause">${cite(x.n)}<pre>${esc(x.quote)}</pre></div>`).join('')}</details>`).join('')}</div>`
 if(tab==='outline')body.innerHTML=`<div class="panel"><label>项目名称<input id="name" value="${esc(c.name)}"></label><label>投标单位（选填）<input id="company" placeholder="留空时标记为待补充" value="${esc(c.company)}"></label>
 <div class="between"><strong>章节目录 · 每行一章</strong>${r.formatPage?cite(r.formatPage):'<small>建议目录，请核对原件</small>'}</div>
 <textarea rows="12" id="outline">${esc(c.outline.join('\n'))}</textarea><p class="sub">${job.offline?'使用本地规则生成。':'每 4 章最多调用一次 DeepSeek，提交相应原文片段与填写的信息。'}重新生成会覆盖当前编辑内容，请先下载留存。</p><br>${job.id==='longhua'?btn('reparse','新建样本解析任务','primary'):btn('write','生成投标初稿','primary')}</div>`
 if(tab==='outline'&&job.id==='longhua')body.querySelectorAll('input,textarea').forEach(x=>x.readOnly=true)
 if(tab==='draft')body.innerHTML=`<div class="action between wrap"><small>${job.draft.length} 章 · 请核对所有事实、承诺及【待补充】字段。</small><div class="row">${job.id==='longhua'?'':btn('save','保存修改','outline')}${btn('download',icon('down')+'下载 Word','primary')}</div></div>
 <div class="editor"><nav class="panel">${job.draft.map((x,i)=>`<a href="#ch${i}">${i+1}. ${esc(x.title)}</a>`).join('')}</nav><div>${job.draft.map((x,i)=>`<section class="panel" id="ch${i}"><h3>${i+1}. ${esc(x.title)} ${x.local?"（本地提纲）":""}</h3><div class="chips">${x.refs.map(cite).join('')}</div><textarea class="body" ${job.id==='longhua'?'readonly':''} rows="${Math.min(24,Math.max(8,Math.ceil(x.body.length/32)))}">${esc(x.body)}</textarea></section>`).join('')}</div></div>`
}
document.addEventListener('input',e=>{if(e.target.matches('.body'))dirty=true})
window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue=''}})
async function action(a,v){
 if(dirty&&!['save','download','close','cite'].includes(a)){
  if(!confirm('章节有未保存的修改，确定放弃修改并离开吗？'))return
  dirty=false
 }
 switch(a){
 case 'close':return modal.close()
 case 'home':return home()
 case 'upload':return upload()
 case 'demo':return demo?openJob('longhua','report'):parse(true)
 case 'attach':return upload(results.items[v].title)
 case 'detail':return detail(v)
 case 'chip':$('#q').value=v;return find()
 case 'retrySearch':return find(1,!$('#q').value.trim())
 case 'annex':return find(1,false,true,!results.annex)
 case 'page':$('#results').scrollIntoView();return find(+v,false,true)
 case 'job':return openJob(v)
 case 'parse':return parse()
 case 'reparse':return parse(true)
 case 'retry':await api(path()+'/retry',{});return openJob(job.id)
 case 'tab':tab=v;renderJob();window.scrollTo(0,0);break
 case 'cite':{let x=await api(path()+'/page/'+v);showDialog('原文 · 第 '+v+' '+job.report.unit,`<pre>${esc(x.text)}</pre>${link(path()+'/source#page='+v,'查看原件')}`);break}
 case 'write':{
 let cfg={name:$('#name').value.trim(),company:$('#company').value.trim(),outline:$('#outline').value.split('\n').map(x=>x.trim()).filter(Boolean)}
 if(cfg.outline.length>100||cfg.outline.some(x=>x.length>180))throw Error('最多 100 章，每章标题不超过 180 字');if(!cfg.name||!cfg.outline.length)throw Error('请补充项目名称和章节目录')
 await api(path()+'/write',cfg);return openJob(job.id)}
 case 'save':case 'download':
 if(job.id!=='longhua'){let bodies=Array.from(document.querySelectorAll('.body'),x=>x.value);await api(path()+'/edit',bodies);dirty=false;bodies.forEach((x,i)=>job.draft[i].body=x)}
 if(a==='download')await download(job);else toast('已保存至当前标签页')
 }
}
document.addEventListener('click',async e=>{
 let b=e.target.closest('[data-act]');if(!b)return
 b.disabled=true
 try{await action(b.dataset.act,b.dataset.v)}catch(err){toast(err.message)}finally{b.disabled=false}
})
historyList().then(home).catch(e=>toast(e.message))

