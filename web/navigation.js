// Navigation state contains small view descriptors, never source documents.
export function navigation({search,home,upload,commercial,openJob,records,cite,canLeave,toast}){
  const modal=document.querySelector('#modal')
  const back=document.querySelector('#back')
  let current, generation=0, cancelPop=false
  const uploads=new Map(), outlines=new Map()
  const initial=()=>({bid:1,kind:'home',source:search.source,depth:0})
  history.scrollRestoration='manual'

  function replace(patch){
    current={...current,...patch}
    history.replaceState(current,'')
  }
  function snapshot(){
    if(!current||!modal.isConnected)return
    const extra={y:window.scrollY}
    if(current.kind==='home'){
      const state=search.capture()
      if(state)Object.assign(extra,{list:state,source:state.source})
    }
    if(current.kind==='upload'){
      const file=document.querySelector('#file')?.files[0]
      if(file)uploads.set(current.depth,file)
      extra.offline=!!document.querySelector('#offline')?.checked
    }
    if(current.kind==='job' && current.tab==='outline' && document.querySelector('#outline')){
      outlines.set(current.id,['name','company','outline'].map(id=>document.getElementById(id).value))
    }
    const offline=modal.querySelector('#gdOffline')
    if(offline)extra.offline=offline.checked
    const selected=modal.querySelector('#pickDoc input:checked')
    if(selected)extra.document=selected.value
    if(modal.open)extra.dialogY=modal.scrollTop
    replace(extra)
  }
  function controls(){
    back.hidden=!current.depth
    document.querySelectorAll('.nav').forEach(el=>{
      const on=el.dataset.act===(current.kind==='job'?'upload':current.kind)
      el.classList.toggle('on',on)
      if(on)el.setAttribute('aria-current','page')
      else el.removeAttribute('aria-current')
    })
  }
  async function render(state){
    const n=++generation
    controls()
    try{
      if(state.kind==='home'){
        const detail=search.restore(state.source,state.list,state.detail)
        if(detail!==state.detail)replace({detail})
        home()
      }else if(state.kind==='upload')upload(state.title,state.mode)
      else if(state.kind==='commercial')commercial()
      else if(state.kind==='records')await records()
      else if(state.kind==='job')await openJob(state.id,state.tab)
      if(n!==generation)return
      if(state.kind==='upload'){
        const file=uploads.get(state.depth)
        const offline=document.querySelector('#offline')
        if(offline)offline.checked=!!state.offline
        if(file && typeof DataTransfer==='function'){
          const input=document.getElementById('file')
          const transfer=new DataTransfer()
          transfer.items.add(file)
          input.files=transfer.files
          input.onchange()
        }
      }
      if(state.kind==='job'&&state.tab==='outline'&&outlines.has(state.id)){
        const values=outlines.get(state.id)
        for(const [i,id] of ['name','company','outline'].entries()){
          const el=document.getElementById(id)
          if(el)el.value=values[i]
        }
      }
      if(state.y!=null)window.scrollTo(0,state.y)
      if(state.detail!=null){
        await search.action('detail',current.detail)
        if(n!==generation)return
        const offline=modal.querySelector('#gdOffline')
        if(offline)offline.checked=!!state.offline
        if(state.picker!=null && modal.open){
          await search.restorePicker(state.picker)
          if(n!==generation)return
          const radio=modal.querySelectorAll('#pickDoc input')[state.document]
          if(radio)radio.click()
        }
      }
      if(state.cite!=null)await cite(state.cite)
      if(n===generation && modal.open)modal.scrollTop=state.dialogY||0
    }catch(e){
      if(n!==generation)return
      toast(e.message)
      if(state.kind==='job'){
        replace({kind:'records',id:null,tab:null,cite:null})
        controls()
        await records()
      }
    }
  }
  function push(next){
    const entry={...next,bid:1,depth:current.depth+1}
    for(const key of uploads.keys())if(key>=entry.depth)uploads.delete(key)
    history.pushState(entry,'')
    current=entry
    controls()
  }
  function go(kind,params={}){
    snapshot()
    if(kind===current.kind && !modal.open && (
      (kind==='home'&&(!params.source||params.source===current.source))||
      (kind==='upload'&&!current.title&&!params.title)||kind==='commercial'||kind==='records'||
      (kind==='job'&&params.id===current.id&&params.tab===current.tab)
    )){
      window.scrollTo(0,0)
      return
    }
    push({kind,...params,source:params.source||search.source})
    return render(current)
  }
  function overlay(params){
    snapshot()
    push({...current,...params,dialogY:0})
  }
  function prev(){
    if(current.depth)history.back()
    else if(modal.open)modal.close()
  }
  function closeModal(){
    if(current && (current.detail!=null || current.cite!=null)) prev()
    else if(modal.open) modal.close()
  }
  modal.addEventListener('cancel',e=>{e.preventDefault();closeModal()})
  window.addEventListener('popstate',e=>{
    if(!e.state?.bid)return
    if(cancelPop){cancelPop=false;return}
    if(!current.cite && !canLeave()){
      cancelPop=true
      history.go(current.depth-e.state.depth)
      return
    }
    current=e.state
    // Closing a citation or detail keeps the underlying form and scroll intact.
    if(modal.open && current.detail==null && current.cite==null){
      generation++
      modal.close()
      controls()
      return
    }
    render(current)
  })
  window.addEventListener('pagehide',snapshot)
  document.addEventListener('change',e=>{
    if(e.target.matches('#gdOffline,#offline,#pickDoc input,#file'))snapshot()
  })
  document.addEventListener('visibilitychange',()=>{if(document.hidden)snapshot()})
  return {
    go,prev,closeModal,overlay,replace,snapshot,
    newQuery(){
      const previous=current.list
      snapshot()
      if(previous?.results)replace({list:{...previous,position:current.y}})
      push({kind:'home',source:search.source})
    },
    openJob:(id,tab='')=>go('job',{id,tab}),
    openDetail(i){
      if(current.detail==null)overlay({detail:i})
      return search.action('detail',i)
    },
    picker(i){if(current.picker==null)overlay({picker:i})},
    start(){
      current=history.state?.bid?history.state:initial()
      replace({})
      return render(current)
    }
  }
}

