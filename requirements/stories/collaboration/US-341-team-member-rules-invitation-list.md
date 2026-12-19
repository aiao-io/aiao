---
id: US-341
title: 团队成员规则可配：最后一名管理员须保留的权限、邀请可授予的权限组合，以及给 manage 成员的邀请列表
status: Backlog
priority: High
epic: epic-017-pr-only-team-data
created: 2026-12-19
updated: 2026-12-19
tags: [collaboration, supabase, team, membership, invitation, admin]
---

# 用户故事：团队成员规则可配与邀请列表

## 作为/我想要/以便

**作为** 在团队成员与邀请上有自己规则的应用开发者（Admin：至少留一名持六项权限的管理员；邀请只能按五个角色预设授予；管理员能看到邀请记录）
**我想要** 团队可以配置「最后一名管理员」必须保留的权限集合与邀请可授予的权限组合，平台的成员与邀请命令按配置裁决；持有 manage 的成员能读本团队的邀请列表
**以便** Admin 的成员与邀请改走平台 SQL 之后，最后一名完整管理员不会被降级、绕过界面发自定义权限的邀请被服务端拒绝，邀请记录页有数据来源

## 立项

Admin [D-42](../../../rx-admin-template/requirements/decisions.md#d-42协作服务端迁到平台的做法) 第 2 项（owner 拍板）：成员规则要在平台的成员命令里成立，归平台。本故事是 [ADMIN-US-290](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md) 阶段 M 的前置（AC#3），按 D-42 的执行顺序与 [US-334](US-334-team-server-extension-seam.md)、[US-335](US-335-team-grants-split-app-owned.md) 一起先做。

## Admin 踩到的症状

- 平台只要求团队里至少留一名有效的 manage 成员；Admin 要求至少留一名持全部六项权限的成员，只拒绝「从有一名变成零名」的那次改动（[ADMIN-US-241](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-241-role-presets-member-management.md)、[ADMIN-US-272](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-272-leave-space-succession.md)）。照平台现状，最后一名完整管理员可以被降成只剩 manage 的自定义角色，之后再没有人能授予 merge 与 review。
- 平台的邀请接受邀请人权限之内、含 read 的任意组合；Admin 的邀请只能是五个角色预设之一（契约 C01 修订第 ③ 项，[ADMIN-US-245](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-245-role-based-invite-landing-card.md)）。照平台现状，绕过界面能发自定义权限的邀请。
- 平台没有读邀请列表的入口；Admin 的「邀请记录」页（契约 [C08](../../../rx-admin-template/requirements/collaboration-contract.md#c08空间角色与授权来源) 的功能权限表）没有数据来源。

## 现状

1. `sql/04-members.sql` 的 `rx_team_set_permissions` 与 `rx_team_leave` 只检查「撤掉最后一名有效 manage 成员的 manage、移出他、他自己退出」，报 `state`。
2. `sql/03-invitations.sql` 的 `rx_team_invite` 接受邀请人权限之内、含 read 的任意权限组合；邀请表 `rx_team.invitations` 客户端没有权限，只有预览（`rx_team_invitation_preview`，凭令牌）、撤销、接受与拒绝四个函数。
3. 客户端 [`TeamMembersClient`](../../../packages/rx-plugin-team/src/members.ts) 有成员列表、邀请、撤销、预览、接受、拒绝、改权限与退出，没有邀请列表。三端绑定今天没有成员的绑定，三端都直接用这个客户端。

## 范围边界

### In Scope

- **最后一名管理员的权限集合**：按团队配置一个权限集合（默认 `['manage']`，即今天的行为）；改权限、移出与退出时，若这次改动让「有效且持有整个集合的成员」从至少一名变成零名就以 `state` 拒绝，细节写明配置的集合。
- **邀请可授予的权限组合**：按团队配置一组允许的权限组合（默认不限，即今天的行为）；邀请的权限不在其中时以 `invalid` 拒绝，细节列出允许的组合。
- **配置只经可信连接改**：配置随团队存（`rx_team.teams` 上的列或旁表），由部署或团队所有者的服务端连接设置，幂等；客户端没有写它的入口。
- **邀请列表**：一个给 manage 成员的读取函数，列出本团队的邀请（邮箱、权限、状态：待接受 / 已接受 / 已拒绝 / 已撤销 / 已过期、邀请人、时间、版本），不含令牌摘要；非 manage 成员读不到。`TeamMembersClient` 加对应方法。
- 三端：新方法与类型只在主入口一份，三端绑定不各自包装成员客户端；`tri-framework-check rx-plugin-team` 通过。

### Out of Scope

- 成员与邀请的审计、「邀请被拒」「角色变更」「成员离开」通知：Admin 在 `rx_team.members` / `invitations` 上用触发器写（ADMIN-US-290 阶段 M），或经扩展点（US-334）。
- 角色预设的名字与界面：应用自己定，平台只认权限组合。
- 按团队 × 应用的成员：D-42 第 3 项，Admin 的授权函数从团队成员推出两种作用域键。

## 验收标准

| #   | 前置条件                                                                         | 操作                                                               | 预期结果                                                                    | 状态 |
| --- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------- | ---- |
| 1   | 团队配置最后一名管理员须持有六项权限；甲持六项，乙只持 read 与 manage            | 乙把甲降为 read 与 manage；甲自己退出；乙移出甲                    | 三次都以 `state` 拒绝，细节写明配置的权限集合；甲的权限、代次与有效状态不变 | ⬜   |
| 2   | 同 AC#1，另有丙也持六项                                                          | 乙把甲降为 read 与 manage                                          | 成功：持六项的成员从两名变成一名，不触发规则                                | ⬜   |
| 3   | 默认配置（未设）                                                                 | 跑 US-239 的成员与邀请用例                                         | 不改断言通过：只要求至少一名有效的 manage 成员                              | ⬜   |
| 4   | 团队配置邀请只能授予五个组合（Admin 的管理员、合并者、编辑者、审核者、只读成员） | 绕过界面发一个 `read` + `merge` 的邀请；发一个「编辑者」组合的邀请 | 前者以 `invalid` 拒绝，细节列出允许的组合；后者成功                         | ⬜   |
| 5   | 团队里有待接受、已接受、已拒绝、已撤销、已过期的邀请各一条                       | manage 成员读邀请列表；只读成员读；非成员读                        | manage 成员看到五条与各自的状态，没有令牌摘要；只读成员与非成员读不到       | ⬜   |
| 6   | 客户端调用者没有 owner 或服务端连接                                              | 以成员会话经 PostgREST 改团队的两项配置                            | 被拒，配置不变                                                              | ⬜   |
| 7   | 部署脚本重复设置同一份配置                                                       | 连跑两遍                                                           | 第二遍无变化                                                                | ⬜   |
| 8   | 一次性 Supabase 栈                                                               | 跑 AC#1～#7；`TeamMembersClient` 读邀请列表                        | 全部成立；客户端方法返回与 SQL 函数一致的形状                               | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：待实现。复验入口：`pnpm nx run rx-plugin-team:generate-sql`（邀请 SQL 来自 US-915 的模板时同步改模板）、`pnpm nx test rx-plugin-team`、`pnpm nx run rx-plugin-team:test-stack`。Admin 一侧由 ADMIN-US-290 AC#3 验收。

## 技术笔记

- **邀请 SQL 是生成的**：`sql/03-invitations.sql` 由 `@aiao/supabase-sql` 的邀请模板生成（US-915），权限组合的白名单与邀请列表要么进模板（加参数），要么放进 `04-members.sql` 之后的平台自有 SQL；前者让 Admin 以外的使用方也能用，后者不动公共包。实现前定。
- **规则在锁里判**：成员命令今天先锁团队行（US-322 的锁顺序整合），「从至少一名变成零名」的计数在同一把锁下读，并发的两次降级不会都通过。
- **要改的文件**：`sql/01-teams.sql`（配置列）、`sql/03-invitations.sql` 与 `sql/04-members.sql`（或其生成脚本 `scripts/generate-sql.mjs` 与 `packages/supabase-sql` 的模板）、`src/members.ts`、`src/types.ts`、`scripts/stack.mjs`、`src/__tests__/stack/`、`README.md` 与 `website/docs/adapters/supabase.md`（及英文版）；新增导出登记进 `requirements/api-baseline/`。

## References

- [epic-017 仅经 PR 的团队数据](../../epics/epic-017-pr-only-team-data.md)
- [US-239 团队成员、邀请与协作实时](../adapter/US-239-supabase-team-membership-realtime.md)、[US-915 SQL 模板](../future/US-915-supabase-sql-templates-package.md)
- Admin [D-18](../../../rx-admin-template/requirements/decisions.md#d-18角色预设与授权来源分工)、[D-42](../../../rx-admin-template/requirements/decisions.md#d-42协作服务端迁到平台的做法)、[ADMIN-US-241](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-241-role-presets-member-management.md)、[ADMIN-US-245](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-245-role-based-invite-landing-card.md)、[ADMIN-US-290](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md)
- Admin [协作契约 C08](../../../rx-admin-template/requirements/collaboration-contract.md#c08空间角色与授权来源)
