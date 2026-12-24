---
name: bid-eval-analyze
description: 在标研工坊中独立测评要求提取遗漏、标签选择和引用质量。用户要求验证招标文件分析、比较该环节模型或 Prompt、分析回归时使用。
---

# 招标文件分析测评

在项目根目录执行 `node cli.js datasets` 确定固定样本。未指定数据时使用内置两份模拟样本。执行 `node cli.js eval analyze` 获取 JSON 报告，记录 id、suite、config、promptVersion、failures 与每个样本的 metrics。默认离线规则仅验证流程。

将关键短语未命中项与原文逐条对照。区分确实遗漏与日期、金额单位改写。标签错误先定位到切分匹配规则，不把规则失误算成模型抽取错误。引用成功只说明原句存在。

在本地测评中心或命令行对比。用 node cli.js report <报告ID> 核对逐项指标、耗时、用量和追踪完整性。保持样本、其他配置和输入不变。首轮使用 `node cli.js eval analyze --provider anthropic`，复测追加 `--baseline <同阶段的报告ID> --fail-on-regression`，只改 `--model <模型名>` 或 `--prompt <补充提示词文件>` 之一。若已指定固定样本，两次都传相同的 `--datasets <逗号分隔的样本ID>`。单项使用冻结的上游输入，不重跑其他 Agent。

若退出码为 2，检查 cases[].error 和各项 delta。报告每个退步项的样本编号、差异和原文定位，并单列需要人工复核的判断。执行失败时不汇报推测分数。仅输出必要证据，避免复制整份投标材料。