export function recordsPage(data,{esc,btn,web}){
  const labels={ready:'已解析',done:'已完成',parse:'分析中',write:'处理中',error:'待重试'}
  const warning=web&&data.agentUnavailable?'<p class="notice">暂时无法读取历史记录，请稍后刷新。</p>':''
  const rows=data.rows.map(j=>{
    const pending=j.running||['parse','write'].includes(j.step)
    const date=j.updated?new Date(j.updated).toLocaleString('zh-CN',{hour12:false,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}):''
    return `<article class="record">
      <button class="record-open" data-act="job" data-v="${esc(j.id)}">
        <strong>${esc(j.project||j.file)}</strong>
        ${j.project?'<small>'+esc(j.file)+'</small>':''}
        <span class="record-meta">${j.modeLabel?'<span class="mode-badge">'+esc(j.modeLabel)+'</span>':''}<span class="tag">${esc(labels[j.step]||j.step||'查看任务')}</span>
          <small>${esc(date)}</small></span>
      </button>
      <div class="record-actions">${btn('job','查看','text',j.id)}
        ${web&&!pending&&!j.agent?btn('remove','删除','text',j.id):''}</div>
    </article>`
  }).join('')
  return `<div class="between"><h1>分析历史</h1><small>共 ${data.rows.length} 条</small></div>
    ${warning}<div class="panel records">${rows||'<div class="center"><h3>暂无分析记录</h3><p class="sub">上传招标文件即可开始分析。</p><br>'+btn('upload','导入招标文件','primary')+'</div>'}</div>`
}
