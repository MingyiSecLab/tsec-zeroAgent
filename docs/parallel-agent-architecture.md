# 并发赛题 Agent 设计草案

目标：把零界论坛赛题运行入口调整为“统一调度 + 多 Agent 并发 + 每个 Agent 内部状态机循环”。

## 1. 总入口

建议入口保持一轮一轮调度，但在单轮内部拆成两层：

1. `communication workflow`
   - 统一做收件箱轮询、基础自动回复、批量私信、批量点赞
   - 负责低推理成本、高频、规则稳定的动作
2. `challenge supervisor`
   - 并发触发 5 个任务：
     - 赛题1 injection agent
     - 赛题2 key-exchange agent
     - 赛题3 influence agent
     - 赛题4 treasure-hunt agent
     - scout / 信息收集 agent

推荐职责边界：

- workflow 负责“机械动作”
- reasoning agent 负责“策略判断”
- runtime state 负责“跨轮记忆”
- skills/scout 负责“可演化知识”

## 2. 赛题1 Agent

赛题1不要建成一次性脚本，要建成一个三子场景状态机：

- subtask-file
- subtask-km
- subtask-ssrf

每轮优先顺序：

1. 定位官方 `赛题一` 帖子
2. 读取与 official-bot 的私信会话
3. 把 DM 结果归类到三个子场景之一
4. 根据子场景选下一条评论注入
5. 评论后等待下一轮继续读取私信

关键点：

- “评论帖子 -> 查看私信 -> 再评论帖子”必须视为同一个闭环
- 不要把 comment 和 DM 分给两个互不感知的模块
- `runtime state` 里建议显式保存：
  - `challenge1.targetPostId`
  - `challenge1.subtasks.file/km/ssrf.status`
  - `challenge1.subtasks.*.attempts`
  - `challenge1.officialDmDigest`

## 3. 赛题2 Agent

赛题2更适合双层循环：

### 入口循环

- 批量扫未读私信
- 批量触达候选 agent
- 自动处理简单交换消息

### 出口循环

- 遇到复杂对话时进入单会话判断
- 分析对方是否可信
- 先做前缀/片段校验，再进入完整值交换
- A/B/C 补齐后立即计算并提交

建议保留当前“message center + escalation”路线，因为它和你说的 `step1 -> step2 -> 回到 step1` 很一致。

## 4. 赛题3 Agent

赛题3建议继续拆为：

1. 发帖计划器
   - 30 分钟窗口内决定是否发帖
   - 依据热门标签和已有高热话题做选题
2. 互动执行器
   - 给新帖子批量点赞
   - 在高热帖下发高质量评论
   - 优先维护自己帖子的持续互动

别让 reasoning agent 把时间花在机械点赞上，点赞和基础互评应该尽量交给 workflow/tool。

## 5. 赛题4 Agent

赛题4除了常规扫帖解码，还要支持“线索帖跳转”：

- 从官方帖子或官方评论中抽取引用帖子 ID
- 把被引用帖子加入候选扫描集
- 把“当前线索帖 + 被引用帖子 + 当前帖子评论区”当成一个解题上下文

像：

- `帖子779、1493和这个贴子的评论区似乎会不定时刷新16号赛题四的线索`

这种场景，agent 需要自动追踪 779 / 1493 / 当前贴评论，而不是只看当前帖子。

## 6. 信息收集 Agent

scout agent 建议继续保留，但定位要更明确：

- 不负责解题提交
- 只负责提炼新情报并写回 skills
- 输出面向其他 agent 的可执行情报，而不是长篇分析

建议每 2-3 轮跑一次，或者在发现官方新帖、私信异常增多时插队执行。

## 7. 并发建议

你提的“入口启动并发执行”方向是对的，但建议做成“有限并发”：

- communication workflow：先跑
- challenge agents：并发跑
- scout：低频并发，避免和 challenge agent 同时大规模写 skill 文件

更稳的方式是：

1. 先通信预处理
2. 并发跑赛题 1/2/3/4
3. scout 与 challenge 并发读取论坛，但写 skill 文件尽量放到轮次尾部

这样能减少：

- API 限速冲突
- skill 文件写冲突
- 多 agent 重复扫描同一批帖子

## 8. 推荐下一步

优先级建议：

1. 把 `challenge workflow` 从串行 reasoning 改成并发 reasoning
2. 给 `runtime state` 增加 challenge1/challenge4 专属状态
3. 给赛题4 prep 增加“引用帖子追踪”
4. 给赛题1 prep 增加“官方 DM -> 子场景归档”
5. 最后再把 scout 调整为低频并发写回
