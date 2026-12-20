---
id: US-343
title: 团队实时补齐：上传之后广播、在线信息可由应用扩展、扩展角色可发事件、撤权事件写明是否失去 read
status: Done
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
| 1   | 两台设备在同一个团队频道                           | 一台上传到任务分支                                                               | 另一台收到 `changed`（`refs`，带引用名）；上传失败时不发                                                            | ✅   |
| 2   | 同 AC#1；一个改权限的成员命令与上传同时进行        | 让成员命令持有团队行时上传                                                       | 上传不等团队行，照常完成并广播；两者都成功、没有死锁                                                                | ✅   |
| 3   | 应用登记在线字段 `prId`、`branchId`                | 甲 `track` 带这两个字段；乙读在线列表；丙 `track` 一个未登记的字段与一个超长的值 | 乙看到甲的 `prId` 与 `branchId`；丙的那条整条丢弃，在线列表里没有丙的这次更新                                       | ✅   |
| 4   | 命令入口的角色；另一个客户端会话                   | 两者各经平台的事件语句发一个应用类别 `notices`                                   | 命令入口的角色发送成功，频道成员收到；客户端会话被拒                                                                | ✅   |
| 5   | 甲持有 read 与 edit                                | 管理员撤掉甲的 edit；之后撤掉甲的 read                                           | 第一次甲收到的 `revoked` 写明未失去 read，`TeamChannel` 不置 `revoked`、刷新授权；第二次写明失去 read，置 `revoked` | ✅   |
| 6   | 甲、乙都在线                                       | 管理员撤销甲（失去 read）                                                        | 乙的在线列表立即去掉甲的会话，不等在线超时                                                                          | ✅   |
| 7   | Angular / React / Vue                              | 经三端 `useTeamChannel` 跑 AC#3、AC#5、AC#6                                      | 扩展的在线字段、区分后的撤权状态与在线列表三端同名同断言                                                            | ✅   |
| 8   | 一次性 Supabase 栈，Node 与 Edge Function 两个入口 | 两个入口各跑一遍 AC#1～#6                                                        | 结论一致                                                                                                            | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据（复验入口：`pnpm nx test rx-plugin-team`、`pnpm nx run rx-plugin-team:test-runtimes`、`pnpm nx run rx-plugin-team:test-stack`，三端 `pnpm nx test rx-plugin-team-angular`、`rx-plugin-team-react`、`rx-plugin-team-vue`；内存里的用例在 `src/__tests__/channel.spec.ts`「US-343 团队实时补齐」、`commit-engine.spec.ts`「US-343 上传之后广播」、`commit-handler.spec.ts`、`pg-commit-store.spec.ts` 与 `plugin.spec.ts` 的 US-343 用例，真栈用例在 `src/__tests__/stack/realtime.stack.spec.ts`，两个入口经 `describe.each` 跑同一组。Admin 一侧由 ADMIN-US-290 AC#13 验收）：

