---
name: bid-eval-write
description: 在标研工坊中独立测评逐章覆盖、引用和企业事实风险。用户要求验证标书正文生成、比较该环节模型或 Prompt、分析回归时使用。
---

# 标书正文生成测评

在项目根目录执行 `node cli.js datasets` 确定固定样本。未指定数据时使用内置两份模拟样本。执行 `node cli.js eval write` 获取 JSON 报告，记录 id、suite、config、promptVersion、failures 与每个样本的 metrics。默认离线规则仅验证流程。

输入必须包含匹配目录版本的通过记录。逐章比对原文和响应，指出只复述要求、缺乏执行措施的章节。对资质和报价区分正确的待补充项与虚构事实，关键词过检不能替代人工审阅。

在本地测评中心或命令行对比。用 node cli.js report <报告ID> 核对逐项指标、耗时、用量和追踪完整性。保持样本、其他配置和输入不变。首轮使用 `node cli.js eval write --provider anthropic`，复测追加 `--baseline <同阶段的报告ID> --fail-on-regression`，只改 `--model <模型名>` 或 `--prompt <补充提示词文件>` 之一。若已指定固定样本，两次都传相同的 `--datasets <逗号分隔的样本ID>`。单项使用冻结的上游输入，不重跑其他 Agent。

若退出码为 2，检查 cases[].error 和各项 delta。报告每个退步项的样本编号、差异和原文定位，并单列需要人工复核的判断。执行失败时不汇报推测分数。仅输出必要证据，避免复制整份投标材料。
