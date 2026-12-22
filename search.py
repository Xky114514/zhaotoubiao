import json,re,httpx
from datetime import date,timedelta
from model import ask,TLS

URL='https://aimcp.qianlima.com/mcp'

def interpret(q):
    if len(q)<=9 and not re.search('招标|最近|近一|帮我|地区|深圳|广东|广州|全国|[省市区县]',q):
        return dict(terms=q.split(),area='',days=0)
    obj=ask('把搜索原话转换为 JSON {"terms":["食材配送"],"area":"深圳市","days":30}。terms 是1至4个必须同时满足的短关键词，去除地区时间及招标项目采购等泛词。学校食材配送拆为学校、食材配送。area是一个明确的行政区名称，无指定或全国填空字符串。days为最近多少天，未指定填0，不擅自添加限定。',q,350)
    return dict(terms=[str(s)[:80] for s in obj['terms'] if s][:4],area=str(obj.get('area') or ''),days=max(0,int(obj.get('days') or 0)))

def search(terms,area,days,page,annex=False):
    args={'keywordGroups':[{'keywords':[t],'matchScopes':[2,9,8]} for t in terms],
          'currentPage':page,'infoTypes':{'0':[3,4]},'sortType':1}
    if annex:args['hasAnnex']=1
    if area and area!='全国': args['areaNames']=[area]
    if days:
        args.update(beginTime=str(date.today()-timedelta(days=days-1)),endTime=str(date.today()))
    with httpx.Client(verify=TLS,timeout=22,headers={'Accept':'application/json, text/event-stream'}) as c:
        def rpc(i,method,params):
            req=dict(jsonrpc='2.0',method=method,params=params)
            if i: req['id']=i
            res=c.post(URL,json=req)
            res.raise_for_status()
            if sid:=res.headers.get('mcp-session-id'): c.headers['mcp-session-id']=sid
            if i:
                data=json.loads(res.text.split('data:')[-1].strip() if res.text.startswith('event:') or res.text.startswith('data:') else res.text)
                return data['result']
        rpc(1,'initialize',dict(protocolVersion='2025-03-26',capabilities={},clientInfo=dict(name='BidDesk',version='1.0')))
        rpc(None,'notifications/initialized',{})
        raw=rpc(2,'tools/call',dict(name='search_free_projects',arguments=args))
        result=json.loads(raw['content'][0]['text'])
    meta=result.get('mcp',{})
    resp=result.get('apiResponse',{})
    data=resp.get('data') or {}
    if 'list' not in data and meta.get('resultCount')!=0:
        raise ValueError(str(result.get('message') or resp.get('msg') or '千里马未返回结果，请检查地区名称及关键词或稍后重试')[:180])
    return dict(items=data.get('list') or [],total=meta.get('resultCount',data.get('rowCount')),more=bool(meta.get('nextPage')),terms=terms,area=area,days=days,page=page,annex=annex)
