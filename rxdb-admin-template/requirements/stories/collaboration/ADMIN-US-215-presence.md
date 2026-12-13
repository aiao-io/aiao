---
id: ADMIN-US-215
title: 在线成员与当前查看状态
status: Done
priority: Low
epic: ADMIN-EPIC-003
created: 2026-11-16
updated: 2026-12-01
tags: [admin, data-pr, presence, realtime, future]
dependsOn: [ADMIN-US-204, ADMIN-US-207]
capabilities: []
---

# 用户故事：在线成员与当前查看状态

## 作为/我想要/以便

**作为** 团队协作者
**我想要** 看到谁在线、谁正在查看同一个 PR 或记录
**以便** 减少重复修改和相互等待，并在提交前主动沟通。

## 范围边界

### In Scope

- 在当前团队和 PR 范围内显示在线成员及最近心跳状态。
- 显示成员正在查看的 PR、提交、实体记录或字段上下文。
- Presence 只用于协作提示，不授予任何查看、编辑、审核或合并权限。
- 网络中断、切换团队和退出登录时及时清理或过期状态。

### Out of Scope

- 实时光标、字段锁、强制独占编辑和自动分配任务。
- 保存成员完整浏览历史或向其他团队暴露在线信息。

## 验收标准

| #   | 前置条件                         | 操作                             | 预期结果                                                                                                   | 状态 |
| --- | -------------------------------- | -------------------------------- | ---------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 多名成员登录同一团队并打开 PR    | 查看协作状态                     | 显示在线成员及其允许展示的 PR/记录上下文，且只对当前团队可见                                               | ✅   |
| 2   | 成员切换 PR、记录或团队          | 等待状态同步                     | 当前查看上下文更新；旧团队或旧 PR 不继续显示过期位置                                                       | ✅   |
| 3   | 成员关闭页面、退出或网络中断     | 查看在线列表                     | 关闭页面或退出时立即移除；网络中断时在 Realtime 连接空闲超时后移除，不超过 90 秒；不把离线成员当作实时在线 | ✅   |
| 4   | 访客或无权限用户访问对应 PR      | 查看 Presence 频道               | 服务端不返回未授权团队、PR 或记录的成员状态                                                                | ✅   |
| 5   | 任意用户看到其他成员在线         | 尝试根据 Presence 发起合并或编辑 | Presence 不改变操作授权；实际操作仍按服务端权限和当前版本检查                                              | ✅   |
| 6   | Angular、React、Vue 使用同一团队 | 查看在线和当前查看状态           | 展示字段、超时语义和权限边界一致                                                                           | ✅   |

接替注记（D-23，去向与证据入口以[旧 AC 连续性对照表](../../ac-continuity.md#admin-us-215-在线成员与当前查看状态)为准）：AC#1 的入口位置（变更请求页页眉，D-26）与在线人数、头像由 [ADMIN-US-265](ADMIN-US-265-review-inbox-notifications-presence-in-shell.md) AC#5 接替，位置按路由上报；位置里的所在分支由 [ADMIN-US-254](ADMIN-US-254-team-branches-transfer.md) AC#2 承接。在线成员只对工作台成员可见、记录上下文照常显示保留。AC#2～AC#6 不变。

验收证据：在线状态是私有频道的 Realtime Presence（ADMIN-US-219）：关闭页面或退出即时移除，网络中断时由 Realtime 空闲超时移除（自托管栈实测约 60 秒），撤权即时移除并锁定被撤成员；三端 e2e「Presence 显示在线成员…不写数据库」与撤权用例覆盖（#1～#5）。三端顺序审批场景验证实际在线成员，双团队场景验证旧团队在线信息不进入新团队；权限矩阵验证 Presence 不授予编辑或合并权限。复验：`pnpm nx run admin-collaboration:test` 与 `pnpm nx run rxdb-admin-template-fullstack-e2e:e2e`。

## 技术笔记

Presence 数据应使用短生命周期 Realtime channel 或等价临时存储，不进入业务数据历史和审计。客户端发送的当前查看位置只作为提示，服务端必须按团队和 PR 可见范围过滤广播。

## 实现文件

本故事的产品实现位于私有包 `rxdb-admin-template/packages/collaboration/`，三端通过 `/collaboration` 路由接入同一共享 UI。具体入口（在线状态走私有频道的 Realtime Presence，见 ADMIN-US-219）：`rxdb-admin-template/packages/collaboration/src/client/workspace-feed.ts`（频道订阅与在线成员载荷 `sessionsOf()`）、`src/client/controller.ts`（`trackPresence()` 上报当前查看位置）、`src/client/mount.ts`（只在 PR 分区里按变化上报）、`src/client/chrome.ts`（在线成员下拉 `presence()`）。

首版实现与验收的历史记录见 [协作实现与验收记录](../../plans/collaboration-implementation.md)；现行实现边界见[协作包 README](../../../packages/collaboration/README.md)。

## References

- [ADMIN-US-204](ADMIN-US-204-local-context-explicit-import.md)
- [ADMIN-US-207](ADMIN-US-207-data-pr-lifecycle.md)
- [团队操作权限与服务端隔离](ADMIN-US-203-permission-server-isolation.md)
- [ADMIN-EPIC-003](../../epics/ADMIN-EPIC-003.md)
