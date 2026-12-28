// All workbench analysis now goes through the traced multi-agent service.
export default function retired(req,res){
 res.setHeader('Cache-Control','no-store')
 return res.status(410).json({error:'分析服务已升级，请刷新工作台后重试。'})
}
