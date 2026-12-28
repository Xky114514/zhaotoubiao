"""Read-only catalog plus an explicit, non-persistent user-requested transfer."""
import re
from pathlib import Path
from typing import Literal
import httpx
from fastapi import APIRouter,HTTPException,Query,Response

router=APIRouter(prefix="/api/collection")
Mode=Literal["food","foodcloud"]

def read_catalog(mode,path,params=None,binary=False,transfer=False):
    headers={}
    if mode=="foodcloud":
        base="https://gd-food-tender.vercel.app"
    else:
        base="http://127.0.0.1:8766"
    try:
        if transfer:headers['X-Collector']='manual'
        res=httpx.request('POST' if transfer else 'GET',base+'/api/'+path,headers=headers,params=params,timeout=95,
                      trust_env=mode=="foodcloud",follow_redirects=False)
        if transfer and res.status_code in (404,409,422,429):
            raise HTTPException(res.status_code,str(res.json().get('detail','请在原站获取文件'))[:160])
        res.raise_for_status()
        if binary:
            return Response(res.content,media_type="application/octet-stream",
                            headers={"Content-Disposition":"attachment"})
        return res.json()
    except (httpx.HTTPError,ValueError):
        raise HTTPException(503,"采集库暂不可用，请检查网络或启动本机数据采集器")

@router.get("/{mode}/projects")
def search_archive(mode:Mode,q:str=Query("",max_length=150),days:int=0,page:int=Query(1,ge=1)):
    return read_catalog(mode,"projects",dict(q=q,days=days,page=page))

@router.get("/{mode}/projects/{pid}")
def project_archive(mode:Mode,pid:str):
    if not re.fullmatch("[a-f0-9]{24}",pid):raise HTTPException(404)
    return read_catalog(mode,"projects/"+pid)

@router.get("/{mode}/files/{fid}/{action}")
def file_archive(mode:Mode,fid:str,action:Literal["download","pages"]):
    if not re.fullmatch("[a-f0-9]{64}",fid):raise HTTPException(404)
    return read_catalog(mode,"files/"+fid+"/"+action,binary=action=="download")

@router.post("/{mode}/on-demand/{key}")
def request_attachment(mode:Mode,key:str):
    if not re.fullmatch('[a-f0-9]{64}',key):raise HTTPException(404)
    return read_catalog(mode,'on-demand/'+key,binary=True,transfer=True)
