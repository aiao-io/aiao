---
id: ADMIN-US-224
title: 团队库接入标准 Supabase 适配器：身份核对、成员授权快照与按权限显隐
status: Done
priority: Medium
epic: ADMIN-EPIC-005
created: 2026-11-28
updated: 2026-11-30
tags: [admin, permission, supabase, rxdb-model, collaboration]
dependsOn: [ADMIN-US-203, ADMIN-US-221, ADMIN-US-222]
capabilities: [rxdb:US-029, rxdb:US-039, rxdb:US-238]
---

# 用户故事：团队库接入标准 Supabase 适配器

## 作为/我想要/以便

**作为** 团队成员（编辑者、审核者、只读成员）
**我想要** 团队任务里的实体列表与表单按我在该团队的权限显隐新增、编辑与删除，断网重开后仍按上次在线取到的权限
**以便** 界面与服务端用同一份授权（[ADMIN-US-203](ADMIN-US-203-permission-server-isolation.md)「UI 的可见性和服务端授权使用同一权限结果」），且这份授权走平台标准，而不是协作包自己拼

## 背景

- 平台标准：`rxdb_caller_grants()` → 适配器 `callerGrants()` → `rxdb.grants`（存进本地库、离线沿用）→ `deriveRowCapabilities` 等 → 三端 `EntityList` 随 `snapshot$` 重算（平台 US-029；六项权限沿用 Admin 的定义）。团队库整库属于一个团队，需要平台 US-039 的库级作用域；团队库不走日志同步，需要平台 US-238 的「只接身份与授权」。
- 服务端：成员权限在 `admin_private.memberships`（六项权限、`can_read` 生成列），由领域引擎的 `authorize()` 裁决（协作包 `server/access.ts`）。方向见 [D-11](../../decisions.md#d-11supabase-接入走平台标准层) 第 1 条。

## 范围边界

### In Scope

- 产品迁移新增 `public.rxdb_caller_grants()`：按当前会话返回调用者在各团队应用作用域上的权限（作用域键的口径随平台 US-039 定，如 `team:<teamId>:app:<appId>`），与引擎 `authorize()` 读同一份成员数据（启用、已验证、权限）；按平台 US-238 的最小安装集部署，不引入日志同步表与直写 RPC。
- 团队库以会话层的同一个客户端连接 `RxDBAdapterSupabase`（只接身份与授权），开启库级作用域；团队实体的增删改声明所需权限 `edit`。
- 三端团队任务编辑的 `EntityList` 随授权快照显隐：没有 `edit` 时新增入口隐藏、行只读、删除入口消失；降权后不刷新页面即生效，随后按现行规则锁定任务（打开或保留任务要求有 `edit`，失去它即锁定团队上下文；降权但仍有查看权时留在空间、不锁定，由 [ADMIN-US-233](ADMIN-US-233-permission-change-feedback.md) AC#1 修订）。
- 本地判定只是快速失败：服务端校验与锁定规则不变。

### Out of Scope

- 非作者以只读方式打开别人的任务分支（今天打开任务要求是作者），另起故事评估。
- PR 面板里审核、合并、评论权限的界面判定改读快照（评估结论见技术笔记：不改）。
- 把成员管理搬出领域引擎（锁顺序见 [D-09](../../decisions.md#d-09协作后端收敛方向) 第 2 条）。

## 验收标准

| #   | 前置条件                                         | 操作                   | 预期结果                                                                                        | 状态 |
| --- | ------------------------------------------------ | ---------------------- | ----------------------------------------------------------------------------------------------- | ---- |
| 1   | 编辑者打开自己的任务                             | 增删改记录             | 入口可用，写入照常进入任务工作树                                                                | ✅   |
| 2   | 编辑者在任务打开期间被降为只读                   | 观察实体列表与表单     | 不刷新页面：新增隐藏、行只读、删除消失；随后任务按现有规则锁定                                  | ✅   |
| 3   | 从未在线取到快照（首次就离线冷启动）             | 打开任务               | 写入口全关，原因是「授权未知」；与 C01 的冷启动规则一致                                         | ✅   |
| 4   | 在线取到过快照之后断网重开                       | 打开已解锁的任务       | 沿用上次的快照，显隐与断网前一致                                                                | ✅   |
| 5   | 没有 `edit` 的成员绕过界面，经公开写入口写团队库 | 写入                   | 本地抛 `PermissionDeniedError`，不进工作树；服务端规则不变                                      | ✅   |
| 6   | 团队的 Supabase 项目只部署产品迁移               | 连接团队库             | 只调用 `rxdb_caller_grants()`；没有变更频道订阅与日志表自检，也没有 `rxdb_mutations` 等直写入口 | ✅   |
| 7   | `rxdb_caller_grants()` 与引擎 `authorize()`      | 对六项权限矩阵逐项比对 | 两者结论一致                                                                                    | ✅   |
| 8   | 三端                                             | 跑同一组 e2e           | 结果一致                                                                                        | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- 实现：产品迁移 [`202611290001_rxdb_caller_grants.sql`](../../../supabase/migrations/202611290001_rxdb_caller_grants.sql) 定义 `public.rxdb_caller_grants()`：作用域键 `team:<团队 ID>:app:<应用 ID>`（协作包 `teamAccessScope()`），成员启用、带 `read`（`can_read`）、邮箱已验证才交出这一行，权限原样交出，只授给 `authenticated`。协作包 [`team-database.ts`](../../../packages/collaboration/src/client/team-database.ts) 的 `teamDatabaseOptions()` 生成团队库配置（库级作用域、克隆实体取 `access: { scope: 'database' }` 且增删改要 `edit`、实体经 `syncOverrides` 显式只存本地、远端是授权来源），三端工厂 `apps/{react,angular,vue}/src/app/rxdb/team-database.ts` 改用它；`openTeamDatabase()` 校验工厂交回的库合约定，以全局会话的同一个客户端登记 `RxDBAdapterSupabase`，身份经过联网确认时连上它，`TeamDatabase.permits()` / `refreshGrants()` 读与重读快照。控制器在成员有变化的通知与整页重读之后先重读快照、再检查编辑权限；`controller.permits()` 在当前团队的团队库已打开时读快照，否则按在线读到的成员列表，协作界面的「我的任务」、无任务提示、建 PR 与从历史版本恢复改用它（`controller.spec.ts`「界面判定：当前团队的团队库已打开时读它的快照（离线一致），否则按在线读到的成员列表」；这一项不单列 AC，由 [ADMIN-US-242](ADMIN-US-242-role-based-visibility.md) 的功能权限表接替并验收）。平台为此给 `cloneEntityClasses()` 加了 `access` / `permissions` 选项，US-238 的只接身份与授权实例对 `branchExists()` 不发请求、答 `false`（见技术笔记）。
- AC#1：协作 e2e [`collaboration.spec.ts`](../../../packages/collaboration/e2e/collaboration.spec.ts)「团队库经标准适配器读授权快照……（AC#1、AC#2、AC#6）」：成员被授予 `edit` 后建任务，实体列表没有「授权未知」的提示，经「+ 新增」录入的记录进入任务工作树（已保存未提交 1 项），行可编辑、删除入口在；协作包单测 [`team-database.spec.ts`](../../../packages/collaboration/src/client/team-database.spec.ts)「AC#1 有 edit」：门面写入与按记录写入（本机数据导入用）都进入工作树。
- AC#2：同一 e2e 用例：管理员把成员降为只读，成员页面不刷新即提示「任务编辑权限已撤销」、编辑界面与「+ 新增」一并消失，降权之后又调过授权函数。快照先于锁定：[`controller.spec.ts`](../../../packages/collaboration/src/client/controller.spec.ts)「AC#2 任务打开期间被降为只读」断言锁定那一刻团队库的快照已没有 `edit`；`team-database.spec.ts`「AC#2」断言 `refreshGrants()` 之后快照流依次发出可写、只读，写入被拒。只读状态与锁定在同一次通知处理里先后发生，界面上来不及显示只读就进入锁定，e2e 断言的是锁定之后的终态；三端 `EntityList` 随 `snapshot$` 即时显隐由平台 US-039 的组件用例覆盖。所以前半句「新增隐藏、行只读、删除消失」在 Admin 三端浏览器里没有可观察的中间状态，它的证据是平台 US-039 的组件用例与上述顺序单测，不是三端浏览器用例；降权后留在空间、入口随快照收起在产品里可观察，由 [ADMIN-US-233](ADMIN-US-233-permission-change-feedback.md) AC#1 验收。
- AC#3：e2e「授权快照还没取到时写入口全关……（AC#3、AC#4）」：授权函数的请求在浏览器网络层被挡下时团队库照常打开，实体列表提示「还没取到授权：暂时不能新增、编辑或删除」、没有「+ 新增」；从没取到过快照就离线冷启动打开这个任务，提示与入口照旧；联网之后不刷新页面，补齐团队状态时团队库连上授权来源，提示消失、入口放开。单测「AC#3 从未在线取到快照」：一个请求都不发，快照未知，写入以 `grants-unknown` 被拒。
- AC#4：同一 e2e 用例：在线取到快照、录入一条之后断网冷启动，没有提示、「+ 新增」在，离线照常录入；单测「AC#4 在线取到过快照之后断网重开」：离线重开不发请求、沿用上次的快照，联网后第一次刷新先连上授权来源，降权随之生效。
- AC#5：单测「AC#5 没有 edit 的成员绕过界面写」：只有 `read`、`comment`、`review` 的成员经门面 `Repository.create()` 与按记录写入写团队库，都在本地抛 `PermissionDeniedError`（`missing-permission`），工作树没有条目，被拒的写不发请求；服务端的 `authorize()` 与上传校验不变。页面里没有交出团队库实例的测试口子，所以这条在协作包单测里对真实的 RxDB（PGlite）与 working-tree 验证，e2e 验证的是界面上没有写入口。
- AC#6：`rxdb-admin-template-fullstack-e2e:e2e` 每次跑在只装产品迁移的一次性 Supabase 栈上（[`e2e-own-stack.sh`](../../../packages/collaboration/scripts/e2e-own-stack.sh)，跑完核对 `public` 里 RxDB 的对象只有 `rxdb_caller_grants`、没有 `rxdb_` 表）。e2e「…（AC#1、AC#2、AC#6）」记下成员页面打到这个项目上的全部 RxDB 接口：只有 `rpc/rxdb_caller_grants`，没有 RxDB 变更频道的订阅帧；同一个栈上 `rpc/rxdb_mutations` 是 PGRST202、`rxdb_change` 是 PGRST205（根本不存在）。单测「AC#6 在线打开」：桩客户端只记到 `rpc:rxdb_caller_grants`，没有表访问与频道，快照来源 `remote`。
- AC#7：集成用例 [`caller-grants.integration.spec.ts`](../../../packages/collaboration/src/server/caller-grants.integration.spec.ts)（临时 PostgreSQL）：八个人（管理员、编辑者、审核者、只读者、被撤的、只有 `edit` 没有 `read` 的、邮箱未验证的、非成员）× 两个团队应用 × 六项权限逐项比对，`rxdb_caller_grants()` 交出的权限里有它 ⇔ `authorize()` 放行，没有不一致，放行 19 项；只交出调用者自己的成员行，anon 调用被拒。
- AC#8：三端跑同一组协作 e2e，结果一致；三端工厂单测 `apps/{react,angular,vue}/src/app/rxdb/team-database.spec.ts` 同一组断言（库级作用域、克隆的规则、原类不受影响、实体只存本地、远端是授权来源）。

复验：`pnpm nx run admin-collaboration:test`、`pnpm nx run admin-collaboration:test-integration`、`pnpm nx run rxdb-admin-template-fullstack-e2e:e2e` 与三端 `pnpm nx run-many -t test -p rxdb-admin-template-react rxdb-admin-template-angular rxdb-admin-template-vue`。

接替注记（去向与证据入口以[旧 AC 连续性对照表](../../ac-continuity.md#admin-us-224-团队库接入标准-supabase-适配器身份核对成员授权快照与按权限显隐)为准）：AC#6 只被接替一部分（对照表记为保留）：前置「只部署产品迁移」与预期里「也没有 `rxdb_mutations` 等直写入口」由 [ADMIN-US-281](ADMIN-US-281-mixed-install-set.md) 改写——一个部署只有一种安装集，含平台的日志 SQL；「连接团队库只调用 `rxdb_caller_grants()`，没有变更频道订阅与日志表自检」不变，由 ADMIN-US-281 AC#7 承接。

## 技术笔记

- 团队库在打开任务时才懒加载；授权快照随团队库存取，所以只有团队库打开之后才有离线可用的权限。团队列表等页面继续在线读成员列表，不为它们另存一份。
- 连接适配器多了一条连接路径：断网、令牌过期时 `callerGrants()` 失败按平台 US-029「连接时离线沿用快照」处理，不能挡住 C01 的离线热续作。
- 规则不写在应用的实体装饰器上：本机工作台注册的是同一组原类，它没有授权来源，写在原类上它就一行都写不了。团队库用 `cloneEntityClasses()` 的新选项 `access` / `permissions`（平台核心，按操作覆盖源类）给克隆体换上库级作用域与 `edit` 规则，三端工厂经 `teamDatabaseOptions()` 拿到同一份配置。
- 只在身份经过联网确认（`AuthSession.online`）时连授权来源：离线冷启动沿用的会话令牌可能已过期，supabase-js 那时交出的是公开 key，核对出来的身份是匿名，对不上库绑定的身份。离线打开的团队库在联网后的第一次刷新（会话重新确认、补齐团队状态）时先连上它。连接时与刷新时连不上都沿用库里的快照；授权函数没部署、身份不对按配置错误让打开失败。
- 实体必须显式只存本地：继承库级「`SyncType.None` + 两端」会被判成全量同步（导入远端提交拒绝写走通用同步的实体，适配器也会按日志同步连接），所以 `teamDatabaseOptions()` 给每个克隆一条 `syncOverrides`，`openTeamDatabase()` 逐个核对。
- Out of Scope 里「PR 面板的审核、合并、评论判定改读快照」评估结论：不改。PR 面板不需要打开团队库（团队库按任务懒加载），改读快照只会让同一个面板在开没开任务时口径不同；这些判定照旧按在线读到的成员列表，服务端照旧裁决。成员与权限分区同理。
- history 插件本地建分支之前会问远端有没有同名分支；只接身份与授权的适配器实例从不把分支登记到远端，所以它的 `branchExists()` 不发请求、答 `false`，见平台 US-238 的技术笔记。
- 协作 e2e 跑在一次性栈上（[D-11](../../decisions.md#d-11supabase-接入走平台标准层) 第 5 条）：产品迁移的 `rxdb_caller_grants()` 与共享测试栈上平台演示的覆盖同名，在共享栈上跑会换掉平台租户用例依赖的那份。
- e2e 里挡授权请求不能用 Playwright 的 `route`：页面由离线外壳的 Service Worker 控制，它不接手的 POST 回落到网络，页面级与上下文级的 route 都拦不到这种回落。用例改用 CDP 的 `Network.setBlockedURLs`（渲染进程发请求之前挡下），并且离线刷新之前先断开那个 CDP 会话：它的网络代理还在时，离线刷新之后页面读到的 `navigator.onLine` 不是离线。

## 实现文件

- `rxdb-admin-template/supabase/migrations/202611290001_rxdb_caller_grants.sql`（登记在 `deploy/migrations.json`）— `public.rxdb_caller_grants()`
- `rxdb-admin-template/packages/collaboration/src/model.ts` — `teamAccessScope()`
- `rxdb-admin-template/packages/collaboration/src/client/team-database.ts` — `teamDatabaseOptions()`、`TEAM_GRANTS_ADAPTER`、`openTeamDatabase()` 的约定核对与授权来源、`TeamDatabase.permits()` / `refreshGrants()`
- `rxdb-admin-template/packages/collaboration/src/client/controller.ts` — 成员变化与整页重读时先重读快照；`permits()`
- `rxdb-admin-template/packages/collaboration/src/client/{mount,workspace-view,history-view}.ts` — 界面判定改读 `controller.permits()`
- `rxdb-admin-template/apps/{react,angular,vue}/src/app/rxdb/team-database.ts` — 三端工厂改用 `teamDatabaseOptions()`；编辑界面（`pages/team-editor.*`）不改，`EntityList` 随团队库的快照显隐
- `rxdb-admin-template/packages/collaboration/scripts/e2e-own-stack.sh`、`project.json` 的 `e2e` — 一次性栈
- 平台：`packages/rxdb/src/entity/clone-entity-classes.ts`（`access` / `permissions` 选项）、`packages/rxdb-adapter-supabase/src/RxDBAdapterSupabase.ts`（`branchExists()`）

## References

- [平台 US-029 按作用域的成员写权限](../../../../requirements/stories/core/US-029-rbac-owner-role-permission.md)
- [平台 US-039 整库一个作用域](../../../../requirements/stories/core/US-039-instance-access-scope.md)
- [平台 US-238 Supabase 适配器只接身份与授权](../../../../requirements/stories/adapter/US-238-supabase-adapter-identity-grants-only.md)
- [Supabase 接入标准化计划](../../plans/supabase-standardization-tasks.md)
