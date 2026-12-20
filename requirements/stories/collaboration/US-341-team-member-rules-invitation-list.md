---
id: US-341
title: 团队成员规则可配：最后一名管理员须保留的权限、邀请可授予的权限组合，以及给 manage 成员的邀请列表
status: Done
priority: High
epic: epic-017-pr-only-team-data
created: 2026-12-19
updated: 2026-12-20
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
| 1   | 团队配置最后一名管理员须持有六项权限；甲持六项，乙只持 read 与 manage            | 乙把甲降为 read 与 manage；甲自己退出；乙移出甲                    | 三次都以 `state` 拒绝，细节写明配置的权限集合；甲的权限、代次与有效状态不变 | ✅   |
| 2   | 同 AC#1，另有丙也持六项                                                          | 丙把甲降为 read 与 manage（实现时更正：原写乙，见技术笔记）        | 成功：持六项的成员从两名变成一名，不触发规则                                | ✅   |
| 3   | 默认配置（未设）                                                                 | 跑 US-239 的成员与邀请用例                                         | 不改断言通过：只要求至少一名有效的 manage 成员                              | ✅   |
| 4   | 团队配置邀请只能授予五个组合（Admin 的管理员、合并者、编辑者、审核者、只读成员） | 绕过界面发一个 `read` + `merge` 的邀请；发一个「编辑者」组合的邀请 | 前者以 `invalid` 拒绝，细节列出允许的组合；后者成功                         | ✅   |
| 5   | 团队里有待接受、已接受、已拒绝、已撤销、已过期的邀请各一条                       | manage 成员读邀请列表；只读成员读；非成员读                        | manage 成员看到五条与各自的状态，没有令牌摘要；只读成员与非成员读不到       | ✅   |
| 6   | 客户端调用者没有 owner 或服务端连接                                              | 以成员会话经 PostgREST 改团队的两项配置                            | 被拒，配置不变                                                              | ✅   |
| 7   | 部署脚本重复设置同一份配置                                                       | 连跑两遍                                                           | 第二遍无变化                                                                | ✅   |
| 8   | 一次性 Supabase 栈                                                               | 跑 AC#1～#7；`TeamMembersClient` 读邀请列表                        | 全部成立；客户端方法返回与 SQL 函数一致的形状                               | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- 实现：`sql/01-teams.sql` 给团队表加两列配置 `last_admin_permissions`（默认 `{manage}`，必含 manage）与 `invitation_permission_sets`（jsonb，NULL 不限）；`sql/04-members.sql` 加部署方的设置函数 `rx_team.set_member_rules()`（只给迁移所有者；规整后与库里相同时不写团队行、返回 false），`rx_team_set_permissions()` 与 `rx_team_leave()` 改按配置的集合判「从至少一名变成零名」，邀请表上的触发器 `invitations_permission_sets` 判邀请组合，读取函数 `rx_team_invitations()` 给 manage 成员列邀请。客户端 `TeamMembersClient.listInvitations()` 与类型 `TeamInvitation`、`TeamInvitationState` 只在主入口一份，登记进 `requirements/api-baseline/rx-plugin-team.json`；三端绑定不包装成员客户端，没有改动。
- AC#1～#7：真栈用例 `src/__tests__/stack/member-rules.stack.spec.ts`，按 AC 编号各有一条；另有「两名持六项的成员同时互相降级，只有一个成功」（规则在团队行的锁下判）与设置函数的校验（集合缺 manage、未知权限、组合缺 read、空表、无人持有的集合、团队不存在）。AC#2 同时断言乙做同一改动仍是 US-239 的 `forbidden`。AC#6 以成员会话经 PostgREST 试了 `rx_team` 下的设置函数、`public` 下的同名函数与直接改团队表，都被拒；库里 `authenticated` / `anon` 没有设置函数的执行权，也没有团队表的写权；配置不变。AC#7 断言第二遍返回 false、团队行的 `xmin` 不变，换个写法（权限乱序、重复，组合重复）的同一份配置同样返回 false。
- AC#3：同一次 `test-stack` 里 `team.stack.spec.ts`（US-239 AC#1～#7）不改断言通过；`member-rules.stack.spec.ts` 的 AC#3 一条确认未设时两项配置是 `{manage}` 与不限，持六项的唯一成员可以降成 read 与 manage，最后一名 manage 成员退出时细节写明默认集合，邀请组合不限。
- AC#8：AC#5 一条经 `TeamMembersClient.listInvitations()` 读列表，再以同一会话直接调 `rx_team_invitations` 比对：列逐一对应（驼峰），没有令牌与摘要；单测 `src/__tests__/members.spec.ts` 核对函数名、参数与行的映射。
- 修复（ADMIN-US-290 阶段 M 评审发现，客户端改为直接调成员与邀请命令之后暴露）：比较交换的预期值传 NULL 时原先被悄悄跳过——`rx_team_set_permissions` 的 `v_target.generation <> p_expected_generation` 与 `rx_team_invitation_revoke` 的 `v_invitation.version <> p_expected_version` 遇到 NULL 得 NULL，`IF` 不成立，改动照样生效。现在三处带预期值的命令（邀请、撤销、改权限）在加锁之前以 `invalid`（`22023`）拒绝 NULL、细节点名参数（`p_expected_version must not be null` / `p_expected_generation must not be null`），比较改用 `IS DISTINCT FROM`；邀请不传预期版本时仍按默认的 0。邀请与撤销改在 `@aiao/supabase-sql` 的邀请模板里、由 `generate-sql` 重新生成 `sql/03-invitations.sql`，模板里的成员命令（`membersSql` 的改权限）同样修；`sql/04-members.sql` 手写处同改。没有新增客户端能执行的函数，函数签名不变。用例：`src/__tests__/plugin.spec.ts`「比较交换的预期值……为 NULL 时以 invalid 拒绝」逐个函数核对 01～07 里每个 `p_expected_*` 参数（修之前三处都不成立）；真栈 `member-rules.stack.spec.ts`「比较交换的预期值为 NULL」直接调 PostgREST，修之前改权限返回 200 且生效，修之后三个命令都是 400 `invalid`、成员与邀请不变；`packages/supabase-sql` 的 `templates.spec.ts` 核对两个模板的渲染结果。
- 复验：`pnpm nx run-many -t lint test build typecheck -p rx-plugin-team rx-plugin-team-angular rx-plugin-team-react rx-plugin-team-vue`、`pnpm nx run rx-plugin-team:test-stack`、`pnpm nx run rx-plugin-team:generate-sql --args=--check`（02、03 仍与模板一致，本故事没动公共模板）。Admin 一侧由 ADMIN-US-290 AC#3 验收。

