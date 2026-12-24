# 标研工坊 V1.0

上传 Markdown 招标文件后，系统提取要求和原文证据，拟定投标目录，最后独立评审目录的完整性、顺序与引用。客户可展开目录项核对关联要求。研发后台保留版本恢复、调用追踪、调试、测评与发布。详见 [Agent 处理流程](Agent处理流程.md)。

## 本机启动

使用 Node.js 24 和 npm，在仓库目录执行下列命令。首次安装前按 `.env.example` 准备本机 `.env`。操作系统环境变量优先。

```powershell
npm.cmd ci
npm.cmd run build
npm.cmd run migrate
npm.cmd start
```

- [客户入口](http://127.0.0.1:4380/) 支持拖入文件、点击上传或使用图书馆模拟样本。配置模型后样本也会调用真实网关，可能产生费用。请只上传获授权资料。
- [研发后台](http://127.0.0.1:4380/admin) 默认密钥在首次启动后生成于 `.local/admin.key`，也可预设 `BID_ADMIN_KEY`。登录状态在服务重启或 24 小时后失效。禁止将管理员密钥作为客户凭证。
- 默认网关由 `ANTHROPIC_BASE_URL`、`ANTHROPIC_AUTH_TOKEN` 和 `ANTHROPIC_MODEL` 指定。模型默认 glm-5.3。未配置 Anthropic 凭据时客户默认使用离线演示。运行中模型失败不会切换为离线规则。内部项目可单独选择离线或 OpenAI 兼容模式。
- 本机默认监听 127.0.0.1，端口可用 PORT 覆盖。开发时运行后端及 `npm.cmd run dev`，浏览器访问 Vite 输出的地址。Vite 代理使用后端默认端口。
- 本分支默认使用独立的 `.local/tender-analysis.sqlite`。旧版 `.local/studio.sqlite` 保留原样，不自动迁移。若已设置进程环境变量 `BID_DB`，请指定独立数据库路径。原文及历史快照保存在本机，请限制访问并定期备份。

## 客户 API

所有操作均为 `POST /v1/bids`，使用 application/json。接口返回 JSON。文件为 UTF-8 Markdown，扩展名 .md，正文不超过 100 万字符。超长资料若单次模型输入超过 16 万字符，工作流停止并保留检查点，需要按采购包拆分。

未配置 BID_CLIENTS 时，本机浏览器自动获得独立客户 Cookie，30 天后过期。此模式适用于单机演示。系统集成使用 `BID_CLIENTS`，其值为租户名到独立高强度随机凭据的 JSON 对象。配置后所有客户请求必须携带 `Authorization: Bearer <客户凭据>`，页面右上角可设置凭据。一个租户密钥代表一个共享访问范围。所有租户、岗位和管理员凭据均应不同。不要公开此本地服务。

| action | 参数 | 返回 |
| --- | --- | --- |
| submit | filename、markdown、key（8 至 160 位，可由 Idempotency-Key 请求头覆盖） | HTTP 202 和任务 id。相同租户、键及原文返回同一任务，原文变动返回 409 |
| status | id | status、stage、completed、total、seq，完成时附带 result。进度按三个阶段计数，建议每 2 秒查询 |
| retry | id | 仅失败任务可重试，复用原配置和有效检查点 |

状态包括 queued 排队、running 执行、blocked 待内部处理、failed 可重试和 done 目录评审通过。完成时 result 包含 requirements（要求和原文摘录）、nodes（目录项与要求编号）和 review（评审结论）。跨租户查询返回 404。

下面的演示使用本机 Cookie 模式，执行时如有网关配置将产生模型调用。

```powershell
$url = 'http://127.0.0.1:4380/v1/bids'
$session = New-Object Microsoft.PowerShell.Commands.WebRequestSession
$opt = @{ Uri=$url; Method='Post'; WebSession=$session; ContentType='application/json; charset=utf-8'; NoProxy=$true }
$body = @{action='submit';key=[guid]::NewGuid().ToString();filename='运维.md';markdown=Get-Content samples/maintenance.md -Raw -Encoding utf8}
$job = Invoke-RestMethod @opt -Body ($body | ConvertTo-Json)
while ($job.status -in 'queued','running') {
    Start-Sleep -Seconds 2
    $job = Invoke-RestMethod @opt -Body (@{action='status';id=$job.id} | ConvertTo-Json)
}
if ($job.status -eq 'done') {
    $job.result.nodes
    $job.result.requirements
    $job.result.review
} else { $job.error }
```

## 任务链路

任务详情默认展示执行树。顶部进度条对应当前采用的版本，灰色步骤尚未执行。切换运行批次可查看历史尝试，通过“仅异常”追踪中断和评审退回。点击节点可回溯上游输入、要求和目录依据。

扩展节点通过阶段的 `options.onSpan` 写入 `attempt.spans`。开始和结束时使用同一条记录的唯一 `id`，保留 `kind / title / started / status`，结束时增加 `ms` 以及可选的 `input / output / error`。`parentId` 表示所属步骤，省略时归入当前 Agent。`links` 记录已知的上游节点编号。节点属性 `attributes` 按类型提供，切勿保存密钥和授权请求头。

| 节点类型 | 可选属性 |
| --- | --- |
| subagent 子 Agent | caller、assignment、result |
| mcp 工具 | server、tool、arguments、result、error |
| retrieval 检索 | collection、query、matches、score、citations |
| human 人工确认 | reason、feedback、decision、waitMs |
| input 输入 | filename、instructions、supplement |

扩展类型只提供记录和展示能力。测试样例位于 `test/trace-center.test.js` 和 `test/trace-view.test.js`。

## 研发操作

1. 从任务中心进入任务详情。执行树按运行批次展开 Agent 和具体调用。时间线按实际时刻排列，流程图显示主要依赖、退回与汇合。选中节点后在右侧查看结果、输入输出和关联记录。历史请求只有已采集时才能查看。
2. 在证据关联中按原文章节核对要求和目录项。点击“查看目录生成记录”可定位对应执行步骤。选择调用后可重放输入，也可载入整个步骤调试。
3. 在分析工作台按评审意见重新运行招标分析或目录生成。客户任务通过评审后，可在详情页点击“同步评审结果”。在此之前，客户仍可查看上一次通过的版本。
4. 在问题库记录责任人和复核证据。转为样本后核对参考答案，确认授权和脱敏后再冻结。系统不会自动替原文匿名化。禁止直接把用户敏感数据作为测试样本。
5. 在模型与 Prompt 页面保存候选版本，用至少两份固定样本进行端到端测评。每份样本都需完成三步、通过目录评审且追踪齐全，方可发布。配置切换只影响新任务。
6. 客户任务按受理顺序逐个执行。默认每个任务最多 200 次调用、60 分钟。网关临时失败最多重试 2 次，目录评审最多自动修正 2 轮。问题重复出现或超限时转内部处理。

费用按唯一调用编号计算。网关给出费用时优先使用，否则按当时模型每百万 Token 的单价估算，缓存读取和写入分开计价。用量或价格缺失时记录未知。不同币种分列。调用耗时累计包含并发重叠，任务耗时按起止时间计算。生产、手动试验、调试、测评在概览中独立统计。

内部员工属于同一受信任的工作区，可通过 BID_STAFF 配置 reviewer、engineer、tester 到独立凭证的 JSON 映射。所有内部用户均可查看本工作区材料和问题，需提前获得授权。reviewer 可登记复核，engineer 还可试跑和建立候选，tester 还可建立样本并发起实验。正式重跑、设置及发布由管理员操作。实际操作权限以服务端校验为准。客户凭证无管理权限。CLI 由受信任的本机管理员直接操作数据库。

## 独立运行

`node cli.js help` 查看参数。命令默认输出 JSON，`--out` 写入指定文件。下例从项目根目录执行，目录、评审意见、输入输出都保留在本机 SQLite。不同运行端的存储独立。

```powershell
node cli.js split samples/campus.md
$p = node cli.js create samples/campus.md --name '校园食材演示' | ConvertFrom-Json
node cli.js run $p.id --through outline
node cli.js resume $p.id
node cli.js show $p.id --out .local/analysis.json
node cli.js history $p.id
node cli.js trace $p.id
node cli.js agent outline --sample demo-campus
node cli.js agent review --sample demo-maintenance
```

| Agent | 独立输入（从样本或对应步骤版本获取） | 主要输出 |
| --- | --- | --- |
| analyze | sections | 带原文编号和连续引用的 requirements |
| outline | sections、requirements | 含要求编号、原文编号的 nodes |
| review | sections、requirements、nodes | passed、issues、outlineHash |

`node cli.js agent review --version <评审版本ID>` 使用上次的输入和配置。也可传 `--input <文件>`。原始 Markdown 可以通过 split 转成章节数组。指定 `--provider anthropic` 或 `--provider openai`、`--model <模型>`、`--prompt <UTF-8 文件>` 切换模型或追加指令。网关异常会停止，流程续跑保留已通过校验的分批结果。默认模型由 ANTHROPIC_MODEL 设置。

## 本地测评

```powershell
npm.cmd test
npm.cmd run baseline
npm.cmd run demo
node cli.js datasets
node cli.js eval e2e
node cli.js eval outline --datasets demo-campus,demo-maintenance --provider anthropic
node cli.js eval outline --datasets demo-campus,demo-maintenance --provider anthropic --prompt samples/analysis-variant.txt --baseline <报告ID> --fail-on-regression
```

默认情况下，前三个命令使用模拟数据与隔离存储。baseline 在八份模拟样本上分别执行招标分析、目录生成、目录评审和端到端测评，写入 [离线报告](examples/offline-baseline.json)。demo 在内存中执行一次图书馆客户任务，打印分析结果和调用统计。显式运行 `node scripts/verify-bid.js --gateway` 会使用已配置的真实网关。

四套测评说明位于 .agents/skills。单项指标按匹配数占适用数的比例计算，无适用项时不计入均分。模拟样本用于流程回归，不能据此判断真实履约能力或中标概率。

## 内部 API

使用管理会话或相应岗位的 Bearer 凭证。调试和测评 POST 操作返回任务编号，轮询任务直至完成，按 resultId 读取相应版本或报告。

| 路径 | 功能 |
| --- | --- |
| POST /api/split | 传 markdown，获取章节数组 |
| POST /api/projects | 传 name、markdown、config 创建项目 |
| GET /api/projects 或 /api/projects/:id | 项目列表或当前成果、各业务版本 |
| POST /api/projects/:id/run | 空对象开始。传 stage、through、feedback、config 或按步骤设置 configs。中断续跑传 {"resume":true} |
| POST /api/projects/:id/restore | 传 version 恢复指定版本及上游 |
| POST /api/agents/:stage | 传 input、config、可选 feedback，独立运行 |
| GET /api/tasks/:id | 查询任务，完成后用 resultId 获取项目、版本或报告 |
| GET /api/versions/:id | 获取版本快照 |
| GET /api/projects/:id/candidate | 获取候选参考答案 |
| POST /api/datasets | 传人工核对的候选数据和 confirmed 为 true，冻结样本 |
| GET /api/datasets 或 /api/datasets/:id | 列表或单项固定输入 |
| POST /api/evaluations | 发起本地实验，传 stage、datasets、config、可选 baseline |
| GET /api/evaluations/:id | 获取指标、费用和逐项结果 |
| GET /api/overview | 任务概览及用量 |
| GET /api/projects/:id/trace | 执行、调用、原文核对、版本及事件 |
| GET /api/projects/:id/trace/summary | 任务进度与轻量节点列表。页面可见且任务运行中时每 2 秒刷新，手动选择节点暂停跟随 |
| GET /api/projects/:id/trace/nodes/:node | 当前项目内单个节点的输入、输出及已记录的调用详情 |
| GET /api/projects/:id/trace/coverage | 业务核对结果 |
| POST /api/calls/:id/replay | 按历史调用实际输入进行单次试跑 |
| POST /api/projects/:id/retry | 管理员恢复客户任务、重启修订或同步新评审结果 |
| GET /api/issues 或 POST /api/issues/:id | 登记复核依据与责任人 |
| GET 或 POST /api/settings | 查看配置、审计或保存限额及价格 |
| POST /api/releases 或 /api/activate | 建立候选或切换版本 |
| GET /api/evaluations 或 /api/runs/:id | 报告列表或试验调用记录 |

## 部署和恢复

首期运行在单机 Node 服务，SQLite 使用 WAL。进程停止后重新运行 npm start，队列从已提交的检查点恢复。被中断且未确认的外部请求可能已产生费用。管理员应核对异常记录。升级前停止写入并备份完整 .local 目录，包含数据库、WAL 和本机密钥。回滚代码时先停止服务，恢复对应备份和依赖并重新构建。跨机器部署需重新配置环境变量和访问凭证。

Vercel 根路径提供客户上传，`/admin` 提供任务中心、分析工作台与 Agent 调试。云端客户请求须携带 Bearer 凭证，服务端环境变量 `BID_CUSTOMER_SHA256` 保存凭证的 SHA-256 小写十六进制摘要。云端轮询时在 status 请求中传 `advance: true` 推进一个检查点。页面关闭后可从历史任务恢复。在项目环境变量配置独立的 BID_ADMIN_KEY 和私有 Blob 存储，使用管理员密钥登录。预览环境须开启 Vercel 访问保护。两者使用独立的 `tender-analysis/` 存储路径，不同步本地 SQLite 数据，不运行本机客户队列。正式多团队部署仍需独立鉴权、细粒度资料授权、保留和删除策略、容量压测及持续运行的服务进程。
