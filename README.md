# 标研工坊 V1.0

客户上传一份 Markdown 招标文件，平台完成分析、拟定目录、独立评审、逐章编写、全文评估和 Word 初稿交付。研发人员通过后台查看实际输入、模型响应、用量、错误、修订和交付版本。默认禁用 Langfuse，所有实验和追踪使用本机 SQLite。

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
- 数据库默认位于 `.local/studio.sqlite`，可使用进程环境变量 BID_DB 指定路径。启动自动建表和增加关联索引。迁移可重复执行，旧记录缺少的快照无法还原。原文、历史快照和交付文件均保存在本机，管理员应限制文件访问并定期备份。

## 客户 API

所有操作均为 `POST /v1/bids`，使用 application/json。接口返回 JSON，下载操作直接返回 Word 文件。文件为 UTF-8 Markdown，扩展名 .md，正文不超过 100 万字符。超长资料若单次模型输入超过 16 万字符，工作流停止并保留检查点，需要按采购包拆分。

未配置 BID_CLIENTS 时，本机浏览器自动获得独立客户 Cookie，30 天后过期。此模式适用于单机演示。系统集成使用 `BID_CLIENTS`，其值为租户名到独立高强度随机凭据的 JSON 对象。配置后所有客户请求必须携带 `Authorization: Bearer <客户凭据>`，页面右上角可设置凭据。一个租户密钥代表一个共享访问范围。所有租户、岗位和管理员凭据均应不同。不要公开此本地服务。

| action | 参数 | 返回 |
| --- | --- | --- |
| submit | filename、markdown、key（8 至 160 位，可由 Idempotency-Key 请求头覆盖） | HTTP 202 和任务 id。相同租户、键及原文返回同一任务，原文变动返回 409 |
| status | id | status、stage、completed、total、seq、version、pending。建议每 2 秒查询，断线后复用 id |
| retry | id | 仅失败任务可重试，复用原配置和有效检查点 |
| download | id、可选 version | 交付文件流。未完成或版本不匹配返回 409，跨租户返回 404 |

状态包括 queued 排队、running 执行、blocked 内部处理、failed 可重试、pending 初稿已生成且有待办、done 完成。客户保存原始 id 和 key，重新连接无需重新上传。下载使用已封存文件，后台局部修改须再复核并显式交付。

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
if ($job.status -in 'done','pending') {
    Invoke-WebRequest @opt -Body (@{action='download';id=$job.id;version=$job.version} | ConvertTo-Json) -OutFile .local/draft.docx
    $job.pending
} else { $job.error }
```

## 任务链路

点击任务后，默认打开整个任务的执行树。顶部进度条对应当前采用的版本，灰色步骤尚未执行。切换运行批次可以查看历史尝试。通过“仅异常”查找中断、评审退回及后续处理，点击交付节点的上游来源可回溯所采用的步骤和生成调用。列表和详情展示的历时包含等待时间，并行调用的用量按实际调用分别累计。没有记录的用量和耗时不会补造。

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

1. 从任务中心进入任务详情。执行树按运行批次展开 Agent、并行组、章节和具体调用。时间线按实际时刻排列，流程图显示主要依赖、退回与汇合。选中节点后在右侧查看结果、输入输出和关联记录。历史请求只有已采集时才能查看。
2. 在证据关联中按原文章节查看要求、目录及段落。段落标明模型标注、原文匹配或章节关联，章节关联不能证明具体响应。选择生成调用后，可单独重放该次输入，或载入整个步骤进行调试。
3. 工作台用于人工运行和修订。目录评审未通过时不能写作。局部重写保留其余正文。全文复核通过后，可在客户任务详情选“交付新版本”。旧交付可在执行树中下载。
4. 在问题库记录责任人和复核证据。转为样本后核对参考答案，确认授权和脱敏后再冻结。系统不会自动替原文匿名化。禁止直接把用户敏感数据作为测试样本。
5. 在模型与 Prompt 页面保存候选版本，测评中心选择该候选和至少两份固定样本进行端到端测评。只有当前报告追踪齐全、可交付且无严重问题或已检出的无依据事实，候选才能发布。可以重选历史候选的合格报告或恢复系统默认。配置切换只影响新任务。
6. 生产任务按受理顺序排队，默认每次一份任务，章内编排最多并发 3 个独立章节，汇总章节后写。网关临时失败最多重试 2 次，每个评审环节最多自动修正 2 轮。错误重复出现转内部处理。仅缺少材料时保留待办。默认最多 200 次调用、60 分钟，在新调用前检查，已发出的请求可能跨过阈值。

费用按唯一调用编号计算。网关给出费用时优先使用，否则按当时模型每百万 Token 的单价估算，缓存读取和写入分开计价。用量或价格缺失时记录未知。不同币种分列。调用耗时累计包含并发重叠，任务耗时按起止时间计算。生产、手动试验、调试、测评在概览中独立统计。

内部员工属于同一受信任的工作区，可通过 BID_STAFF 配置 reviewer、engineer、tester 到独立凭证的 JSON 映射。所有内部用户均可查看本工作区材料和问题，需提前获得授权。reviewer 可登记复核，engineer 还可试跑和建立候选，tester 还可建立样本并发起实验。文件导出、正式重跑、设置及发布由管理员操作。实际操作权限以服务端校验为准。客户凭证无管理权限。CLI 由受信任的本机管理员直接操作数据库。

## 独立运行

`node cli.js help` 查看参数。命令默认输出 JSON，`--out` 写入指定文件。下例从项目根目录执行，目录、评审意见、输入输出都保留在本机 SQLite。不同运行端的存储独立。

```powershell
node cli.js split samples/campus.md
$p = node cli.js create samples/campus.md --name '校园食材演示' | ConvertFrom-Json
node cli.js run $p.id --through review
node cli.js resume $p.id
node cli.js run $p.id --stage write --node N3 --feedback '补充温控异常处置流程' --provider anthropic
node cli.js export $p.id --out .local/draft.md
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
| write | review 的输入、已通过的 approval | 逐章正文和引用 chapters |
| assess | review 的输入、chapters | issues、checks、manual、pending |

