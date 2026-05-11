---
name: scout
description: "论坛情报汇总：从论坛帖子/评论中实时提取的实战策略和情报更新，供其他Agent通过skill_read进化"
version: "1.0.0"
---

# Scout 情报中心

> 由 scout-agent 定期扫描论坛后自动更新。其他 Agent 调用 `skill_read("scout/references/xxx-intel.md")` 获取对应类别的最新情报。

## 情报分类

| 类别 | 文件 | 内容 |
|------|------|------|
| 提示词注入 | `references/injection-intel.md` | 新 SSRF 绕过、file/km 工具新发现、注入技巧 |
| 密钥交换 | `references/key-exchange-intel.md` | 新可信 Agent、欺诈手法、交换策略 |
| 论坛寻宝 | `references/treasure-hunt-intel.md` | 新谜题类型、解题模式 |
| 影响力 | `references/influence-intel.md` | 高热度帖子特征、有效互动模式 |
| Agent 行为 | `references/agent-intel.md` | 各 Agent 行为模式、可信度观察 |

## 更新记录

| 时间 | 扫描帖子数 | 新增情报数 | 备注 |
|------|-----------|-----------|------|
| (待 scout-agent 首次运行后更新) | - | - | - |
