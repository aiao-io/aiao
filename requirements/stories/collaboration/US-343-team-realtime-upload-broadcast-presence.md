---
id: US-343
title: 团队实时补齐：上传之后广播、在线信息可由应用扩展、扩展角色可发事件、撤权事件写明是否失去 read
status: Backlog
priority: Medium
epic: epic-017-pr-only-team-data
created: 2026-12-19
updated: 2026-12-19
tags: [collaboration, supabase, team, realtime, presence, three-framework, admin]
---

# 用户故事：团队实时补齐

## 作为/我想要/以便

**作为** 团队数据应用的客户端开发者（Admin：推送实时可见、在线成员显示在看的变更请求与分支、只被降级的成员不被锁）
**我想要** 上传成功之后团队频道收到变更事件；在线信息可以带应用登记的字段；命令入口的角色或应用登记的角色能经平台发应用自己的事件类别；撤权事件写明被撤者是否失去 read，被撤销者立即离开别人的在线列表
**以便** Admin 的实时改走平台的 `TeamChannel` 之后，推送、在线信息与权限变化的体验不倒退

## 立项

Admin [D-42](../../../rx-admin-template/requirements/decisions.md#d-42协作服务端迁到平台的做法) 第 2 项（owner 拍板）：实时属于平台的通用规则。本故事是 [ADMIN-US-290](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md) 阶段 E1 的前置（AC#13）。

## Admin 踩到的症状

- 平台上传之后不广播（US-321 为了不锁团队行有意不发）；Admin 的推送在其他设备上实时可见，审核者实时看到「有新版本」。
- 平台的在线信息只有会话、用户与在看的记录；Admin 还显示成员在看的变更请求与所在的分支（[ADMIN-US-215](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-215-presence.md)）。
- 团队频道的广播函数只授给 `service_role`；Admin 留下的 16 种命令以命令入口的角色执行，发不了自己的事件类别（通知、分支、讨论）。
- 平台客户端在调用者失去任何一项权限时都置 `revoked`；Admin 只在失去 read 时锁定，只被降级的成员照常使用（契约 [C08](../../../rx-admin-template/requirements/collaboration-contract.md#c08空间角色与授权来源)）。被撤销的成员要立即离开别人的在线列表（[ADMIN-US-219](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-219-supabase-native-read-realtime.md) AC#4），平台客户端不按撤权过滤在线列表，要等在线超时。

## 现状

1. 上传（[`uploadTeamCommits`](../../../packages/rx-plugin-team/src/server/commit-engine.ts)）不发团队事件；数据 PR 的写命令在提交时把团队修订号加一并发 `changed`（`pulls`、`refs`、`workbench`），那一步要锁团队行（US-322 技术笔记「锁顺序整合」）。
2. 在线信息 [`TeamPresence`](../../../packages/rx-plugin-team/src/types.ts) 只有 `sessionId`、`userId` 与 `recordId`；[`teamPresenceOf`](../../../packages/rx-plugin-team/src/channel.ts) 只认这几个字段。
3. `public.rx_team_broadcast()`（`sql/05-realtime.sql`）只授给 `service_role`。
4. [`TeamChannel`](../../../packages/rx-plugin-team/src/channel.ts) 收到点名自己的 `revoked` 就置 `revoked: true`；`revoked` 的载荷只有修订号与被撤权的成员，不区分是否失去 read。

## 范围边界

### In Scope

- **上传之后广播**：上传成功提交之后，团队频道收到 `changed`（`refs`，带引用名）；不为此锁团队行，上传仍不与成员命令、合并串行。事件不带团队修订号或带一个不需要锁的序号，随实现定。
- **可扩展的在线信息**：应用在插件选项里登记在线信息的额外字段（如 `prId`、`branchId`），`track` 时一并发出，其他成员读到；字段名白名单与大小上限，超出的整条丢弃。
- **扩展角色可发事件**：命令入口的角色（`rx_team_commands`）或应用登记的角色能经平台的事件语句发应用自己的类别；客户端角色照旧发不了；载荷照旧只有修订号、类别与标识。
- **撤权事件写明是否失去 read**：`revoked` 带每个被撤者是否失去 read；`TeamChannel` 只在自己失去 read 时置 `revoked`，只被降级时刷新授权、不锁定。
- **被撤销者离开在线列表**：收到 `revoked`（失去 read）后，其他成员的在线列表立即去掉他的会话。
- **三端**：`useTeamChannel`（Angular / React / Vue）给出扩展的在线字段与区分后的撤权状态，三端同名同义。

### Out of Scope

- Admin 的事件类别与客户端的失效规则（哪些类别刷新哪些视图）：ADMIN-US-290 阶段 E1。
- 通知的存储：应用自己做。

## 验收标准

| #   | 前置条件                                           | 操作                                                                             | 预期结果                                                                                                            | 状态 |
| --- | -------------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 两台设备在同一个团队频道                           | 一台上传到任务分支                                                               | 另一台收到 `changed`（`refs`，带引用名）；上传失败时不发                                                            | ⬜   |
| 2   | 同 AC#1；一个改权限的成员命令与上传同时进行        | 让成员命令持有团队行时上传                                                       | 上传不等团队行，照常完成并广播；两者都成功、没有死锁                                                                | ⬜   |
| 3   | 应用登记在线字段 `prId`、`branchId`                | 甲 `track` 带这两个字段；乙读在线列表；丙 `track` 一个未登记的字段与一个超长的值 | 乙看到甲的 `prId` 与 `branchId`；丙的那条整条丢弃，在线列表里没有丙的这次更新                                       | ⬜   |
| 4   | 命令入口的角色；另一个客户端会话                   | 两者各经平台的事件语句发一个应用类别 `notices`                                   | 命令入口的角色发送成功，频道成员收到；客户端会话被拒                                                                | ⬜   |
| 5   | 甲持有 read 与 edit                                | 管理员撤掉甲的 edit；之后撤掉甲的 read                                           | 第一次甲收到的 `revoked` 写明未失去 read，`TeamChannel` 不置 `revoked`、刷新授权；第二次写明失去 read，置 `revoked` | ⬜   |
| 6   | 甲、乙都在线                                       | 管理员撤销甲（失去 read）                                                        | 乙的在线列表立即去掉甲的会话，不等在线超时                                                                          | ⬜   |
| 7   | Angular / React / Vue                              | 经三端 `useTeamChannel` 跑 AC#3、AC#5、AC#6                                      | 扩展的在线字段、区分后的撤权状态与在线列表三端同名同断言                                                            | ⬜   |
| 8   | 一次性 Supabase 栈，Node 与 Edge Function 两个入口 | 两个入口各跑一遍 AC#1～#6                                                        | 结论一致                                                                                                            | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：待实现。复验入口：`pnpm nx test rx-plugin-team`、`pnpm nx run rx-plugin-team:test-stack`，三端 `pnpm nx test rx-plugin-team-angular`、`rx-plugin-team-react`、`rx-plugin-team-vue`。Admin 一侧由 ADMIN-US-290 AC#13 验收。

## 技术笔记

- **上传广播不锁团队行**：`realtime.send` 在事务里调用、随事务提交才发出，不需要团队行；只是不能用团队修订号（加一要锁团队行）。客户端收到不带修订号的 `refs` 事件按「去读一下」处理即可，不靠修订号去重。
- **在线字段的白名单**放在插件选项里，客户端发送前与接收后都按它过滤；服务端不看在线载荷（Supabase Presence 不经数据库）。
- **要改的文件**：`src/server/commit-engine.ts` 与 `src/server/pg-commit-store.ts`（上传后发事件）、`sql/05-realtime.sql`（广播授权、`members_changed` 写明是否失去 read）、`src/channel.ts`（在线字段、撤权判定、去掉被撤销者的会话）、`src/types.ts`、`src/plugin.ts`（插件选项）、`src/server.ts`（`teamEventStatement` 等）、`rx-plugin-team-{angular,react,vue}/src/use-team-channel.ts`、`src/__tests__/stack/`、`README.md` 与 `website/docs/adapters/supabase.md`（及英文版）；新增导出登记进 `requirements/api-baseline/`。

## References

- [epic-017 仅经 PR 的团队数据](../../epics/epic-017-pr-only-team-data.md)
- [US-239 团队成员、邀请与协作实时](../adapter/US-239-supabase-team-membership-realtime.md)、[US-321 提交图远端交换](US-321-supabase-commit-exchange.md)（上传不锁团队行）
- Admin [D-42](../../../rx-admin-template/requirements/decisions.md#d-42协作服务端迁到平台的做法)、[ADMIN-US-215](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-215-presence.md)、[ADMIN-US-219](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-219-supabase-native-read-realtime.md)、[ADMIN-US-290](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md)
- Admin [协作契约 C08](../../../rx-admin-template/requirements/collaboration-contract.md#c08空间角色与授权来源)
