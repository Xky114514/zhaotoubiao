---
name: bid-eval-assess
description: 在标研工坊中独立测评标书评估问题检出、责任路由和误报。用户要求验证标书评估、比较该环节模型或 Prompt、分析回归时使用。
---

# 标书评估测评

在项目根目录执行 `node cli.js datasets` 确定固定样本。未指定数据时使用内置两份模拟样本。执行 `node cli.js eval assess` 获取 JSON 报告，记录 id、suite、config、promptVersion、failures 与每个样本的 metrics。默认离线规则仅验证流程。

对比参考初稿与首章植入虚构资质和报价的初稿。检查是否定位到具体章节及写作 Agent，评估反馈能否直接指导修正。人工材料待补充与模型可修复的问题需分开统计。

在本地测评中心或命令行对比。用 node cli.js report <报告ID> 核对逐项指标、耗时、用量和追踪完整性。保持样本、其他配置和输入不变。首轮使用 `node cli.js eval assess --provider anthropic`，复测追加 `--baseline <同阶段的报告ID> --fail-on-regression`，只改 `--model <模型名>` 或 `--prompt <补充提示词文件>` 之一。若已指定固定样本，两次都传相同的 `--datasets <逗号分隔的样本ID>`。单项使用冻结的上游输入，不重跑其他 Agent。

若退出码为 2，检查 cases[].error 和各项 delta。报告每个退步项的样本编号、差异和原文定位，并单列需要人工复核的判断。执行失败时不汇报推测分数。仅输出必要证据，避免复制整份投标材料。
