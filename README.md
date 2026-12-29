# 标研工坊 V1.0

本机客户入口提供「推荐与拆标」和「做标与中标」。系统先拆解标讯，再按企业给出适配结论和原文依据。启动做标后可查看准入核查、采购要求和评分标准，生成技术标目录并下载报告。研发工作台仍位于 `/admin`。

## 本机启动

使用 Node.js 24 和 npm，在仓库目录执行下列命令。首次安装前按 `.env.example` 准备本机 `.env`。操作系统环境变量优先。

```powershell
npm.cmd ci
npm.cmd run build
npm.cmd run migrate
npm.cmd start
```

- [客户入口](http://127.0.0.1:4380/) 默认选择粤鲜供应链。点右上角企业名可切换禾丰农配、晨禾商贸，或打开企业资料和知识库。配置模型后做标可能调用真实网关并产生费用。请只上传获授权资料。
- [研发后台](http://127.0.0.1:4380/admin) 默认密钥在首次启动后生成于 `.local/admin.key`，也可预设 `BID_ADMIN_KEY`。登录状态在服务重启或 24 小时后失效。禁止将管理员密钥作为客户凭证。
- 默认网关由 `ANTHROPIC_BASE_URL`、`ANTHROPIC_AUTH_TOKEN` 和 `ANTHROPIC_MODEL` 指定。模型默认 glm-5.3。默认配置会依次检查 Anthropic 和 OpenAI 兼容凭据，均未配置时使用离线演示。运行中模型失败不会切换为离线规则。内部项目可单独选择离线或 OpenAI 兼容模式。
- 可用 `ANTHROPIC_FALLBACK_TOKEN` 或 `OPENAI_FALLBACK_API_KEY` 配置备用凭据。OpenAI 未单独配置主密钥且网关同源时共用 Anthropic 凭据。配置两把不同的密钥后，单次请求超时（每次最多 135 秒，或 HTTP 408、504、524）会用另一把密钥重试一次，保持模型和输入不变，后续请求优先使用成功的密钥。超时请求仍可能计费，两次尝试分别计入调用上限。
- 本机默认监听 127.0.0.1，端口可用 PORT 覆盖。开发时运行后端及 `npm.cmd run dev`，浏览器访问 Vite 输出的地址。Vite 代理使用后端默认端口。
- 本分支默认使用独立的 `.local/tender-analysis.sqlite`。旧版 `.local/studio.sqlite` 保留原样，不自动迁移。若已设置进程环境变量 `BID_DB`，请指定独立数据库路径。原文及历史快照保存在本机，请限制访问并定期备份。

## 本地标讯和企业资料

Node 服务启动时采集一次，持续运行时每天北京时间 18:00 自动采集、拆标、比对企业画像并更新推荐，无需打开页面。关机或服务停止期间无法运行，重启时补采。每份原文按版本存入 SQLite，三套预设画像分别计算。切换企业和查看列表只读取已保存的标讯。未接入外部源时使用 `samples/recommendations.js` 中的模拟项目及中标公告，演示日期每六天更新一轮。预设企业、手动补充内容、收藏和做标记录按客户及企业隔离。

### 上传与知识库

- 招标文件可从推荐页底部、做标页或知识库上传。企业资料可在右上角「企业资料」或「知识库」中上传。支持文字版 PDF、DOCX、UTF-8 TXT 和 Markdown，单份最多 10 MB、100 万字，PDF 最多 500 页。
- 企业材料还可使用 JPG、PNG 或扫描版 PDF，原件入库，不自动识别图片。文字材料按明确的字段提取，例如「配送区域：深圳、东莞」「最早送达时间：06:10」「冷藏车：3 辆」。上传后核对预填字段，保存才会更新画像并重新匹配。已启动任务保留原快照。
- 成功上传的文档在当前企业的知识库中自动保存，支持查看正文、下载原件、再次补充画像或回到对应的拆标结果。同一企业内同类文件按内容去重。原件和文字存入本地 SQLite，未配置客户账号时按浏览器会话识别客户。

配置 `BID_FEED_URL` 可从 HTTP(S) 接口读取 JSON 数组，也可通过 `BID_FEED_FILE` 提供 UTF-8 JSON 文件。两项同时设置时优先使用接口。上游需提供已转换的 Markdown 正文或公告摘要，原站网页、PDF 和登录下载需由上游处理。示例数据如下。

```json
[
  {
    "id": "school-001",
    "title": "学校食堂采购",
    "summary": "项目地点：深圳市南山区\n采购预算：120 万元\n配送品类：蔬菜、水果"
  }
]
```

- 每批提供 1 到 500 个不同的 `id`。补齐文件时保留项目编号并传入 `markdown`，可附原始链接 `url`。纯摘要会注明待核实项，补齐正文后才能启动完整分析。明确不满足的条件优先显示。
- 中标项目可添加 `award` 对象，必填 `winner`、`date` 和公告出处 `source`，可附 `amount` 及 `url`。系统不会根据做标进度推断中标结果。
- 接口异常、空批次或格式校验失败时保留上次成功结果，前端提示采集失败。接入前需核对原文、项目编号、公告时间及结果来源。通过本地模拟测试仅说明接口逻辑可运行。
- 配置 `BID_MCP_URL` 或 `BID_MCP_PROFILE_FILE` 后，可在企业菜单选择业务平台企业。同步失败不会将模拟资料当成真实资料。推荐阶段基于中文条款规则匹配，未覆盖的资格条件需结合原文核实。做标任务绑定启动时的企业资料和文件版本。
- 运行 `node --test test/recommendations.test.js` 可离线验证三套画像、摘要补全、来源中断、任务隔离与上传。线上数据源和部署环境需要单独验收。

## 客户 API

所有操作均为 `POST /v1/bids`，使用 application/json。接口返回 JSON。文件为 UTF-8 Markdown，扩展名 .md，正文不超过 100 万字符。超长资料若单次模型输入超过 16 万字符，工作流停止并保留检查点，需要按采购包拆分。

未配置 BID_CLIENTS 时，本机浏览器自动获得独立客户 Cookie，30 天后过期。此模式适用于单机演示。系统集成使用 `BID_CLIENTS`，其值为租户名到独立高强度随机凭据的 JSON 对象。配置后所有客户请求必须携带 `Authorization: Bearer <客户凭据>`，页面右上角可设置凭据。一个租户密钥代表一个共享访问范围。所有租户、岗位和管理员凭据均应不同。不要公开此本地服务。

| action | 参数 | 返回 |
| --- | --- | --- |
| submit | scope（网页传 document）、filename、markdown、key（8 至 160 位，可由 Idempotency-Key 请求头覆盖） | HTTP 202 和任务 id。相同租户、键及原文返回同一任务，原文变动返回 409 |
| status | id，可选 advance | 查询状态与 packs。云端运行时每 2 秒用 advance=true 推进一步。本机由队列执行 |
| selectPackages | id、lots | 仅用于兼容分包模式，整份分析无需调用 |
| analysis | id、lot，可选 confirmation | reports 包含已成功的报告、原文引用。指定版本可查看历史快照和关联目录 |
| source | id、lot、ref | 获取对应行与同包上下文。B12 表示第 12 行 |
| revise | id、lot、revision、item、changes，或传 edits 数组批量修改，也可用 classification 调整分类 | edits 每项含 item 和 changes，整批同时生效并重新核验。如勾选同步，还需传 analysis 返回的 impact[item] 作为 shared |
| resolve | id、lot、revision、issue、reason | 为待核项写入保留理由，阻断项不能这样放行 |
| generateOutline | id、lot、revision | 两份报告就绪后按需启动目录生成。保留 confirm 兼容旧接口 |
| export | id、lot、type，可选 confirmation | type 为 requirements 或 scoring。返回完整 Markdown 字符串。网页从相同的报告数据生成 Word |
| retry | id、lot、revision | 指定 type 单独重试失败报告。识别分包失败时只传 id |
| pause | id | 中断当前客户任务，保留已完成批次。返回 paused 为 true 后停止推进 |
| resume | id | 继续已中断的客户任务，从未完成批次恢复 |

网页上传和后台内部试验均按整份文件处理。提交时传 `scope: "document"`，即使文中出现多个包号也只返回一个范围“全项目”。不传 scope 的接口保留早期分包行为。

客户在处理中可点“中断运行”，确认后停止后续模型请求。点击“继续运行”会复用已完成批次。服务会尝试取消本机正在等待的请求，网关可能仍计费。云端另一实例已发出的批次可能继续完成并保存，在该批次保存期间请稍后再继续。直接离开页面不会中断本机任务。

新任务带 engine=4。使用 packs 中的 lot、state 和 revision 决定下一次操作。select 表示待选包，confirm 和历史 pending 均表示报告可用。available 列出可直接阅读或下载的报告，failedReports 列出可单独重试的报告。queued 和 running 表示处理中，blocked 仅用于历史评审未通过的任务，failed 表示执行中断。各包分别进入 done。出现冲突时重新读取最新版本并核对差异。其他租户查询返回 404。旧任务仍按原有 result 结构读取。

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
$job.packs
foreach ($pack in $job.packs) {
    if ($pack.state -in 'pending','confirm','done') {
        $draft = Invoke-RestMethod @opt -Body (@{action='analysis';id=$job.id;lot=$pack.lot} | ConvertTo-Json)
        $draft.draft.requirements
        $draft.draft.factors
        $draft.draft.issues
    }
}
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
3. 客户任务在分析工作台只读。需模拟报告生成和目录编制时，在后台新建内部试验。每个角色的原始输入可以从调用详情载入调试。
4. 在问题库记录责任人和复核证据。转为样本后核对参考答案，确认授权和脱敏后再冻结。系统不会自动替原文匿名化。禁止直接把用户敏感数据作为测试样本。
5. 在模型与 Prompt 页面保存候选版本，用至少两份固定样本进行端到端测评。新版候选要求同版报告，覆盖分包证据、报告快照与目录一致性。每份样本都需生成目录且追踪齐全。配置切换只影响新任务。
6. 客户任务按受理顺序逐个执行。默认每个任务最多 200 次调用、60 分钟。等待目录生成指令的时间不计入执行时限。可重试的网关错误最多重试 2 次，连接中断或超时结果未知时先核对网关记录。

费用按唯一调用编号计算。网关给出费用时优先使用，否则按当时模型每百万 Token 的单价估算，缓存读取和写入分开计价。用量或价格缺失时记录未知。不同币种分列。调用耗时累计包含并发重叠，任务耗时按起止时间计算。生产、手动试验、调试、测评在概览中独立统计。

内部员工属于同一受信任的工作区，可通过 BID_STAFF 配置 reviewer、engineer、tester 到独立凭证的 JSON 映射。所有内部用户均可查看本工作区材料和问题，需提前获得授权。reviewer 可登记复核，engineer 还可试跑和建立候选，tester 还可建立样本并发起实验。正式重跑、设置及发布由管理员操作。实际操作权限以服务端校验为准。客户凭证无管理权限。CLI 由受信任的本机管理员直接操作数据库。

## 独立运行

旧版 CLI 的三阶段项目用于独立调试。新版客户流程通过上文的客户接口或网页运行。npm run demo 在内存数据库模拟客户点击生成技术标目录。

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
| POST /api/projects/:id/retry | 仅适用于旧任务。新版使用客户侧按包重试 |
| GET /api/issues 或 POST /api/issues/:id | 登记复核依据与责任人 |
| GET 或 POST /api/settings | 查看配置、审计或保存限额及价格 |
| POST /api/releases 或 /api/activate | 建立候选或切换版本 |
| GET /api/evaluations 或 /api/runs/:id | 报告列表或试验调用记录 |

## 部署和恢复

首期运行在单机 Node 服务，SQLite 使用 WAL。进程停止后重新运行 npm start，队列从已提交的检查点恢复。被中断且未确认的外部请求可能已产生费用。管理员应核对异常记录。升级前停止写入并备份完整 .local 目录，包含数据库、WAL 和本机密钥。回滚代码时先停止服务，恢复对应备份和依赖并重新构建。跨机器部署需重新配置环境变量和访问凭证。

Vercel 根路径提供客户上传，`/admin` 提供任务中心、分析工作台与 Agent 调试。受 Vercel 访问保护的预览环境共用测试工作区，客户页和后台均免填应用凭证。生产环境客户请求须携带 Bearer 凭证，服务端环境变量 `BID_CUSTOMER_SHA256` 保存凭证的 SHA-256 小写十六进制摘要。云端轮询时在 status 请求中传 `advance: true` 推进一个检查点。页面关闭后可从历史任务恢复。在项目环境变量配置独立的 BID_ADMIN_KEY 和私有 Blob 存储，使用管理员密钥登录。预览环境须开启 Vercel 访问保护。两者使用独立的 `tender-analysis/` 存储路径，不同步本地 SQLite 数据，不运行本机客户队列。正式多团队部署仍需独立鉴权、细粒度资料授权、保留和删除策略、容量压测及持续运行的服务进程。
