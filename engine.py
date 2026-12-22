import re,json,hashlib,zipfile,threading
from concurrent.futures import ThreadPoolExecutor,as_completed
from pathlib import Path
from typing import TypedDict
from functools import lru_cache
import pymupdf
from docx import Document
from docx.oxml.ns import qn
from docx.oxml import OxmlElement
from docx.shared import Pt,Mm,RGBColor
from docx.enum.text import WD_COLOR_INDEX
from langgraph.graph import StateGraph, START, END
from model import ask,MODEL

def save(path,value):
    temp=path.with_suffix('.tmp')
    temp.write_text(json.dumps(value,ensure_ascii=False),encoding='utf8')
    temp.replace(path)

def read(path):
    return json.loads(path.read_text(encoding='utf8'))

def clean(s):
    return re.sub(r'[\x00-\x08\x0b-\x1f\ufffe\uffff]','',str(s)).strip()

@lru_cache
def ocr():
    from rapidocr_onnxruntime import RapidOCR
    return RapidOCR(intra_op_num_threads=3,inter_op_num_threads=1)

class State(TypedDict,total=False):
    folder:Path
    progress:object
    pages:list
    config:dict
    report:dict
    draft:list

def extract(state):
    root=state['folder']
    src=next(root.glob('source.*'))
    update=state['progress']
    pages=[]
    if src.suffix=='.pdf':
        with pymupdf.open(src) as d:
            if d.needs_pass: raise ValueError('请先解除 PDF 阅读密码')
            for i,page in enumerate(d,1):
                cached=root/f'p{i}.json'
                if not cached.exists():
                    text=clean(page.get_text())
                    scan=len(text)<55 and bool(page.get_image_info())
                    if scan:
                        update(5+int(44*i/len(d)),f'扫描页 OCR 识别中 · {i}/{len(d)}')
                        scale=min(2,1900/max(page.rect.width,page.rect.height))
                        img=page.get_pixmap(matrix=pymupdf.Matrix(scale,scale))
                        rows,_=ocr()(img.tobytes('png'))
                        if rows:text='\n'.join(r[1] for r in rows)
                    save(cached,dict(n=i,text=text,ocr=scan))
                pages.append(read(cached))
                if i%10==0 or i==len(d):update(5+int(44*i/len(d)),f'已读取 {i}/{len(d)} 页')
    else:
        with zipfile.ZipFile(src) as archive:
            if sum(x.file_size for x in archive.infolist())>800*1024**2: raise ValueError('DOCX 解压后超过 800 MB，请拆分文件')
        doc=Document(src)
        buf=''
        for item in doc.iter_inner_content():
            if hasattr(item,'rows'):
                lines=[' ｜ '.join(c.text for c in row.cells) for row in item.rows]
            else: lines=[item.text]
            for line in lines:
                buf+=clean(line)+'\n'
                while len(buf)>1700:
                    at=buf.rfind('\n',900,1700)
                    if at<0: at=1700
                    pages.append(dict(n=len(pages)+1,text=buf[:at].strip(),ocr=False))
                    buf=buf[at:].strip()
        if buf.strip():pages.append(dict(n=len(pages)+1,text=buf.strip(),ocr=False))
    if sum(len(p['text']) for p in pages)<40: raise ValueError('未提取到足够文字，图片版 Word 请转成 PDF 再上传')
    save(root/'pages.json',pages)
    return {'pages':pages}

topics={
'项目概况':'项目名称|采购人名称|项目编号|预算金额|最高限价|投标截止|开标时间|合同履行期限',
'资格审查':'资格要求|资格条件|特定资格|许可证|资质要求|资格性审查|联合体',
'采购需求':'采购需求|技术要求|项目需求|服务范围|交货期|配送时间|服务要求|技术规格',
'商务条款':'付款方式|支付方式|结算方式|服务期限|履约保证金|验收标准|违约责任',
'评分办法':'评分标准|评分细则|分值|得分|评分因素|评审标准|评分项|评标方法',
'无效投标':'废标|投标无效|无效投标|否决投标|符合性审查|不得出现|不予受理|实质性条款',
'材料与格式':'投标文件格式|文件夹/文件名称|投标文件组成|证明材料|签字盖章|必须提供|须提供|投标函'}
def collect(pages):
    groups={}
    for label,pattern in topics.items():
        matches=[]
        for p in pages:
            txt=p['text']
            hits=list(re.finditer(pattern,txt))
            if not hits:continue
            i=hits[0].start()
            matches.append((len(hits),dict(n=p['n'],quote=txt[max(0,i-45):i+260].strip())))
        groups[label]=[x[1] for x in sorted(matches,key=lambda x:-x[0])]
    return groups