- **AC#1**：`commit-engine.spec.ts`：上传成功之后存储记下 `changed`（`revision: null`、`kinds: ['refs']`、`ids: [引用名]`），团队修订号不动；`diverged`、`forbidden`、重发同一操作 ID 与写回执之前失败（整笔回滚）都不留事件。`commit-handler.spec.ts` 经命令入口得出同样的结论（`test-runtimes` 在 Node 与 Supabase Edge Runtime 上各跑一遍，都全部通过）。`channel.spec.ts`：不带修订号的 `changed` 解析为 `revision: null`，进状态与事件流；写了 `revision: null` 的载荷整条丢弃。`pg-commit-store.spec.ts`：通知是 `SELECT rx_team.commit_event($1, $2)`。真栈 AC#1：乙的频道收到 `{ revision: null, kinds: ['refs'], ids: ['tasks/a'] }`；`diverged` 的那次上传之后再成功上传一次，乙收到的 `refs` 只有 `tasks/a`、`tasks/b` 两条（同一频道的广播按序到达，失败那次没有发）。
- **AC#2**：`commit-engine.spec.ts`：上传的事务只锁成员行与引用（`lockLog` 里没有团队行），通知排在写引用之后、回执之前。`plugin.spec.ts` 钉住 `rx_team.commit_event()` 的函数体不碰 `rx_team.teams`、不带修订号。真栈 AC#2：另一条会话按成员命令的顺序锁团队行（`FOR NO KEY UPDATE`）、改丙的权限，不提交；这时上传写新提交（外键对团队行取 `KEY SHARE`），照常返回 200，广播在成员命令提交之前就到了。之后成员命令提交，退出码 0、输出里没有 deadlock，成员变动的通知随后到达。
- **AC#3**：`channel.spec.ts`：登记 `prId`、`branchId` 之后，`view()` 一并上报（没给的报 null，同样的位置不重复上报），收到的在线信息每个会话带 `fields`；带未登记的字段、超长（257 个字符）或不是字符串的值、`fields` 不是对象的整条丢弃，256 个字符的值照收；发送前带未登记的字段或不合规的值报错、不上报；字段名不合规、重复或超过 16 个时建频道就报错；没登记字段时上报的载荷与读出的在线会话都与之前逐字相同。`plugin.spec.ts`：插件选项 `presenceFields` 交给它打开的频道，不合规时建插件就报错。真栈 AC#3：乙读到甲的 `prId` 与 `branchId`；丙不经 `TeamChannel` 上报一条合规的，乙看得到；丙再上报带未登记字段的、带 300 个字符值的，旁证的原始频道确认这两条确实送到了，乙的在线列表里都没有丙的这次更新；甲的频道 `view()` 未登记的字段时报错。
- **AC#4**：`plugin.spec.ts` 钉住 `06-commits.sql` 把 `public.rx_team_broadcast()` 的执行权授给 `rx_team_commands`。真栈 AC#4：测试应用 `/ext/app/announce` 在命令入口的连接池上（角色 `rx_team_api`，`rx_team_commands` 的成员）开事务、执行 `teamEventStatement({ event: 'changed', revision: 1, kinds: ['notices'], ids: [甲] })`，返回 200，频道成员收到这条 `notices`；甲的客户端会话调 `rx_team_broadcast` 被拒（`42501`），频道里只有一条 `notices`。
- **AC#5**：`channel.spec.ts`：撤权事件带 `keepsRead` 时解析出来，不是字符串数组整条丢弃；只被降级（`keepsRead` 有自己）时不置 `revoked`、照样调 `onRevoked`，再失去 read（`keepsRead: []`）时置 `revoked`。`plugin.spec.ts`：只被降级时插件照样重读授权快照，频道不置 `revoked`。真栈 AC#5：甲（read、edit）被撤掉 edit，他的频道收到 `{ userIds: [甲], keepsRead: [甲] }`，`revoked` 为假，撤权回调调了一次，授权快照里该团队只剩 read；再被移出，收到 `{ userIds: [甲], keepsRead: [] }`（修订号更大），`revoked` 为真，回调共两次。
- **AC#6**：`channel.spec.ts`：别人失去 read 时他的全部会话立即从在线列表去掉，只被降级的照常显示；他的旧连接还在时之后的同步照样去掉，一次同步里没有他的会话之后不再记着他、重新上线照常显示；离开再加入之后还挂着的被撤销会话照样去掉；不带 `keepsRead` 的撤权按失去 read 算。真栈 AC#6：甲、乙都在线，管理员移出甲之后乙的在线列表去掉甲的会话；这时旁证的原始频道里甲的会话仍在、甲的频道仍是 `joined`，说明是乙的 `TeamChannel` 按撤权事件去掉的，没有等在线超时。
- **AC#7**：三端 `use-team-channel.spec.ts` 同名同断言的「US-343 AC#7」：经真的 `TeamChannel`（只把 Supabase 频道换成桩）跑 AC#3、AC#5、AC#6——`presence` 里甲带 `fields`、丙那条丢掉；只被降级时 `revoked` 为假、`lastRevocation` 带 `keepsRead`、回调一次；甲失去 read 之后 `presence` 立即为空；自己失去 read 之后 `revoked` 为真。用基线的 `channel.ts`、`types.ts` 与 `plugin.ts` 构建平台包时三端这条用例都失败，换回本故事的实现后三端都通过。绑定包只改了 TSDoc，类型随主入口。
- **AC#8**：`realtime.stack.spec.ts` 的 AC#1～#6 在 Node（`node:26-slim`）与 Edge Function（`supabase/edge-runtime` v1.74）两个入口上结论一致（`pnpm nx run rx-plugin-team:test-stack -- realtime`，两个入口的用例全部通过；持着团队行时的上传与被撤销者离开在线列表都在零点几秒内完成，远小于入口等锁的时限 5 秒与在线超时）。不过滤的全量 `test-stack` 里 fresh、app-owned 两组与 full 组的其余六个用例文件（含改了一步断言的 `team.stack.spec.ts`）全部通过，每组都把改过的 `05`、`06` 装两遍；那一次 `realtime.stack.spec.ts` 的 AC#3、AC#6 失败在用例自己的旁证原始频道上——它在 `accessToken` 回调交出令牌之前就加入私有频道、第一次被拒就报错退出。旁证频道改为先把令牌交给 Realtime、等到订阅成功之后，按文件名过滤重跑通过；实现与其余用例没有再改。

