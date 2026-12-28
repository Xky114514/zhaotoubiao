import shutil,uuid,threading,re,traceback,json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from fastapi import FastAPI,HTTPException,UploadFile,Form,Request
from fastapi.responses import FileResponse,JSONResponse
from starlette.middleware.trustedhost import TrustedHostMiddleware
from pydantic import BaseModel,Field
from model import ROOT,MODEL
from engine import read,save,parse_graph,write_graph,export,clean
import search
from web.gd.service import router_for
from food_collection import router as collection_router
from web.gd.catalog import Catalog, Disk
from web.gd.warm import local_update

app=FastAPI(docs_url=None,redoc_url=None,openapi_url=None)
app.include_router(router_for("local", Catalog(Disk())))
app.include_router(collection_router)
app.add_middleware(TrustedHostMiddleware,allowed_hosts=['127.0.0.1','localhost'])
data=ROOT/'data'
data.mkdir(exist_ok=True)
pool=ThreadPoolExecutor(max_workers=1)
lock=threading.RLock()
running=set()
sample='深圳市医疗保障局龙华分局食堂食材配送服务.pdf'

@app.middleware('http')
async def protect(request,call_next):
    if request.method!='GET' and request.headers.get('x-bid')!='local':
        return JSONResponse({'detail':'仅支持本机页面操作'},403)
    response=await call_next(request)
    response.headers['Cache-Control']='no-store'
    response.headers['X-Content-Type-Options']='nosniff'
    response.headers['Content-Security-Policy']="default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'"
    return response

@app.get('/')
def index():return FileResponse(ROOT/'index.html')
@app.get('/ui.js')
def js():return FileResponse(ROOT/'ui.js',media_type='application/javascript')
@app.get('/navigation.js')
@app.get('/tenders.js')
@app.get('/tenders.css')
@app.get('/zip-reader.js')
def shared_asset(request: Request):
    name=Path(request.url.path).name
    return FileResponse(ROOT/'web'/('public' if name.endswith('.css') else '')/name,
                        media_type='text/css' if name.endswith('.css') else 'application/javascript')
@app.get('/sample')
def pdf():return FileResponse(ROOT/'sample/longhua.pdf',media_type='application/pdf')

@app.get('/gd/regions.json')
def regions():return FileResponse(ROOT/'web/gd/regions.json',media_type='application/json')

class Query(BaseModel):
    annex:bool=False
    q:str=Field(max_length=150)
    area:str=Field(default='',max_length=50)
    days:int=Field(default=0,ge=0,le=3650)
    page:int=Field(default=1,ge=1,le=100)
    terms:list[str]=Field(default_factory=list,max_length=5)

def error(e):
    if isinstance(e,json.JSONDecodeError): return '收到的响应格式异常，请重试'
    if isinstance(e,ValueError):return str(e)[:170]
    return f'处理未完成（{type(e).__name__}），请检查文件、网络后重试'

@app.post('/api/search')
def query(b:Query):
    if not b.q.strip():raise HTTPException(400,'请输入搜索内容')
    try:
        parse={'terms':b.terms,'area':'','days':0} if b.terms else search.interpret(b.q.strip())
        if not parse['terms']: raise ValueError('请加入业务关键词，如食材配送')
        return search.search(parse['terms'],b.area or parse['area'],b.days or parse['days'],b.page,b.annex)
    except Exception as e:raise HTTPException(502,error(e))

def folder(uid):
    if not re.fullmatch('[a-f0-9]{32}|longhua',uid) or not (data/uid).is_dir(): raise HTTPException(404,'未找到任务')
    return data/uid

def meta(root):
    f=root/'status.json'
    if f.exists():return read(f)
    return dict(id=root.name,file=sample,project='',step='done',pct=100,msg='实测样本')

def run(root,phase):
    with lock:
        if root in running: raise HTTPException(409,'处理中')
        running.add(root)
        status=meta(root)
        def update(pct,msg,step=phase):
            with lock:
                status.update(step=step,pct=pct,msg=msg,phase=phase)
                save(root/'status.json',status)
        update(1,'排队中')
    def task():
        try:
            if phase=='parse':
                update(3,'正在读取文件')
                parse_graph.invoke(dict(folder=root,progress=update))
                update(100,'解析完成','ready')
            else:
                update(3,'正在按目录撰写')
                write_graph.invoke(dict(folder=root,progress=update,config=read(root/'config.json')))
                update(100,'编写完成','done')
        except Exception as e:
            update(status['pct'],error(e),'error')
        finally:
            with lock:running.discard(root)
    pool.submit(task)
    return status

