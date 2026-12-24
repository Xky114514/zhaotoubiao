const specs = [
  ['文件接收'],
  ['文件归组', /附件|补遗|附录|清单/],
  ['是否参投', /资格|资金|许可|业绩|证书/],
  ['采购方式', /招标|磋商|比选|谈判|询价/],
  ['分包决策', /分包|包组|兼投|标段|[一二三\d]+包/],
  ['否决与偏离', /无效|否决|偏离|废标|实质性/],
  ['评分建表', /得分|评分|\d+\s*分(?!钟)/],
  ['报价及成本', /预算|限价|报价|单价|税率|成本/],
  ['组织方案', /方案|服务|技术|配送|运维/],
  ['履约验证', /人员|车辆|仓储|时效|到场|响应|配送/],
  ['合同与澄清', /合同|违约|期限|支付|付款|冲突|澄清/],
  ['目录拟定'],
  ['目录评审'],
]
export function coverage(p) {
  const { analyze, outline, review } = p.results
  return specs.map(([name, re], i) => {
    const rows = (analyze?.requirements || [])
      .filter((r) => re?.test(r.text + r.kind))
      .map((r) => ({
        ...r,
        nodes: outline?.nodes.filter((n) => n.requirements.includes(r.id)).map((n) => n.id) || [],
      }))
    let result = rows.length ? '已提取，待核实' : '未找到明确依据'
    if (!i) result = p.sections.length + ' 个章节，UTF-8'
    if (i === 11) result = outline ? outline.nodes.length + ' 个目录项' : '等待拟定目录'
    if (i === 12) result = review ? (review.passed ? '目录评审通过' : '存在阻断问题') : '等待目录评审'
    return {
      name,
      result,
      rows,
      applicable: i === 0 || i >= 11 || rows.length ? true : null,
      unresolved:
        i === 0
          ? []
          : i === 12
            ? review?.issues || []
            : i === 11
              ? []
              : rows.length
                ? rows.map((r) => r.evidence || r.condition).filter(Boolean)
                : ['原文未提供明确依据，需人工核对'],
    }
  })
}