本故事明确改变、因而改了断言的既有用例：

- `src/__tests__/stack/team.stack.spec.ts`「AC#5 经插件」（US-239）：降权（去掉 edit）之后原来等 `revoked` 为真，现在等撤权事件到达、断言 `revoked` 为假且 `lastRevocation.keepsRead` 是她自己；之后授权快照只剩 read、本机写被拒、移出之后作用域消失，这几步照旧。
- `src/__tests__/extension-placement.contract.spec.ts`（US-334）：不装扩展与装了扩展的上传调用序列在 `writeRef` / `▶afterCommand` 之后多了 `announceRef`；钩子位置的检查把它算作通知（`afterCommand` 之后是 `announceRef`、`writeReceipt`、`sweepReceipts`）。

其余 US-239、US-321、US-322、US-334、US-335、US-337、US-341 的单测、绑定与真栈用例不改断言通过。

保留：

- 被撤销者的会话一直从别人的在线列表里去掉，直到某次同步里没有他的会话为止；他被移出之后很快又被加回、却一直没断开那条连接时，要等他重新加入频道才重新显示。
- 不带 `keepsRead` 的撤权事件（服务端经 `teamEventStatement` 发的、旧版参考 SQL 的触发器发的）按都失去了 read 算，与之前相同；`teamEventStatement` 的 `revoked` 不带 `keepsRead`。
- 上传的扩展钩子仍不收 `announce`：上传之后的通知只有平台的这一条 `refs`。
- 类型上的两处变化：`TeamChangeEvent.revision` 变成 `number | null`，存储接口 `TeamCommitStore` 多了要实现的 `announceRef(teamId, ref)`。自己实现存储、或拿修订号做算术的调用方要跟着改。

## 技术笔记

- **后续（ADMIN-US-290 阶段 E1，[Admin D-48](../../../rx-admin-template/requirements/decisions.md#d-48阶段-e1-的全栈用例改动与频道被关之后的重新加入) 第 2 项）**：`TeamChannel` 加入之后被服务端关闭（Realtime 回 `CLOSED`，例如令牌刷新之后重新鉴权）时换一个新频道重新加入，重新上报位置；realtime-js 不会重订阅已关掉的频道，原先状态停在 `denied`、要等应用自己重建。还没加入就被关闭的与订阅被拒（`CHANNEL_ERROR`）照旧是 `denied`，不空转。三端绑定的 API 不变。用例：`channel.spec.ts`「ADMIN-US-290 E1 平台后续」（加入后关闭即换新频道、旧频道迟到的回调丢弃、重新上报位置；重新加入的频道还没加入就被关闭则是 `denied`）。

- **上传广播不锁团队行**：`realtime.send` 在事务里调用、随事务提交才发出，不需要团队行；只是不能用团队修订号（加一要锁团队行）。客户端收到不带修订号的 `refs` 事件按「去读一下」处理即可，不靠修订号去重。
- **在线字段的白名单**放在插件选项里，客户端发送前与接收后都按它过滤；服务端不看在线载荷（Supabase Presence 不经数据库）。
- **要改的文件**：`src/server/commit-engine.ts` 与 `src/server/pg-commit-store.ts`（上传后发事件）、`sql/05-realtime.sql`（广播授权、`members_changed` 写明是否失去 read）、`src/channel.ts`（在线字段、撤权判定、去掉被撤销者的会话）、`src/types.ts`、`src/plugin.ts`（插件选项）、`src/server.ts`（`teamEventStatement` 等）、`rx-plugin-team-{angular,react,vue}/src/use-team-channel.ts`、`src/__tests__/stack/`、`README.md` 与 `website/docs/adapters/supabase.md`（及英文版）；新增导出登记进 `requirements/api-baseline/`。

## References

- [epic-017 仅经 PR 的团队数据](../../epics/epic-017-pr-only-team-data.md)
- [US-239 团队成员、邀请与协作实时](../adapter/US-239-supabase-team-membership-realtime.md)、[US-321 提交图远端交换](US-321-supabase-commit-exchange.md)（上传不锁团队行）
- Admin [D-42](../../../rx-admin-template/requirements/decisions.md#d-42协作服务端迁到平台的做法)、[ADMIN-US-215](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-215-presence.md)、[ADMIN-US-219](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-219-supabase-native-read-realtime.md)、[ADMIN-US-290](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md)
- Admin [协作契约 C08](../../../rx-admin-template/requirements/collaboration-contract.md#c08空间角色与授权来源)
