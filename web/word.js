import {Document,Packer,Paragraph,HeadingLevel,TextRun,PageBreak,Table,TableRow,TableCell,WidthType} from 'docx'
export async function exportDoc(job){
 const {config,report,draft}=job
 const plain=s=>String(s).replace(/[\x00-\x08\x0b-\x1f\ufffe\uffff]/g,'')
 const para=(s,heading)=>new Paragraph({heading,spacing:{after:130,line:365},children:plain(s).split(/(【[^】]*待[^】]*】)/).map(t=>new TextRun({text:t,highlight:t.startsWith('【')&&t.includes('待')?'yellow':undefined}))})
 const title=s=>para(s,HeadingLevel.HEADING_1)
 const br=()=>new Paragraph({children:[new PageBreak()]})
 const content=[title('投标文件初稿'),title(config.name),para('项目编号　'+report.number),para('投标单位　'+(config.company||'【待补充】')),para('请对照原件复核资格、报价、签章与承诺。'),br(),title('目录'),...draft.map((x,i)=>para((i+1)+'　'+x.title)),br()]
 for(const [i,part] of draft.entries()){
  content.push(title((i+1)+'　'+part.title))
  let rows=[]
  const flush=()=>{
   if(rows.length)content.push(new Table({width:{size:100,type:WidthType.PERCENTAGE},rows}))
   rows=[]
  }
  for(const raw of part.body.split('\n')){
   const line=raw.trim()
   if(/^\|.*\|.*\|$/.test(line)){
    if(/^[|\s:-]+$/.test(line))continue
    rows.push(new TableRow({children:line.slice(1,-1).split('|').map(t=>new TableCell({children:[para(t)]}))}))
   }else{flush();if(line)content.push(para(line))}
  }
  flush()
 }
 const blob=await Packer.toBlob(new Document({styles:{default:{document:{run:{font:'宋体',size:24}}}},sections:[{children:content}]}))
 const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=config.name.slice(0,70).replace(/[\\/:*?"<>|]/g,'')+'-投标初稿.docx'
 document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
}