`node cli.js agent write --version <写作版本ID>` 使用上次的输入和配置。也可传 `--input <文件>`。原始 Markdown 可以通过 split 转成章节数组。指定 `--provider anthropic` 或 `--provider openai`、`--model <模型>`、`--prompt <UTF-8 文件>` 切换模型或追加指令。网关异常会停止，流程续跑保留已通过校验的分批结果。默认模型由 ANTHROPIC_MODEL 设置。


`node cli.js export <项目ID> --out .local/draft.docx` 导出已通过复核的当前版本。命令行的手动项目按指定阶段执行，客户自动任务使用独立的编排入口。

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

前 3 个命令仅使用模拟数据和隔离存储。baseline 使用八份模拟样本执行六组测评并写入 examples/offline-baseline.json。demo 写入离线 Word 示例。显式运行 `node scripts/verify-bid.js --gateway` 使用真实网关和模拟运维文件，成功后在 .local 写入模型初稿。后台和 CLI 默认选校园配送、图书馆运维两份样本。评测记录首次结果，自动修订的独立验收在平台集成测试中。

六套 Skill 在 .agents/skills。分项指标使用匹配数与适用数的比率，分母为零时不适用。分数按适用指标平均，失败保留原因。正文具体措施为剔除原文及占位符后的启发式检查。测试分数不能作为真实履约能力、评分结果或中标概率。模拟样本验收记录见 [验收报告](examples/验收记录.md)。

## 内部 API

使用管理会话或相应岗位的 Bearer 凭证。调试和测评 POST 操作返回任务编号，轮询任务直至完成，按 resultId 读取相应版本或报告。

| 路径 | 功能 |
| --- | --- |
| POST /api/split | 传 markdown，获取章节数组 |
| POST /api/projects | 传 name、markdown、config 创建项目 |
| GET /api/projects 或 /api/projects/:id | 项目列表或当前成果、各业务版本 |
| POST /api/projects/:id/run | 空对象开始。传 stage、through、node、feedback、config 或按步骤设置 configs。中断续跑传 {"resume":true} |
| POST /api/projects/:id/restore | 传 version 恢复指定版本及上游 |
| GET /api/projects/:id/draft.md | 导出初稿 |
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
| GET /api/projects/:id/draft.docx | 当前已复核初稿 |
| POST /api/projects/:id/deliver | 恢复客户失败任务、重启修订或交付新版本 |
| GET /api/delivery/:id | 历史交付文件 |
| GET /api/issues 或 POST /api/issues/:id | 登记复核依据与责任人 |
| GET 或 POST /api/settings | 查看配置、审计或保存限额及价格 |
| POST /api/releases 或 /api/activate | 建立候选或切换版本 |
| GET /api/evaluations 或 /api/runs/:id | 报告列表或试验调用记录 |

## 部署和恢复

首期运行在单机 Node 服务，SQLite 使用 WAL。进程停止后重新运行 npm start，队列从已提交的检查点恢复。被中断且未确认的外部请求可能已产生费用。管理员应核对异常记录。升级前停止写入并备份完整 .local 目录，包含数据库、WAL 和本机密钥。回滚代码时先停止服务，恢复对应备份和依赖并重新构建。跨机器部署需重新配置环境变量和访问凭证。

Vercel 生产环境提供单团队任务中心、生成工作台与 Agent 调试。在项目环境变量配置独立的 BID_ADMIN_KEY 和私有 Blob 存储，使用管理员密钥登录。预览环境须开启 Vercel 访问保护。两者使用不同存储路径，不同步本地 SQLite 数据，不运行本机客户队列。正式多团队部署仍需独立鉴权、细粒度资料授权、保留和删除策略、容量压测及持续运行的服务进程。
