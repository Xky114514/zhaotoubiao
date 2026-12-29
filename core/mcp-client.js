/**
 * 现有业务系统 MCP 只读适配层（客户基础信息、资质、经营与历史业绩）
 * - 生产模式：配置 BID_MCP_URL（及可选 BID_MCP_TOKEN）后，按服务端租户身份通过标准 MCP JSON-RPC 实时拉取；
 * - 故障隔离：超时（默认 5s）或接口不可用时返回 degraded 状态，绝不阻塞技术标分析，商务标缺口统一标「待确认」；
 * - 本地联调：未配置 BID_MCP_URL 时可加载 BID_MCP_PROFILE_FILE 或使用内置食材配送标准企业只读画像。
 */
import { readFileSync, existsSync } from 'node:fs'
import { env } from './model.js'

export const DEFAULT_SANDBOX_PROFILE = {
  companyName: '粤鲜供应链配送服务有限公司（本地 MCP 联调画像）',
  legalStatus: '存续（有限责任公司）',
  establishedYears: 6,
  registeredCapitalWan: 2000,
  businessScope: '食用农产品批发零售、预包装及散装食品销售、生鲜蔬菜肉类禽蛋水产配送、冷链仓储物流服务',
  creditClean: true,
  creditNote: '近三年无失信被执行人记录、无重大税收违法及政府采购行政处罚记录',
  qualifications: [
    {
      name: '营业执照',
      valid: true,
      expiryDate: '2040-05-18',
      scope: '食品经营、农副产品配送、冷链运输',
    },
    {
      name: '食品经营许可证',
      valid: true,
      expiryDate: '2027-04-30',
      scope: '预包装食品销售（含冷藏冷冻食品）、散装食品销售、食用农产品销售',
    },
    {
      name: '道路运输经营许可证',
      valid: true,
      expiryDate: '2028-09-15',
      scope: '货物专用运输（冷藏保鲜设备）',
    },
  ],
  certifications: [
    { name: 'ISO9001 质量管理体系认证', valid: true, expiryDate: '2028-03-20' },
    { name: 'ISO22000 食品安全管理体系认证', valid: true, expiryDate: '2028-03-20' },
    { name: 'HACCP 危害分析与关键控制点体系认证', valid: true, expiryDate: '2027-11-10' },
  ],
  insurances: [
    { name: '食品安全责任险', coverageWan: 1500, valid: true, expiryDate: '2027-12-31' },
    { name: '公众责任险', coverageWan: 500, valid: true, expiryDate: '2027-12-31' },
  ],
  performances: [
    {
      projectName: '深圳市某公办实验学校食堂食材配送服务项目',
      clientType: '学校食堂',
      amountWan: 420,
      year: 2025,
      rating: '履约评价优秀',
    },
    {
      projectName: '东莞市某中学食堂农副产品集中配送项目',
      clientType: '学校食堂',
      amountWan: 310,
      year: 2024,
      rating: '履约评价满意',
    },
    {
      projectName: '佛山市某区机关饭堂生鲜食材配送项目',
      clientType: '机关食堂',
      amountWan: 260,
      year: 2024,
      rating: '履约评价良好',
    },
  ],
  resources: {
    warehouseAreaSqm: 3600,
    coldStorageCubicMeters: 2200,
    refrigeratedVehicles: 6,
    frozenVehicles: 3,
    hasTraceabilitySystem: true,
  },
  // 故意置空以验证「信息不足强制标记为待确认」的防误判机制
  socialSecurityRecords: null,
}

async function callMcpTool(baseUrl, token, headers, id, toolName, args, signal) {
  const r = await fetch(baseUrl, {
    method: 'POST',
    headers: {
      Accept: 'application/json, text/event-stream',
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: toolName, arguments: args } }),
    signal,
  })
  if (!r.ok) throw Error(`MCP HTTP ${r.status}`)
  const sid = r.headers.get('mcp-session-id')
  if (sid) headers['mcp-session-id'] = sid
  const raw = await r.text()
  const payload = raw.trim().startsWith('{') ? raw : raw.split('data:').pop().trim()
  const parsed = JSON.parse(payload)
  if (parsed.error) throw Error(parsed.error.message || 'MCP 工具调用失败')
  const text = parsed.result?.content?.[0]?.text
  return text ? JSON.parse(text) : parsed.result || {}
}

