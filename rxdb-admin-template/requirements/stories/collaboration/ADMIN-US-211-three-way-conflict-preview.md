---
id: ADMIN-US-211
title: 三方冲突检测与合并预览
status: Done
priority: High
epic: ADMIN-EPIC-003
created: 2026-11-16
updated: 2026-11-30
tags: [admin, data-pr, conflict, merge, preview, collaboration]
dependsOn: [ADMIN-US-210]
capabilities: [rxdb:US-308, rxdb:US-312]
---

# 用户故事：三方冲突检测与合并预览

## 作为/我想要/以便

**作为** 数据 PR 作者、审核者或合并者
**我想要** 基于共同起点、草稿和当前共享数据查看冲突并选择结果
**以便** 在合并前处理并发修改，不让一方的字段变化被静默覆盖。

## 范围边界

### In Scope

- 使用共同起点、来源草稿和当前共享分支进行三方比较。
- 不同字段的并发修改可以自动合并；同一字段的冲突必须显式处理。
- 任务编辑者或有合并权的成员可选择草稿值、共享值或输入新值；仅有审核权者只读预览。
- 服务端为最终结果生成不可变 candidateId，供检查、批准及最终写入共用。
- 处理关联删除与编辑、唯一性和引用关系冲突；未解决冲突阻塞合并。
- 来源、目标、选择或规则版本变化均使候选、检查和批准过期；旧选择须重新核对。

### Out of Scope

- 二进制文件、任意文本文件或跨任务的智能语义合并；同任务设备分叉由 206 验收。
- 在预览阶段直接写入共享数据。

## 验收标准

AC#6 继续要求重新生成和检查。符合 ADMIN-US-264 AC#2 时可以沿用已有批准。 见 [ADMIN-US-264](ADMIN-US-264-keep-approvals-on-clean-advance.md#验收标准)。

| #   | 前置条件                                        | 操作                          | 预期结果                                                                               | 状态 |
| --- | ----------------------------------------------- | ----------------------------- | -------------------------------------------------------------------------------------- | ---- |
| 1   | 目标未变化且只有任务修改                        | 打开最终预览                  | 显示任务结果且不写共享数据，仍生成可供检查与批准引用的候选                             | ✅   |
| 2   | 双方修改同一记录的不同字段                      | 运行三方比较                  | 自动组合不同字段，在最终预览中明确各字段值                                             | ✅   |
| 3   | 双方修改同一字段且操作者有任务编辑或目标合并权  | 选择草稿、共享或新值          | 显示 B/S/T 与最终选择；未解决前阻塞批准和合并，审核权本身不能改值                      | ✅   |
| 4   | 一方删除父记录，另一方编辑父或子记录            | 运行冲突和完整性检查          | 说明影响并要求处理，不静默丢弃编辑或关联记录                                           | ✅   |
| 5   | 全部冲突已处理                                  | 请求生成最终候选              | 服务端保存不可变候选及最终增改删摘要、输入版本、规则与操作者，完整检查针对同一候选运行 | ✅   |
| 6   | 预览后来源、目标或规则版本变化                  | 继续批准或合并                | 拒绝旧候选，重新计算、检查和审核，旧选择不能直接覆盖新版本                             | ✅   |
| 7   | 用户处理选择但未生成有效服务端候选              | 刷新或离线保存                | 仅保留带输入版本的本机选择草稿；恢复时重新验证，不伪称已批准或已合并                   | ✅   |
| 8   | 价格 100→来源120/目标110，选择120的 C1 已获批准 | 保持来源头不变，把结果改成999 | 产生 C2，C1 检查和批准失效；C2 未重检重审前不能写入999                                 | ✅   |
| 9   | 两个客户端同时修改选择或无法验证共同起点        | 用陈旧 PR 修订号生成候选      | 拒绝并发覆盖；无可信起点时明确阻塞，不猜测或整表覆盖；现有选择草稿可恢复               | ✅   |

验收证据：records 验证不同字段合并、同字段三选一、父记录删除与子记录编辑冲突、保留子记录后引用检查；engine 验证 120→999 新候选重审、陈旧修订拒绝和不可信起点阻断；form-drafts 验证带版本的本机选择恢复；三端浏览器覆盖预览不写共享数据与最终检查。复验：`pnpm nx run admin-collaboration:test`、`pnpm nx run admin-collaboration:test-integration` 与 `pnpm nx run rxdb-admin-template-fullstack-e2e:e2e`。

## 技术笔记

遵循 C04。预览可以写候选元数据或本机草稿，但不能写共享业务数据。服务端以共同起点、来源头、目标头、显式选择及规则生成权威最终结果；客户端摘要不能冒充候选。平台比较能力仅作基础，三方计算、候选持久化、权限和最终事务校验属于产品范围。

## 实现文件

本故事的产品实现位于私有包 `rxdb-admin-template/packages/collaboration/`，三端通过 `/collaboration` 路由接入同一共享 UI。具体入口：`rxdb-admin-template/packages/collaboration/src/records.ts`、`src/client/pr-view.ts`、`src/server/governance.ts`、`src/records.spec.ts`。

首版实现与验收的历史记录见 [协作实现与验收记录](../../plans/collaboration-implementation.md)；现行实现边界见[协作包 README](../../../packages/collaboration/README.md)。

## References

- [协作首版共享契约](../../collaboration-contract.md)

- [ADMIN-US-210](ADMIN-US-210-diff-checks.md)
- [ADMIN-US-212](ADMIN-US-212-authorized-atomic-merge.md)
- [分支隔离与跨 realm 冲突检测](../../../../requirements/stories/collaboration/US-308-branch-isolation-conflict.md)
- [分支比较与合并预览](../../../../requirements/stories/collaboration/US-312-branch-compare-merge-preview.md)
- [ADMIN-EPIC-003](../../epics/ADMIN-EPIC-003.md)
