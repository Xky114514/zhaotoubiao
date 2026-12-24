---
name: bid-eval-e2e
description: 在标研工坊中独立测评招标分析全流程回归、阻断环节和质量变化。用户要求验证端到端流程、比较该环节模型或 Prompt、分析回归时使用。
---

# 端到端流程测评

在项目根目录执行 `node cli.js datasets` 确定固定样本。未指定数据时使用内置两份模拟样本。执行 `node cli.js eval e2e` 获取 JSON 报告，记录 id、suite、config、promptVersion、failures 与每个样本的 metrics。默认离线规则仅验证流程。

检查招标分析、拟定目录和目录评审三步的完成情况、评审是否阻断及各步覆盖率。对同一输入先看最早出现偏差的环节，评审未通过时注明退回原因和证据。不要为了完成率自动触发修正。

在本地测评中心或命令行对比。用 node cli.js report <报告ID> 核对逐项指标、耗时、用量和追踪完整性。保持样本、其他配置和输入不变。首轮使用 `node cli.js eval e2e --provider anthropic`，复测追加 `--baseline <同阶段的报告ID> --fail-on-regression`，只改 `--model <模型名>` 或 `--prompt <补充提示词文件>` 之一。若已指定固定样本，两次都传相同的 `--datasets <逗号分隔的样本ID>`。全流程补充提示会应用到每个 Agent。要隔离单个环节，请单独测评该环节。

若退出码为 2，检查 cases[].error 和各项 delta。报告每个退步项的样本编号、差异和原文定位，并单列需要人工复核的判断。执行失败时不汇报推测分数。仅输出必要证据，避免复制整份投标材料。