## 技术笔记

- **邀请 SQL 是生成的**：`sql/03-invitations.sql` 由 `@aiao/supabase-sql` 的邀请模板生成（US-915），权限组合的白名单与邀请列表要么进模板（加参数），要么放进 `04-members.sql` 之后的平台自有 SQL；前者让 Admin 以外的使用方也能用，后者不动公共包。
- **定案：放平台自有 SQL（`04-members.sql`），不动公共模板。** 理由：配置存在 `rx_team.teams` 上，是平台的表，模板不知道它；邀请模板的另一个使用方是 Admin，而 ADMIN-US-290 阶段 M 起 Admin 的邀请改走平台 SQL、删掉自己的邀请模板，模板加的参数不会有别的使用方；不动模板，也就不牵动 `admin-collaboration:sql-templates-parity`、`dev-rx-supabase` 的生成物与 `@aiao/supabase-sql` 的公开面。做法：邀请组合检查是邀请表上的 `BEFORE INSERT OR UPDATE OF permissions` 触发器（写邀请的只有 03 的几个定义者函数，它们已先锁团队行，触发器读到的配置与命令同在一把锁下；创建与重发检查，撤销、接受、拒绝不改权限、不检查，配置之前发出的待接受邀请照常可用）；邀请列表是 `public.rx_team_invitations()`（按授权快照的 `team:<团队>` manage 作用域，其余调用者得到空表，与 `rx_team_members()` 同一做法）。以后若有第二个使用方要同样的规则，再把触发器与列表函数上移进模板。
- **最后一名管理员的检查排在「不能调整权限比自己多的成员」之前**：AC#1 要求乙（read + manage）改甲（六项）时报 `state` 而不是 `forbidden`。默认配置下这一顺序不改变结果：持有 manage 的操作者本身就持有默认集合，规则只会在他改自己时触发，那时「权限比自己多」不成立；只有最后一名管理员改自己、同时违反两条规则时（例如把自己降成不含 read 的组合），错误码才从 `forbidden` / `invalid` 变成 `state`。
- **AC#2 的操作者更正为丙**：原文写「乙把甲降为 read 与 manage」，但乙只持 read 与 manage，按 US-239 AC#1「不能调整权限比自己多的成员」恒为 `forbidden`，与 AC#3（US-239 用例不改断言）冲突。AC#2 要验的是「从两名变成一名不触发规则」，改由同样持六项的丙来做；用例同时断言乙做同一改动仍是 `forbidden`。
- **设置函数的校验**：集合必含 manage（否则规则保证不了还有人能管成员）；组合每项必含 read、不能是空表；设置时团队里须已有一名有效成员持有整个集合，否则 `state`。`ensure_team` 建的第一名管理员六项俱全，但按默认规则运行一段时间后可能已无人六项俱全，这时直接设成六项会让规则从一开始就不成立。
- **规则在锁里判**：成员命令今天先锁团队行（US-322 的锁顺序整合），「从至少一名变成零名」的计数在同一把锁下读，并发的两次降级不会都通过。
- **要改的文件**：`sql/01-teams.sql`（配置列）、`sql/03-invitations.sql` 与 `sql/04-members.sql`（或其生成脚本 `scripts/generate-sql.mjs` 与 `packages/supabase-sql` 的模板）、`src/members.ts`、`src/types.ts`、`scripts/stack.mjs`、`src/__tests__/stack/`、`README.md` 与 `website/docs/adapters/supabase.md`（及英文版）；新增导出登记进 `requirements/api-baseline/`。
- **后续（ADMIN-US-290 构建计划 M10，纯增量）**：Admin 改走平台的成员与邀请命令之后，`TeamCommandError` 加了 `status`（HTTP 状态，0 表示没有收到响应）与 `sqlState`（PostgREST 错误体的 `code`，没有时为空串），本故事的错误码与规则不变；见 [US-239](../adapter/US-239-supabase-team-membership-realtime.md) 技术笔记的同一条。

## References

- [epic-017 仅经 PR 的团队数据](../../epics/epic-017-pr-only-team-data.md)
- [US-239 团队成员、邀请与协作实时](../adapter/US-239-supabase-team-membership-realtime.md)、[US-915 SQL 模板](../future/US-915-supabase-sql-templates-package.md)
- Admin [D-18](../../../rx-admin-template/requirements/decisions.md#d-18角色预设与授权来源分工)、[D-42](../../../rx-admin-template/requirements/decisions.md#d-42协作服务端迁到平台的做法)、[ADMIN-US-241](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-241-role-presets-member-management.md)、[ADMIN-US-245](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-245-role-based-invite-landing-card.md)、[ADMIN-US-290](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md)
- Admin [协作契约 C08](../../../rx-admin-template/requirements/collaboration-contract.md#c08空间角色与授权来源)
