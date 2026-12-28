import test from 'node:test'
import assert from 'node:assert/strict'
import { submit, advanceBid, status } from '../core/bids.js'
import { customerRequest } from '../core/cloud-customer.js'
import { uid } from '../core/source.js'

const sampleMd = `# XX学校食堂食材配送服务项目招标文件

## 一、招标公告与投标人资格要求
项目编号：SZZXCG-2026-00881
1. 投标人须具有独立承担民事责任能力的法人或其他组织，提供有效营业执照。
2. 投标人须具备有效的《食品经营许可证》。
3. 投标人注册资本不低于人民币 1000 万元。
4. 投标人未被列入失信被执行人、重大税收违法失信主体及政府采购严重违法失信名单。
5. 近三年至少具备 1 项单项合同金额 500 万元以上的学校食堂食材配送同类业绩。
6. 拟投入项目团队成员须为投标人自有在职员工，提供近 3 个月社保证明。
7. 本项目不接受联合体投标，中标人不得转包或非法分包，否则投标无效。
8. 投标保证金：本项目免收投标保证金。投标截止时间：2026-12-30 09:30。

## 二、采购需求
★1. 须配备至少 5 名配送人员，持健康证上岗。
★2. 鲜肉冷链运输温度 ≤ 8℃，鲜肉与鸡蛋独立分车配送。
3. 每日上午 6:00 前送达食堂，临时加货 2 小时内送达。
4. 供应商须购买保额不少于 1000 万元的食品安全责任险和 500 万元公众责任险。

## 三、评标办法（综合评分法）
技术部分 75%，商务部分 15%（体系认证情况 5%、同类项目业绩情况 5%、诚信情况 5%），价格部分 10%。
| 序号 | 评审因素 | 权重(%) | 评分准则 |
| --- | --- | --- | --- |
| 1 | 配送服务方案 | 15 | 含货源渠道、供货保障、品质监控，最高100分 |
| 2 | 应急方案 | 10 | 含物流与食品安全应急预案，最高100分 |
`

async function drain(bid) {
  let cur = bid
  for (let i = 0; i < 20 && ['queued', 'running'].includes(cur.status); i++) {
    cur = await advanceBid(cur)
  }
  return cur
}

test('一键综合分析 (both) 统一解析一次并同时产出技术标与商务标，且缺字段严守待确认', async () => {
  const tenant = 'test:both:' + uid()
  const bid = submit(
    tenant,
    {
      key: 'both-' + uid(),
      filename: '综合测试标书.md',
      markdown: sampleMd,
      scope: 'document',
      analysisMode: 'both',
    },
    null,
  )
  const done = await drain(bid)
  const st = status(done)
  assert.equal(st.analysisMode, 'both')
  assert.equal(st.status, 'confirm')
  const pack = st.packs[0]
  assert.ok(pack.available.includes('requirements'))
  assert.ok(pack.available.includes('scoring'))
  assert.ok(pack.available.includes('commercial'))

  const { value: detail } = await customerRequest(tenant, { action: 'analysis', id: done.id, lot: pack.lot })
  assert.ok(detail.reports.requirements?.length)
  assert.ok(detail.reports.scoring?.length)
  assert.ok(detail.commercial)
  assert.ok(detail.commercial.qualifications.length >= 5)
  // 单项业绩 420万 < 500万 => fail
  const perfRow = detail.commercial.qualifications.find((q) => q.category === '同类业绩')
  assert.equal(perfRow?.status, 'fail')
  // 社保字段缺失 => 必须强制 pending（待确认）
  const ssRow = detail.commercial.qualifications.find((q) => q.category === '人员社保')
  assert.equal(ssRow?.status, 'pending')
})

test('单独发起商务标分析 (commercial) 后可在同一任务上增量补充技术标分析 (runTechnical)', async () => {
  const tenant = 'test:inc:' + uid()
  const bid = submit(
    tenant,
    {
      key: 'comm-' + uid(),
      filename: '商务优先标书.md',
      markdown: sampleMd,
      scope: 'document',
      analysisMode: 'commercial',
    },
    null,
  )
  const done1 = await drain(bid)
  const st1 = status(done1)
  assert.equal(st1.status, 'confirm')
  assert.deepEqual(st1.packs[0].available, ['commercial'])

  // 在同一任务上增量补充技术标分析
  const { value: triggered } = await customerRequest(tenant, {
    action: 'runTechnical',
    id: done1.id,
    lot: st1.packs[0].lot,
    revision: st1.packs[0].revision,
  })
  assert.ok(['queued', 'running'].includes(triggered.status))
  const done2 = await drain(await (await import('../core/store.js')).get('bid', done1.id))
  const st2 = status(done2)
  assert.equal(st2.status, 'confirm')
  assert.ok(st2.packs[0].available.includes('commercial'))
  assert.ok(st2.packs[0].available.includes('requirements'))
  assert.ok(st2.packs[0].available.includes('scoring'))

  // 刷新商务标 MCP 数据不破坏已生成的技术标
  const { value: refreshed } = await customerRequest(tenant, {
    action: 'runCommercial',
    id: done1.id,
    lot: st2.packs[0].lot,
    revision: st2.packs[0].revision,
    refreshMcp: true,
  })
  assert.ok(['queued', 'running'].includes(refreshed.status))
  const done3 = await drain(await (await import('../core/store.js')).get('bid', done1.id))
  const st3 = status(done3)
  assert.equal(st3.status, 'confirm')
  assert.ok(st3.packs[0].available.includes('requirements'))
  assert.ok(st3.packs[0].available.includes('commercial'))
})

test('MCP 业务系统不可达时安全降级：不阻塞技术标，商务标全部标记待确认', async (t) => {
  const { env } = await import('../core/model.js')
  const prevUrl = env.BID_MCP_URL
  const prevTimeout = env.BID_MCP_TIMEOUT_MS
  env.BID_MCP_URL = 'http://127.0.0.1:1/unreachable-mcp'
  env.BID_MCP_TIMEOUT_MS = '1500'
  t.after(() => {
    if (prevUrl === undefined) delete env.BID_MCP_URL
    else env.BID_MCP_URL = prevUrl
    if (prevTimeout === undefined) delete env.BID_MCP_TIMEOUT_MS
    else env.BID_MCP_TIMEOUT_MS = prevTimeout
  })
  const tenant = 'test:degraded:' + uid()
  const bid = submit(
    tenant,
    {
      key: 'deg-' + uid(),
      filename: 'MCP降级标书.md',
      markdown: sampleMd,
      scope: 'document',
      analysisMode: 'both',
    },
    null,
  )
  const done = await drain(bid)
  const st = status(done)
  assert.equal(st.status, 'confirm')
  assert.ok(st.packs[0].available.includes('requirements'))
  assert.ok(st.packs[0].available.includes('scoring'))
  assert.ok(st.packs[0].available.includes('commercial'))
  const { value: detail } = await customerRequest(tenant, {
    action: 'analysis',
    id: done.id,
    lot: st.packs[0].lot,
  })
  assert.equal(detail.commercial.mcpStatus, 'degraded')
  assert.equal(detail.commercial.verdict.code, 'pending')
  assert.ok(detail.commercial.qualifications.every((q) => q.status === 'pending'))
})
