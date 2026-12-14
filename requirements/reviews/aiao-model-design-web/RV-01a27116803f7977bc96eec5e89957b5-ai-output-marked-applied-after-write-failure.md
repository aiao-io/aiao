---
id: RV-01a27116803f7977bc96eec5e89957b5
title: 'AI 工具写入失败后仍被记为已应用，刷新或重试会永久丢掉模型变更'
project: 'aiao-model-design-web'
status: Disputed
severity: 'P1'
anchors:
  [
    'aiao-model-design/apps/web/src/app/model-designer/services/agent-conversation.service.ts#AgentConversationService.#apply',
    'aiao-model-design/apps/web/src/app/model-designer/services/agent-conversation.service.ts#AgentConversationService.#enqueue'
  ]
affected_projects: ['aiao-model-design']
related_findings: []
found_on_branch: 'refs/heads/codex/review-main-2d-20261213'
found_view: commit
found_snapshot: 'f291a9f5978706ad18a54c3488e35c8df93b8057'
found_range: branch
found_base: '04f53175653a98918b585e2093b3fa13c2744880'
created: 2026-12-14
updated: 2026-12-14
pr: https://github.com/aiao-io/rxdb/pull/275
---

# RV-01a27116803f7977bc96eec5e89957b5：AI 工具写入失败后仍被记为已应用，刷新或重试会永久丢掉模型变更

## 问题与影响

AI 工具输出包含模型操作时，如果写入当前 AI 分支失败，服务会显示错误，但随后仍把该 `toolCallId` 加进 `appliedToolCallIds` 并持久化。会话重新打开时，`unappliedToolOutputs()` 会依据这个集合跳过同一输出，用户无法靠刷新或重新打开恢复这次模型变更；若之后合并分支，用户还可能得到一个缺失部分 AI 操作的预览。常见的数据库冲突、对象被删除或暂时写入失败都会触发。定为 P1，因为这是离线/持久会话路径上的静默丢写入。

## 证据与根因

代码快照 `f291a9f5978706ad18a54c3488e35c8df93b8057`。

- `aiao-model-design/apps/web/src/app/model-designer/services/agent-conversation.service.ts:365-377` 的 `AgentConversationService.#apply()` 先调用 `this.#store.write(designId, output.ops).catch(...)`，catch 只设置错误，不重新抛出或停止循环。
- 紧接着 `:373` 无条件执行 `applied.add(output.toolCallId)`，`:375-376` 无条件把集合写入会话记录。
- `aiao-model-design/apps/web/src/app/model-designer/services/agent-messages.ts:93-103` 的 `unappliedToolOutputs()` 会过滤掉 `applied` 集合中的工具调用，因此重新打开或恢复流时不会再次提交该输出。
- 现有测试 `aiao-model-design/apps/web/src/app/model-designer/__tests__/services/agent-conversation.service.spec.ts:503-514` 反而固定了“写入失败时不反复重试且仍记录 `c1`”的行为，没有断言失败后必须保留待应用状态。

触发步骤：

1. 智能体返回带 `ops` 的工具输出。
2. `AgentModelStore.write()` 因为目标实体不存在、版本冲突或本地存储暂不可用而 reject。
3. `#apply()` 设置错误，但仍持久化 `appliedToolCallIds: ['<toolCallId>']`。
4. 页面刷新、重新打开会话或恢复流时，去重逻辑跳过该输出，模型变更永久缺失。

## 修复方向

只有 `write()` 成功后才把 `toolCallId` 加入 `appliedToolCallIds`。写入失败时保留输出为待应用状态，并让重试或恢复路径重新执行，或者显式记录可重试失败状态。相应调整现有测试，覆盖写入失败后重新打开会话能够再次尝试，并确认成功后才落去重标记。

## 处理记录

### EV-01a2711baf437a7baef4a2b88b3c4bd7：发现