export async function fetchCustomerProfile(tenant = 'default', { refresh = false } = {}) {
  const mcpUrl = (env.BID_MCP_URL || '').trim()
  const mcpToken = (env.BID_MCP_TOKEN || '').trim()
  const timeoutMs = Math.max(1500, Math.min(20000, Number(env.BID_MCP_TIMEOUT_MS) || 5000))
  const syncedAt = new Date().toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })

  if (mcpUrl) {
    const signal = AbortSignal.timeout(timeoutMs)
    const headers = {}
    try {
      const initRes = await fetch(mcpUrl, {
        method: 'POST',
        headers: {
          Accept: 'application/json, text/event-stream',
          'Content-Type': 'application/json',
          ...(mcpToken ? { Authorization: `Bearer ${mcpToken}` } : {}),
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-03-26',
            capabilities: {},
            clientInfo: { name: 'BidStudio-Commercial', version: '1.0' },
          },
        }),
        signal,
      })
      if (!initRes.ok) throw Error(`MCP 初始化失败 HTTP ${initRes.status}`)
      const sid = initRes.headers.get('mcp-session-id')
      if (sid) headers['mcp-session-id'] = sid
      await fetch(mcpUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(mcpToken ? { Authorization: `Bearer ${mcpToken}` } : {}),
          ...headers,
        },
        body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
        signal,
      }).catch(() => {})

      const args = { customerId: tenant, refresh: !!refresh }
      const [base, quals, perfs, resources] = await Promise.all([
        callMcpTool(mcpUrl, mcpToken, headers, 2, 'get_company_profile', args, signal),
        callMcpTool(mcpUrl, mcpToken, headers, 3, 'get_qualifications', args, signal).catch(() => ({})),
        callMcpTool(mcpUrl, mcpToken, headers, 4, 'get_project_performances', args, signal).catch(() => ({})),
        callMcpTool(mcpUrl, mcpToken, headers, 5, 'get_key_resources', args, signal).catch(() => ({})),
      ])
      return {
        status: 'live',
        source: '业务系统 MCP 实时同步',
        syncedAt: `${syncedAt} 实时同步`,
        profile: {
          ...base,
          qualifications: quals.qualifications || base.qualifications || [],
          certifications: quals.certifications || base.certifications || [],
          insurances: quals.insurances || base.insurances || [],
          performances: perfs.performances || base.performances || [],
          resources: resources.resources || base.resources || {},
        },
      }
    } catch (e) {
      return {
        status: 'degraded',
        source: '业务系统 MCP 暂不可用（已安全降级）',
        syncedAt: `${syncedAt} 拉取异常`,
        error: e.message || 'MCP 连接超时',
        profile: null,
      }
    }
  }

  const profileFile = (env.BID_MCP_PROFILE_FILE || '').trim()
  if (profileFile && existsSync(profileFile)) {
    try {
      const profile = JSON.parse(readFileSync(profileFile, 'utf8'))
      return {
        status: 'live',
        source: '本地企业画像文件',
        syncedAt: `${syncedAt} 已同步`,
        profile,
      }
    } catch {
      return { status: 'degraded', source: '企业画像文件读取失败', profile: null }
    }
  }
  if (profileFile) return { status: 'degraded', source: '企业画像文件不存在', profile: null }

  return {
    status: 'sandbox',
    source: '业务系统 MCP（本地联调画像）',
    syncedAt: `${syncedAt} 已自动同步`,
    profile: structuredClone(DEFAULT_SANDBOX_PROFILE),
  }
}
