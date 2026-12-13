---
id: ADMIN-US-213
title: 提交历史、合并审计与版本恢复草稿
status: Done
priority: Medium
epic: ADMIN-EPIC-003
created: 2026-11-16
updated: 2026-11-30
tags: [admin, history, audit, restore, collaboration]
dependsOn: [ADMIN-US-207, ADMIN-US-212]
capabilities: [rxdb:US-307, rxdb:US-312]
---

# 用户故事：提交历史、合并审计与版本恢复草稿

## 作为/我想要/以便

**作为** 团队成员或审计人员
**我想要** 查看提交、审核、讨论和合并的完整历史，并基于旧版本创建恢复草稿
**以便** 追溯数据为什么改变，在需要修复时保留原历史并重新走审核流程。

## 范围边界

### In Scope

- 保留原提交作者、审核人、合并人、时间、来源/目标、candidateId、规则版本、冲突选择和最终字段差异。
- PR 关闭、重新打开、要求修改、批准失效和已合并记录都可追溯。
- 查看旧版本时只读展示其数据和差异，不改变当前共享头。
- “基于此版本创建恢复草稿”把旧内容变成新任务中的未提交变更，后续同步再生成提交并走 PR 流程。
- 审计和历史按团队及成员可见范围隔离。

### Out of Scope

- 删除或重写已经产生的审计历史、直接把历史版本强制设为共享头。
- 首版完整事件溯源导出、合规保留策略和外部审计系统集成。

## 验收标准

| #   | 前置条件                      | 操作                                 | 预期结果                                                                              | 状态 |
| --- | ----------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------- | ---- |
| 1   | PR 有多个提交、讨论和审核结果 | 查看历史                             | 显示原作者、提交关系、服务端审核顺序和版本；候选失效及阻塞撤销理由保留                | ✅   |
| 2   | PR 已合并                     | 查看合并审计                         | 可从共享版本追到 candidateId、最终差异、冲突选择、批准/阻塞处理、规则版本及实际合并人 | ✅   |
| 3   | 用户只有历史查看权            | 打开旧版本                           | 只读展示授权数据，不能修改历史或创建无权限恢复草稿                                    | ✅   |
| 4   | 用户有编辑权限并选择旧版本    | 创建恢复草稿                         | 旧内容成为新任务未提交变化，原历史及当前共享头不变；不自动上传或合并                  | ✅   |
| 5   | 恢复草稿已保存                | 同步、请求审核和合并                 | 生成新提交与候选，重新检查、处理冲突和审核，旧批准不能复用                            | ✅   |
| 6   | 切换团队或打开他团队历史链接  | 查询历史与审计                       | 仅授权范围可读，不通过链接或缓存泄漏数据                                              | ✅   |
| 7   | 三端查看同一历史              | 打开提交、候选、审核、评论和合并记录 | 时间线、版本关系、差异与恢复语义一致                                                  | ✅   |
| 8   | 另一设备拉取或同任务分叉另存  | 查看来源历史和新上传审计             | 提交 ID、父链及原作者保持；上传者、分叉操作者和合并人单独记录，不把拉取者伪记为作者   | ✅   |

验收证据：三端主流程验证原作者、提交父链、候选和审核/合并审计跨会话一致；历史恢复创建新任务、共享头不变，后续编辑同步重新生成候选并重新审批后合并；engine 保留失效候选及旧审核/线程历史，分叉断言原提交与作者不变；双团队场景验证历史读取范围。复验：`pnpm nx run admin-collaboration:test`、`pnpm nx run admin-collaboration:test-integration` 与 `pnpm nx run rxdb-admin-template-fullstack-e2e:e2e`。

## 技术笔记

恢复复用 working-tree 的“旧内容成为新未提交变更”语义，提交由 C02 的同步命令生成。任务同步的原作者与提交关系由 C03 协议保留，不能从通用实体 pull 的当前提交者反推。C04/C06 的候选、规则和合并事务关联必须进入审计，保证获批结果与最终共享版本可核对。

## 实现文件

本故事的产品实现位于私有包 `rxdb-admin-template/packages/collaboration/`，三端通过 `/collaboration` 路由接入同一共享 UI。具体入口：`rxdb-admin-template/packages/collaboration/src/server/engine.ts`、`src/client/mount.ts`、`src/server/repository.ts`、`src/server/engine.spec.ts`。

首版实现与验收的历史记录见 [协作实现与验收记录](../../plans/collaboration-implementation.md)；现行实现边界见[协作包 README](../../../packages/collaboration/README.md)。

## References

- [协作首版共享契约](../../collaboration-contract.md)

- [ADMIN-US-207](ADMIN-US-207-data-pr-lifecycle.md)
- [ADMIN-US-212](ADMIN-US-212-authorized-atomic-merge.md)
- [历史恢复会话](../../../../requirements/stories/collaboration/US-307-restore-session.md)
- [ADMIN-EPIC-003](../../epics/ADMIN-EPIC-003.md)