@app.get('/api/jobs')
def jobs():
    with lock:
        rows=[dict(meta(f.parent),updated=int(f.stat().st_mtime*1000)) for f in sorted(data.glob('*/status.json'),key=lambda x:-x.stat().st_mtime) if f.parent.name!='longhua']
        return dict(rows=rows,model=MODEL,demo=(data/'longhua/bid.docx').exists())

@app.post('/api/upload')
def upload(file:UploadFile,project:str=Form(''),collectionId:str=Form(''),attachmentId:str=Form(''),collectionSource:str=Form('')):
    association={}
    if collectionId:
        if not re.fullmatch('[a-f0-9]{24}',collectionId) or collectionSource not in ('food','foodcloud') or (attachmentId and not re.fullmatch('[a-f0-9]{64}',attachmentId)):
            raise HTTPException(400,'采集项目标识无效')
        association=dict(collectionId=collectionId,attachmentId=attachmentId,collectionSource=collectionSource)
    ext=Path(file.filename or '').suffix.lower()
    if ext not in ['.pdf','.docx'] or file.file.read(4)!=(b'%PDF' if ext=='.pdf' else b'PK\x03\x04'):
        raise HTTPException(400,'请选择有效的 PDF 或 DOCX 文件')
    if file.size and file.size>300*1024**2:raise HTTPException(413,'文件超过 300 MB，请拆分上传')
    file.file.seek(0)
    root=data/uuid.uuid4().hex
    root.mkdir()
    with (root/('source'+ext)).open('wb') as fp:shutil.copyfileobj(file.file,fp,1024*1024)
    save(root/'status.json',dict(id=root.name,file=file.filename,project=project[:250],**association))
    return run(root,'parse')

@app.get('/api/job/{uid}')
def job(uid:str):
    root=folder(uid)
    with lock:
        out=meta(root)
        if root not in running and out['step'] in ('parse','write'):out.update(step='error',msg='上次任务已中断，可继续处理')
        for key in ('report','config','draft'):
            f=root/(key+'.json')
            if f.exists() and (key!='draft' or out['step']=='done'):out[key]=read(f)
    return out

@app.post('/api/job/{uid}/retry')
def retry(uid:str):
    root=folder(uid)
    return run(root,meta(root).get('phase','parse'))

class Config(BaseModel):
    company:str=Field(max_length=160)
    name:str=Field(min_length=1,max_length=230)
    outline:list[str]=Field(min_length=1,max_length=100)

@app.post('/api/job/{uid}/write')
def write(uid:str,cfg:Config):
    if uid=='longhua':raise HTTPException(403,'样本只读')
    root=folder(uid)
    with lock:
        if root in running or not (root/'report.json').exists():raise HTTPException(409,'请等待解析完成')
        if any(len(h)>200 or not h.strip() for h in cfg.outline):raise HTTPException(400,'请检查目录，每行一个标题，最多200字')
        save(root/'config.json',cfg.model_dump())
        return run(root,'write')

@app.post('/api/job/{uid}/edit')
def edit(uid:str,bodies:list[str]):
    if uid=='longhua':raise HTTPException(403,'样本只读')
    root=folder(uid)
    with lock:
        if root in running or meta(root)['step']!='done':raise HTTPException(409,'任务正在处理')
        draft=read(root/'draft.json')
        if len(bodies)!=len(draft):raise HTTPException(400,'章节数量已改变，请刷新')
        for part,body in zip(draft,bodies):part['body']=clean(body)
        export(dict(folder=root,config=read(root/'config.json'),draft=draft,report=read(root/'report.json')))
        save(root/'draft.json',draft)
    return {'ok':True}

@app.get('/api/job/{uid}/file')
def download(uid:str):
    root=folder(uid)
    if meta(root)['step']!='done':raise HTTPException(409,'请等待生成完成')
    return FileResponse(root/'bid.docx',filename=re.sub(r'[\\/:*?"<>|]','',read(root/'config.json')['name'])[:55]+'-投标初稿.docx')

@app.get('/api/job/{uid}/source')
def source(uid:str):
    root=folder(uid)
    f=next(root.glob('source.*'))
    return FileResponse(f,media_type='application/pdf' if f.suffix=='.pdf' else None,filename=None if f.suffix=='.pdf' else 'source.docx')

@app.get('/api/job/{uid}/page/{n}')
def snippet(uid:str,n:int):
    pages=read(folder(uid)/'pages.json')
    if not 1<=n<=len(pages):raise HTTPException(404)
    return pages[n-1]

if __name__=='__main__':
    threading.Thread(target=local_update, daemon=True).start()
    import uvicorn
    uvicorn.run(app,host='127.0.0.1',port=8765,access_log=False)