def analyze(state):
    pages=state['pages']
    root=state['folder']
    state['progress'](55,'正在核对项目、评分条款与规定目录')
    groups=collect(pages)
    top={p['n'] for p in pages[:4]}
    for g in groups.values():top.update(x['n'] for x in g[:3])
    top.update(p['n'] for p in pages if re.search('文件夹/文件名称|^投标文件格式|^第.{1,4}章 *投标文件格式',p['text']))
    material={str(p['n']):p['text'][:2100] for p in pages if p['n'] in sorted(top)[:32]}
    report=dict(count=len(pages),chars=sum(len(x['text']) for x in pages),ocr=sum(x['ocr'] for x in pages),
                unit='页' if (root/'source.pdf').exists() else '段',groups=groups,
                empty=[p['n'] for p in pages if not p['text']])
    save(root/'evidence.json',report)
    info=ask('''材料是招标原文片段，键为物理页或段号。返回 {"name":"项目名称","number":"编号","buyer":"采购人","budget":"预算","deadline":"投标截止","summary":[{"label":"资格审查","text":"具体要求","n":3}],"outline":["投标函"],"formatPage":0}。缺失字段填未明确。summary依次概括项目概况、资格审查、采购需求、商务条款、评分办法、无效投标、材料与格式各段核心要求，保留重要数字、评分分项和风险，每项1-3条，引用实际提供的页号，找不到不写。outline 必须优先逐项照抄投标文件格式指定的文件名称清单，完整保持原顺序，不带序号，禁止把招标文件本身目录当投标目录。formatPage 为该清单页号。没有清单时按要求拟定6-10章含投标函、报价、证明、技术与商务响应，formatPage 填0。''',material,4200)
    report.update({k:clean(info.get(k) or '未明确')[:160] for k in ('name','number','buyer','budget','deadline')})
    report['summary']=[dict(label=clean(x['label']),text=clean(x['text']),n=int(x['n'])) for x in info.get('summary',[]) if str(x.get('n')) in material]
    report['outline']=[clean(x) for x in info['outline'] if isinstance(x,str) and clean(x)]
    report['formatPage']=int(info['formatPage']) if str(info.get('formatPage')) in material else 0
    if not report['outline']:raise ValueError('未识别目录，请重试')
    save(root/'report.json',report)
    return {'report':report}

def retrieve(pages,heads):
    terms=set(re.findall(r'[\u4e00-\u9fff]{2}', ' '.join(heads)))
    terms.update(re.findall(r'[\u4e00-\u9fff]{2}', ' '.join(x[1:] for x in heads)))
    def score(p):
        t=p['text']
        return 10*sum(h in t for h in heads)+sum(w in t for w in terms)+2*bool(re.search('评分标准|采购需求|技术要求|实质性条款',t))
    return {str(p['n']):p['text'][:2100] for p in sorted(pages,key=score,reverse=True)[:7] if score(p)}

def compose(state):
    root=state['folder']
    pages=read(root/'pages.json')
    rpt=read(root/'report.json')
    cfg=state['config']
    heads=cfg['outline']
    context={k:rpt[k] for k in ['number','buyer','budget','deadline','summary']}
    context.update(cfg)
    def batch(i):
        group=heads[i:i+4]
        key=hashlib.sha256(json.dumps([context,i,MODEL],sort_keys=True).encode()).hexdigest()
        dest=root/(key+'.json')
        if dest.exists():return read(dest)
        res=ask('''按 requested 给出的章名依次撰写实际可编辑的中文投标初稿。返回 {"sections":[{"body":"分段正文，用换行分隔","refs":[页码数字]}]}，一章一个对象，不写标题或Markdown。refs只能选原文 evidence 中的页号。以投标人角度逐项回应具体要求，技术服务章节写明执行步骤、验收记录、异常处置，覆盖评分点，每项方案约400至700字。投标函、报价、证明类按原文格式草拟可填写文本。对于需证明的能力、已有设备、业绩、人员、证件、承诺、报价绝不声称已具备，缺失处用【待补充：具体事项】，不得拿预算当报价。拟议行动与已有事实分开。缺模板时提示核对原表。不复制评审方语气。''',
                dict(project=context,requested=group,evidence=(ev:=retrieve(pages,group))),5200)
        if len(res['sections'])!=len(group):raise ValueError('模型返回的章节数有误，请重试')
        out=[]
        for title,entry in zip(group,res['sections']):
            if not clean(entry['body']):raise ValueError('模型返回空章节，请重试')
            out.append(dict(title=title,body=clean(entry['body']),refs=[int(n) for n in entry.get('refs',[]) if str(n) in ev]))
        save(dest,out)
        return out
    parts={}
    with ThreadPoolExecutor(max_workers=3) as pool:
        tasks={pool.submit(batch,i):i for i in range(0,len(heads),4)}
        for f in as_completed(tasks):
            parts[tasks[f]]=f.result()
            done=sum(map(len,parts.values()))
            state['progress'](int(94*done/len(heads)),f'已完成 {done}/{len(heads)} 章')
    draft=sum((parts[i] for i in sorted(parts)),[])
    save(root/'draft.json',draft)
    return {'draft':draft,'report':rpt}

