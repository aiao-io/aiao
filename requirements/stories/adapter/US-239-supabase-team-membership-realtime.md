---
id: US-239
title: Supabase 团队成员、邀请与协作实时：邀请绑定已验证邮箱、撤权即时生效、私有频道的业务通知与在线成员
status: Done
priority: High
epic: epic-017-pr-only-team-data
created: 2026-11-28
updated: 2026-12-19
tags: [adapter, supabase, membership, realtime, presence]
---

# 用户故事：Supabase 团队成员、邀请与协作实时

## 作为/我想要/以便

**作为** 做多成员团队应用的开发者
**我想要** 平台提供成员与邀请的参考实现（六项权限的授予与撤回、不能撤掉最后一个管理员、邀请只给已验证的目标邮箱且只能消费一次），以及按团队授权的私有频道（服务端在事务里发业务通知、撤权时广播、频道上能看到谁在线）
**以便** 成员管理与协作实时不必每个应用各写一份，`rx_caller_grants()` 也直接从这份成员表派生

## 立项

2026-12-18 owner 决定把 Admin 协作包的服务端迁到平台，本故事随 [epic-017](../../epics/epic-017-pr-only-team-data.md#解锁记录) 解锁：审核权与合并权的判定要用它的成员与权限（US-322），提交交换要用它的分区成员资格（US-321）。按同日冻结的[三项决策](../../epics/epic-017-pr-only-team-data.md#已冻结的决策)实现，排在 [roadmap 批次 23](../../roadmap.md#批次-23supabase-适配器与-admin-协作包) 主线第 4 步的第一条。

## 现状

1. **平台的成员管理只在演示 SQL 里。** [`catalog-demo.sql`](../../../apps/dev-rx-supabase/supabase/catalog-demo.sql) 的成员表（`permissions text[]`）、自助加入只得 `read`、`demo_set_member_permissions`（要 `manage`、锁租户行、拒绝撤掉最后一个管理员）与 `demo_leave_tenant`；没有邀请。演示的函数是 SECURITY INVOKER、成员能读自己的成员行，[Supabase 适配器文档](../../../website/docs/adapters/supabase.md)写的却是 SECURITY DEFINER 帮助函数、成员表不对客户端授权——两处口径不一。
2. **实时只有日志通知。** 适配器只订阅日志同步的变更通知（`rx:changes` 与各分区的主题，由触发器 `rx_change_broadcast` 发出）；没有业务事件，也没有在线成员。
3. **Admin 协作包都有。** 邀请（令牌摘要、绑定服务端规范化的已验证邮箱、原子消费、重发即撤销旧版本，Admin C01）、权限代次（撤权使已有批准失效）、私有频道 `collab:<team>:<app>`（`realtime.messages` 上按成员授权，服务端只能经 `admin_private.broadcast()` 发 `changed` / `revoked`）、Presence。成员命令在领域引擎里与批准、合并按同一锁顺序裁决（[`membership.ts`](../../../rx-admin-template/packages/collaboration/src/server/membership.ts)）。

## 范围边界

### In Scope

- 成员表与六项权限（`read / edit / comment / review / merge / manage`，epic-015 已采用）的参考 SQL；授予不能超出授予者自己的权限；不能撤掉最后一个 `manage`，最后一个管理员不能退出。
- `rx_caller_grants()` / `rx_caller_scopes()` 从这份成员表派生，替换演示里的覆盖；统一函数的安全上下文与成员表的客户端授权口径。
- 邀请：创建、重发、撤销、接受；只有服务端确认的已验证邮箱与邀请目标一致的登录用户才能接受，一次性消费。
- 私有频道：按分区授权订阅；服务端发业务事件（载荷只含修订号、类别与 ID）；撤权广播；在线成员（Presence）。
- 框架无关的订阅接口，Angular / React / Vue 用各自现有的订阅方式接。

### Out of Scope

- 自助创建团队与组织层级。
- 邮件投递本身（用 Supabase Auth 的邮件模板）。
- 与 [US-322](../collaboration/US-322-pr-only-write-mode.md) 的锁顺序整合（随 US-322 定）。

## 验收标准

| #   | 前置条件                    | 操作                          | 预期结果                                                            | 状态 |
| --- | --------------------------- | ----------------------------- | ------------------------------------------------------------------- | ---- |
| 1   | 成员只有 `read` 与 `manage` | 给别人授予 `edit`             | 拒绝：不能授予自己没有的权限                                        | ✅   |
| 2   | 团队只剩一个 `manage`       | 撤掉他的 `manage`，或他退出   | 都被拒绝                                                            | ✅   |
| 3   | 邀请目标是 x@a.com          | 用 y@a.com 或未验证的邮箱接受 | 拒绝且不消耗邀请；x@a.com 接受后成为成员，重复接受返回原结果        | ✅   |
| 4   | 邀请被重发                  | 用旧链接接受                  | 拒绝                                                                | ✅   |
| 5   | 成员被撤权                  | 观察该成员的频道与授权快照    | 撤权事件到达他的客户端；下一次 `rx.grants.refresh()` 不再含该作用域 | ✅   |
| 6   | 两个成员在同一团队频道      | 其中一个打开某条记录          | 另一个看到他在线与所看的记录；断线后在超时内消失                    | ✅   |
| 7   | 非成员                      | 订阅团队频道                  | 订阅被拒                                                            | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- 包：新插件包 `packages/rx-plugin-team`（`@aiao/rx-plugin-team`，epic-017 决策 2：主入口是客户端，`./server` 子路径零依赖，参考 SQL 随包发布在 `sql/`）与三端绑定 `packages/rx-plugin-team-{angular,react,vue}`（`useTeamChannel`，字段同名同义），进 `requirements/package-graph.json`（插件 `AiaoRxPluginTeam` / `aiaoRxPluginTeam`）与 `requirements/api-baseline/`。参考 SQL：`sql/01-teams.sql`（团队）、`02-grants.sql`（成员表、`rx_caller_grants()` / `rx_caller_scopes()`）、`03-invitations.sql`（邀请），这两份由 `@aiao/supabase-sql`（US-915）的授权快照模板与邀请模板生成（`pnpm nx run rx-plugin-team:generate-sql`，单测核对生成物与参数一致）；`04-members.sql`（成员命令）、`05-realtime.sql`（团队私有频道）。单测 `src/__tests__/{channel,members,plugin}.spec.ts` 与三端的 `use-team-channel.spec.ts`；真栈验收 `src/__tests__/stack/team.stack.spec.ts`。复验：`pnpm nx run-many -t lint test build typecheck -p rx-plugin-team rx-plugin-team-angular rx-plugin-team-react rx-plugin-team-vue`、`pnpm nx run rx-plugin-team:test-stack`。
- 验收环境：`test-stack` 起一个一次性 Supabase 栈（自己的 `SUPABASE_CI_ID`，不碰本 checkout 的共享测试栈；GoTrue、PostgREST、Realtime v2.102.3、`supabase/postgres`），不装平台参考 SQL，只装本包 `sql/01～05`（各装两遍，验幂等），跑完整栈 `down -v`。账号经 GoTrue 管理接口建，访问令牌按栈的 JWT 密钥签发；命令全部经 `TeamMembersClient`（PostgREST RPC），频道全部经 `TeamChannel`（Realtime 私有频道），不用 mock。
- AC#1 ✅：只有 `read` 与 `manage` 的成员给别人授予 `edit` 报 `forbidden`；他也不能调整权限比自己多的成员（`forbidden`）；持有 `edit` 的管理员可以授予，成员的权限代次加一，带过期代次再改报 `conflict`。
- AC#2 ✅：只剩一名 `manage` 的团队里，撤掉他的 `manage`、把他移出（权限给空）与他自己退出都报 `state`，成员行不变。
- AC#3 ✅：邀请 x：y 接受报 `forbidden`；x 的邮箱改成未验证后接受报 `forbidden`、预览为空；恢复验证后预览仍是可加入（邀请没被消耗）；x 接受后成为成员（授权快照里出现 `team:<团队>` 的 read + edit），重复接受返回同一结果；用过的链接别人再用被拒；表里没有原始令牌。邀请的并发接受、撤回、拒绝、过期与邀请人失权另在 US-915 的模板验收里逐条覆盖。
- AC#4 ✅：重发后版本号加一、令牌换新；旧链接接受报 `forbidden`，新链接可用；带过期版本号的重发报 `conflict`（经 PostgREST）。
- AC#5 ✅：两层。频道一层：成员加入团队频道后被移出，撤权事件（只含修订号与他的标识）到达他的客户端，`TeamChannel` 标记 `revoked` 并回调，随后读 `rx_caller_grants()` 不再含 `team:<团队>`，同一事务里的 `changed` 通知也到达。AiaoRx 一层：一个真实的 AiaoRx（本地 PGlite、远端 Supabase 适配器只接身份与授权、实体按 `team:` 作用域判定写权限）装上 `aiaoRxPluginTeam`，经插件打开的频道收到点名自己的撤权事件，插件调 `rx.grants.refresh()`：降权（去掉 edit）之后快照里该作用域只剩 read、本机写被拒；再移出之后快照不再含该作用域。单测另覆盖插件只在点名本会话成员时重读、重读失败只记日志、断开连接时离开打开的频道（只离开、不结束：状态流照常，重新连接后再加入的，下一次断开照样离开；应用自己结束的频道插件不再持有），结束（`dispose()`）之后的频道 `join()` 报错，不打开状态流照不到的订阅。
- AC#6 ✅：两个成员加入同一团队频道，一个上报正在看的记录，另一个的在线列表里出现他与这条记录；他离开频道后立即消失。网络中断（没有 FIN）：经本机转发连栈，切断时只丢客户端一侧、服务端一侧的连接留着不关，Realtime 在空闲超时后移除他的在线状态，本机实测约 60 秒（与 ADMIN-US-219 的约 59 秒同一量级），用例等待上限 150 秒。
- AC#7 ✅：非成员加入团队频道，状态为 `denied`（`realtime.messages` 上的频道策略按授权快照判定）；已被移出的成员与邮箱未验证的成员同样被拒。广播只由服务端写入：登录用户调 `rx_team_broadcast()` 报 42501；service_role 发带业务内容的载荷报 `invalid`，合规的载荷可发。
- 三框架：`useTeamChannel(channel)` 三端各四条同名用例（挂载当场是当前快照、在线成员 / 变更通知 / 撤权事件随状态流更新、卸载后退订、频道已结束时挂载交出最后的快照而不报错）；Angular 返回 `Signal`、Vue 返回 `ComputedRef`、React 返回渲染快照，字段名一致。
- 范围里没有落 AC 的一项「`rx_caller_grants()` / `rx_caller_scopes()` 从参考成员表派生，替换演示里的覆盖」（owner 定：参考 SQL 的作用域前缀可配，演示按 `tenant:` 生成）：
  - 模板：`@aiao/supabase-sql` 新增成员命令模板 `membersSql`（`templates/members.sql`：列成员、改权限（给空即移出）、退出），规则就是本包 `sql/04-members.sql` 的那一组；作用域键前缀随 `scope` 参数，与授权快照模板同一个写法（`'team:{team_id}'` / `'tenant:{tenant_id}'`）。本包传 `team:`，`02`、`03` 的生成物不变（`pnpm nx run rx-plugin-team:generate-sql --check` 与 `rx-plugin-team:test` 通过）；Admin 的四份生成物也不变（`admin-collaboration` 的 `sql-templates.spec.ts` 通过）。单测 `packages/supabase-sql/src/templates.spec.ts` 的 `membersSql` 一组（先红后绿）；`pnpm nx run supabase-sql:test-postgres` 两组参数各加一组成员命令用例（授予不超出授予者、不能调整权限更多的成员、代次与 `conflict`、有效成员必须有 read、核与不核邮箱、列成员与非成员空结果、最后一名 manage 撤不掉 / 移不出 / 退不出、退出即停用、停用的重新加回与移出、执行权；第二组换函数名、锁的分区表键列另起名、不核邮箱），全部通过。
  - 演示：`catalog-demo.sql` 的成员表 `demo_tenant_members`、`rx_caller_grants()` / `rx_caller_scopes()` 与成员命令改为文件里的生成区，由 `apps/dev-rx-supabase/scripts/generate-sql.mjs` 按 `tenant:` 渲染（`pnpm nx run dev-rx-supabase:generate-sql`，单测 `src/app/catalog/catalog-demo-sql.spec.ts` 核对生成区与参数一致、手写部分不再定义成员表与这两个函数）；手写的成员表与授权覆盖、`demo_assert_keeps_manager` 与初始管理员触发器删掉。成员表不授给客户端，与参考实现同一个口径。参考实现没有的演示入口是薄包装：新增 `demo_join_tenant`（自助加入只得 read、演示账号按登记授予管理员、退出过的重新启用），`demo_set_member_permissions` / `demo_leave_tenant` / `demo_tenant_member_list` 签名不变，改调生成的成员命令，错误码换回原来的中文提示与 SQLSTATE。US-234 时的旧成员表第一次重新加载时迁到新形状：本机栈上先装旧文件、写三条旧成员关系，再加载新文件两遍（一遍逐条、一遍单事务），成员关系、权限（按词表排序）与加入顺序原样搬过去，旧表与旧函数删掉，客户端角色对成员表没有任何权限。
  - 可见行为不变：自助加入任意租户（员工只有 read）、演示账号首次加入默认租户是管理员、「管理员 / 员工」两档切换、最后一个管理员撤不掉也退不出（提示原文不变）、匿名用户能加入也能被升为管理员（演示的授权快照与成员命令都不核邮箱）、成员列表只对管理员开放且匿名用户没有邮箱。参考实现多出的两条规则（不能授予自己没有的权限、不能调整权限比自己多的成员）在演示里碰不到：演示的管理员都是 read + edit + manage，界面只给两档。依据：适配器真栈用例 `tenant-member-permissions`（US-234 AC#2～#9、#18、#19）、`caller-grants-source`、`change-history`、`catalog-local-writes` 照常通过（自助加入改走 `demo_join_tenant`，service_role 直写的成员行补上 `active`、`generation`，AC#7 另验重复加入报 23505），迁移之后再跑一遍同样通过。
  - 客户端：`joinTenant` 改调 `demo_join_tenant`（单测 `catalog-remote.spec.ts`），其余入口不变；演示 e2e 的选择器不用改。
  - 复验：`pnpm nx run rx-adapter-supabase:test-env` 后 `pnpm nx run rx-adapter-supabase:sql-security-regressions` 全过；`pnpm nx run rx-adapter-supabase:test` 全量跑里唯一失败的是 `catalog-local-writes` 的 AC#7（本机写与远端写按编辑时刻 LWW，满载时浏览器与数据库容器的时钟先后颠倒，与成员无关），单独或与成员用例一起重跑都过；`dev-rx-supabase` 单测；Admin 的 `install.integration.spec.ts`（在回滚的事务里执行演示 SQL）通过；`rx-plugin-team:test-stack`。演示 e2e（`apps/dev-rx-supabase-e2e`）由 PR #12 的 CI 验证。

## 技术笔记

- 网络中断（没有 FIN）时，在线成员由 Realtime 空闲超时移除；Admin 本机实测约 59 秒（ADMIN-US-219），AC#6 的「超时」按这一量级定。
- `rx:changes` 未分区主题对全部 authenticated 开放的收口不在本故事；若决定按分区收口，可以复用本故事的频道授权写法。
- 成员表与授权函数、邀请的参考 SQL 用 [US-915](../future/US-915-supabase-sql-templates-package.md) 的授权快照模板与邀请模板生成（批次 23 里它排在本故事之前），不另写一份。

- 包名与形态：按 epic-017 决策 2 建一个新插件包 `rx-plugin-team` 加三端绑定 `rx-plugin-team-{angular,react,vue}`（包名在 US-321 开工时定，本故事先用这个名字建成员与实时所需的部分）。主入口是客户端：`TeamMembersClient`（成员与邀请命令）、`TeamChannel`（框架无关的订阅接口，`state$` 由 BehaviorSubject 支撑）与插件；`./server` 零依赖，只有 `teamMigrationFiles` 与 `teamEventStatement`，前端产物不引入。US-321 / US-322 的领域引擎与命令入口以后放进 `./server`
- 成员命令落在参考 SQL（定义者函数 + PostgREST RPC），不在 TypeScript 引擎：本故事交付的是「成员与邀请的参考 SQL」，规则与 Admin 引擎（`membership.ts`）的现行口径一致；US-322 的引擎需要与审核、合并同一把锁裁决成员变动时（本故事 Out of Scope 的锁顺序整合），再决定由引擎调这些函数还是在引擎里实现同一组规则
- 参考 SQL 的命名：私有 schema `rx_team`（成员表、团队表、邀请表，客户端没有任何权限），public 下的 `rx_caller_grants()`、`rx_caller_scopes()`、`rx_team_*()`。作用域键 `team:<团队>`，频道名 `rx:team:<团队>`——去掉 `rx:` 前缀就是作用域键，频道策略直接按授权快照判定，三处同口径；`rx:` 前缀下与日志同步的 `rx:changes` 频道不冲突
- 规则取 Admin 现行版本，两处按本故事改：「不能撤掉最后一个」按 `manage` 判（故事原文；Admin 按六项俱全的成员判）；邀请的权限是邀请人权限的任意子集（含 read），不限五个预设角色（平台没有角色预设）。授予不能超出授予者自己的权限、不能调整权限比自己多的成员、有效成员必须有 read、改权限带预期代次，与 Admin 相同
- 撤权广播由成员表上的触发器发：任何路径（成员命令、接受邀请、部署方直接改表）改了成员行，团队修订号加一、同一个事务里发 `changed`（`kinds: ['members']`、成员标识）；原来可读的成员少了任何一项权限（含移出、退出）另发 `revoked`。服务端自己的业务事件经 `rx_team_broadcast()`（只授给 service_role），载荷只能有 `revision`、`kinds`、`ids`、`userIds`
- 错误码：版本或代次过期（`conflict`）用 SQLSTATE `P0001`，不用 `40001`——后者是序列化失败，经 PostgREST 调用时约一分钟后才以别的错误返回，客户端拿不到 `conflict`（序列化失败按可重试处理）。同一处修正落在 `@aiao/supabase-sql` 的邀请模板（命令部分，Admin 不取这一部分，生成物不变）
- 在线状态：会话标识是 Presence 的键，载荷只有成员标识与正在看的记录；每次（重新）订阅成功后重新上报，位置不变不重复上报。网络中断时由 Realtime 的空闲超时移除（本机约 60 秒），AC#6 的「超时」按这一量级
- 演示换成生成物（owner 定：参考 SQL 的作用域前缀可配）：作用域键前缀不另设参数——授权快照模板原来就收作用域键模式 `scope`（花括号是分区列，前缀是模式里的文本段），新的成员命令模板收同一个参数，参考实现传 `team:{team_id}`、演示传 `tenant:{tenant_id}`。演示的成员表放在 `public`（只为 service_role 的测试与运维经 REST 准备成员，`anon` / `authenticated` 没有任何权限），生成的成员命令放在私有 schema `demo_private`（客户端没有 USAGE、PostgREST 不暴露），只经 public 下的演示入口调用。授权快照与成员命令都不核邮箱（`verifiedEmail: false`）：演示的匿名用户也能加入租户、被升为管理员，原来就是这样。演示入口对参考实现的差异只在入口层补：界面不带代次，包装锁住租户行后读目标当前的代次交给命令；演示的成员一直有 read，权限不含 read 在包装里就拒绝（移出只经退出）；退出由删行改为参考实现的停用，再加入是重新启用（代次加一）；成员列表的返回列去掉 `"createdAt"`（成员表按加入顺序编号，不记加入时间，界面没用到它）。生成区写在 `catalog-demo.sql` 里而不是另起一个文件：初始化链（`docker/init-db.sh`、CI 的 supabase action、Admin 的安装集核对、README 的手动重载）都只加载这一个文件，旧表的迁移也要排在生成的建表语句之前
- 团队行的锁（随 US-322 的锁顺序整合定）：成员命令（`04-members.sql`）与邀请命令（`03-invitations.sql`，邀请模板生成）锁团队行用 `FOR NO KEY UPDATE`，命令之间照样按同一把锁串行；不用 `FOR UPDATE`，因为别的表（邀请表、US-321 的提交表、US-322 的工作台表）的外键引用团队行，外键检查取的 `KEY SHARE` 与 `FOR UPDATE` 冲突，持着成员行去写提交的上传会与改权限、退出、接受邀请互相等待成死锁。`@aiao/supabase-sql` 的成员命令模板与邀请模板同步改（分区行一样 `FOR NO KEY UPDATE`），`04` 与成员命令模板保持同一写法；演示 `catalog-demo.sql` 的生成区随之重新生成，Admin 只取邀请模板的状态约束与预览两部分，生成物不变（`admin-collaboration:sql-templates-parity` 逐项相同）。
- 本包的 `04-members.sql` 暂不改成成员命令模板的生成物：规则逐条相同（模板由它泛化而来，`test-postgres` 与本包 `test-stack` 各验一遍），但生成会换掉注释与错误细节的文本（`TeamCommandError` 的消息带细节），而 US-322 要按锁顺序整合成员命令（本故事 Out of Scope）；等它定了再一并生成，免得两边同时改这份文件
- **后续（ADMIN-US-290 构建计划 M10，纯增量，不另立故事）**：`TeamCommandError` 加两项只读字段——`status`（这次调用的 HTTP 状态，0 表示没有收到响应、不知道服务端有没有执行）与 `sqlState`（PostgREST 错误体的 `code`，例如函数没有执行权的 `42501`、语句超时的 `57014`；错误体里没有时为空串）。调用方据此分清「一定没有执行」与「结果不确定」，不必从消息文字里猜；错误码、说明与规则都不变（`src/__tests__/members.spec.ts`）。Admin 的客户端按它们分类（ADMIN-US-290 阶段 M 的 `client/member-errors.ts`）。

## 实现文件

- `packages/rx-plugin-team/` — 新插件包：客户端（`src/channel.ts`、`src/members.ts`、`src/plugin.ts`）、`./server`（`src/server.ts`）、参考 SQL（`sql/`，`02`、`03` 由 `scripts/generate-sql.mjs` 从模板生成）、一次性栈验收（`scripts/stack.mjs`、`src/__tests__/stack/`）
- `packages/rx-plugin-team-angular/`、`packages/rx-plugin-team-react/`、`packages/rx-plugin-team-vue/` — 三端绑定 `useTeamChannel`
- `packages/supabase-sql/templates/invitations.sql` — 版本过期改用 `P0001`
- `packages/supabase-sql/templates/members.sql`、`src/members.ts` — 成员命令模板 `membersSql`（作用域键前缀随 `scope`），验收用例在 `scripts/acceptance.mjs`
- `apps/dev-rx-supabase/supabase/catalog-demo.sql`、`scripts/generate-sql.mjs` — 演示的成员表、授权快照与成员命令改为按 `tenant:` 生成，演示入口改为薄包装，旧成员表迁移；`src/app/catalog/catalog-remote.ts` 的自助加入改调 `demo_join_tenant`
- `website/docs/adapters/supabase.md`（及英文版）— 成员权限一节指向参考实现

## References

- [US-234 Supabase 租户内成员权限](US-234-supabase-tenant-member-permissions.md)
- [Admin 协作契约 C01](../../../rx-admin-template/requirements/collaboration-contract.md)
- [ADMIN-US-219 协作读取、实时与身份校验改用 Supabase 原生能力](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-219-supabase-native-read-realtime.md)