- 时间：2026-12-14T04:32:22+0800
- 操作：review/incremental
- 执行者：ai；unknown/unknown；会话 unknown
- 输入快照：f291a9f5978706ad18a54c3488e35c8df93b8057
- 输出快照：同输入
- 状态：未登记 → Open
- 结论：`#apply()` 吞掉工具写入异常后仍登记已应用，恢复逻辑按该标记跳过，形成可复现的持久丢写入。
- 验证：静态复核 `agent-conversation.service.ts`、`agent-messages.ts` 和对应测试；未修改业务代码，未将测试现有的错误断言视为正确行为。
- 剩余事项：修复状态机与回归测试，确认失败重试不会重复成功写入，也不会丢掉未应用操作。

### EV-01a272df79de787ca1007362b6725fd3：异议

- 时间：2026-12-14T12:49:39+0800
- 操作：dispute
- 执行者：ai；anthropic/claude-opus-5-5；会话 0026b0e4-e17d-47eb-ab8a-81f8728aac4a（Claude Code）
- 输入快照：`82970631104b58f85a5e0293dd891b1be3c4c6b7`（提交视图；本问题涉及的源码与文档与 `f291a9f5` 相同）
- 输出快照：同输入（这条问题没有改代码）
- 状态：Open → Disputed
- 结论：机制属实（写入失败后仍登记 `toolCallId`，重开会话不再补写），但「静默、永久丢失」的定性与「失败后留待重开时补写」的修复方向不成立，建议 Dismissed。
  1. 失败不是静默的：`#apply()` 把原因写进 `error`，面板显示「AI 操作未完成：<原因>」，正是 MODEL-US-102 AC#12 的验收口径（写入工具输出出错时面板显示失败原因、不留未处理的拒绝）。失败后不重试是有意为之，现有用例名就是「写入失败时记录原因，不会反复重试」（`agent-conversation.service.spec.ts:503-514`）。
  2. 写入失败以确定性的为主：写入器对要改、要删却已不存在的对象抛「要修改或删除的对象 … 不存在」（`model-ops-writer.ts:26`），用户在这一轮里删掉了目标就会撞上。这类输出补写多少次都失败，留成待写入只会让每次打开会话都再报一遍。
  3. 重开时补写会回放过期操作：`#open()` 每次打开都把未登记的输出重新入队（`agent-conversation.service.ts:337`），而每一轮发送前都把当前分支的真实快照发给智能体（`#prepareTurn()`，`:353-358`）。智能体下一轮看得到修改没落地，会自己重做，新实体用新的 `crypto.randomUUID()`（`model-ops-writer.ts:15`）；之后重开会话再补写旧输出，模型里就多出一份重复实体。用户已经合并或丢弃 AI 分支的，补写还会 `fork` 出新的 AI 分支（`#ensureBranch()`，`:386-395`），把用户处理过的旧修改重新摆回预览。这比现状的「报错一次、不再回放」更糟。
  4. 被拒的修改从未写入，模型里没有可丢的用户数据；智能体下一轮按真实快照继续，用户也可以让 AI 重做。MODEL-US-102 AC#3 的「漏写的补写」指已到达、还没来得及写的输出（例如写入队列排空前关了页面），它们不在已写入集合里，现状照样补写。
- 验证：复核 `agent-conversation.service.ts:337`、`:353-358`、`:365-378`、`agent-messages.ts:93-103`、`model-ops-writer.ts:15`、`:26` 与 MODEL-US-102 AC#2、#3、#12。现有用例「写入失败时记录原因，不会反复重试」「重新打开有游标的会话时续流，并补写之前没写入的工具输出」在本次 `aiao-model-design-web` 全量测试中通过（67 个文件、705 个用例）。
- 剩余事项：真正的缺口只在展示：刷新后这次失败不留痕迹，工具卡片仍显示完成。要改的话另立 P3 体验问题（单独存下写入失败的 `toolCallId`，卡片显示「未写入」），不改变「不自动重试」。待维护者裁决 Dismissed，或按 Accepted 记下决定。