def export(state):
    doc=Document()
    cfg=state['config']
    section=doc.sections[0]
    section.page_width=Mm(210)
    section.page_height=Mm(297)
    section.left_margin=section.right_margin=Mm(25)
    for style,size,font in [('Normal',12,'宋体'),('Heading 1',16,'黑体'),('Title',21,'黑体')]:
        s=doc.styles[style]
        s.font.name='Times New Roman'
        s.font.size=Pt(size)
        s.font.color.rgb=RGBColor.from_string('182C40')
        s.element.rPr.rFonts.set(qn('w:eastAsia'),font)
        s.paragraph_format.line_spacing=1.35
        s.paragraph_format.space_after=Pt(6)
    footer=section.footer.paragraphs[0]
    footer.alignment=1
    field=OxmlElement('w:fldSimple')
    field.set(qn('w:instr'),'PAGE')
    footer._p.append(field)
    section.header.paragraphs[0].add_run('投标文件初稿    /    待复核').font.size=Pt(9)
    doc.add_paragraph('投标文件',style='Title').paragraph_format.space_before=Pt(118)
    doc.add_heading(clean(cfg['name']),1)
    for key,val in [('项目编号',state['report']['number']),('投标单位',cfg['company'] or '【待补充】'),('签署日期','【待补充】')]:
        doc.add_paragraph(key+'　'+clean(val))
    doc.add_paragraph('初稿仅供复核。请按原件核对格式、签章、资格、报价和所有承诺。')
    doc.add_page_break()
    doc.add_heading('目录',1)
    for i,part in enumerate(state['draft'],1):
        p=doc.add_paragraph(f"{i:02}　"+clean(part['title']))
        p.paragraph_format.line_spacing=1.1
        p.paragraph_format.space_after=Pt(2)
    for i,part in enumerate(state['draft'],1):
        h=doc.add_heading(f"{i:02}　"+clean(part['title']),1)
        if i==1:h.paragraph_format.page_break_before=True
        table=None
        for line in clean(part['body']).splitlines():
            if not line.strip():continue
            if line.strip().startswith('|') and line.count('|')>=3:
                cells=[x.strip() for x in line.strip().strip('|').split('|')]
                if all(re.fullmatch('[-: ]+',x) for x in cells):continue
                if table is None or len(table.columns)!=len(cells):
                    table=doc.add_table(rows=0,cols=len(cells))
                    table.style='Table Grid'
                row=table.add_row()
                if len(table.rows)==1:
                    row._tr.get_or_add_trPr().append(OxmlElement('w:tblHeader'))
                entries=[(c.paragraphs[0],v) for c,v in zip(row.cells,cells)]
            else:
                table=None
                entries=[(doc.add_paragraph(),line)]
            for p,value in entries:
                for frag in re.split('(【[^】]*待[^】]*】)',value):
                    run=p.add_run(frag)
                    if table is not None:
                        run.font.size=Pt(10)
                        run.bold=len(table.rows)==1
                    if frag.startswith('【') and '待' in frag:run.font.highlight_color=WD_COLOR_INDEX.YELLOW
    path=state['folder']/'bid.docx'
    doc.save(path.with_suffix('.tmp'))
    path.with_suffix('.tmp').replace(path)
    return {}

def pipeline(*nodes):
    graph=StateGraph(State)
    prev=START
    for node in nodes:
        graph.add_node(node.__name__,node)
        graph.add_edge(prev,node.__name__)
        prev=node.__name__
    graph.add_edge(prev,END)
    return graph.compile()

parse_graph=pipeline(extract,analyze)
write_graph=pipeline(compose,export)
