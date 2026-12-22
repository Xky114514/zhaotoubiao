import {unzipSync,strFromU8} from 'fflate'
async function recognizer(){
 if(!window.Tesseract)await new Promise((resolve,reject)=>{
  const script=document.createElement('script')
  script.onload=resolve;script.onerror=reject;script.src='/tools/tesseract.js'
  document.head.append(script)
 })
 const base=location.origin+'/tools'
 return window.Tesseract.createWorker('chi_sim',1,{workerPath:base+'/worker.js',corePath:base+'/core.wasm.js',langPath:base,workerBlobURL:false})
}
export async function extract(file,progress){
 const pages=[]
 const push=(text,ocr=false)=>pages.push({n:pages.length+1,text:text.trim(),ocr})
 if(/\.docx$/i.test(file.name)){
  const doc=unzipSync(new Uint8Array(await file.arrayBuffer()),{filter:x=>x.name==='word/document.xml'&&x.originalSize<60000000})['word/document.xml']
  if(!doc)throw Error('无法读取 Word 正文，请转成 PDF')
  const xml=new DOMParser().parseFromString(strFromU8(doc),'application/xml')
  let buf=''
  for(const p of xml.getElementsByTagNameNS('*','p')){
   for(const el of p.getElementsByTagNameNS('*','*')){
    if(el.localName==='t')buf+=el.textContent
    if(el.localName==='br'||el.localName==='cr')buf+='\n'
    if(el.localName==='tab')buf+='\t'
   }
   buf+='\n'
   while(buf.length>1800){push(buf.slice(0,1800));buf=buf.slice(1800)}
  }
  if(buf.trim())push(buf)
 }else{
  const pdf=await import('/tools/pdf.mjs')
  pdf.GlobalWorkerOptions.workerSrc='/tools/pdf.worker.mjs'
  const doc=await pdf.getDocument({data:await file.arrayBuffer(),cMapUrl:'/tools/cmaps/',cMapPacked:true,standardFontDataUrl:'/tools/standard_fonts/',isEvalSupported:false}).promise
  let worker
  try{
   for(let n=1;n<=doc.numPages;n++){
    progress(Math.round(75*n/doc.numPages),'读取第 '+n+' / '+doc.numPages+' 页')
    const page=await doc.getPage(n)
    const {items}=await page.getTextContent()
    let text=items.map(i=>i.str+(i.hasEOL?'\n':'')).join('').trim()
    const scan=text.replace(/\s/g,'').length<42&&(await page.getOperatorList()).fnArray.some(x=>[pdf.OPS.paintImageXObject,pdf.OPS.paintInlineImageXObject].includes(x))
    if(scan){
     progress(Math.round(75*n/doc.numPages),'本地识别扫描页 '+n+' / '+doc.numPages)
     worker??=await recognizer()
     const c=document.createElement('canvas'), v=page.getViewport({scale:1})
     const viewport=page.getViewport({scale:Math.min(2.3,2000/Math.max(v.width,v.height))})
     c.width=viewport.width;c.height=viewport.height
     await page.render({canvasContext:c.getContext('2d'),viewport}).promise
     text=(await worker.recognize(c)).data.text||text
    }
    push(text,scan);page.cleanup()
   }
  }finally{await worker?.terminate();await doc.destroy()}
 }
 if(!pages.some(p=>p.text.length>15))throw Error('未能提取正文，请检查文件或转成 PDF 后重试')
 return pages
}
