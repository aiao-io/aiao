---
id: ADMIN-US-290
title: 协作包改用平台的团队协作能力：删掉上移的引擎、命令入口与迁移
status: In Progress
priority: High
epic: ADMIN-EPIC-004
created: 2026-12-19
updated: 2026-12-19
tags: [admin, collaboration, supabase, platform, deployment, three-framework]
dependsOn: [ADMIN-US-246, ADMIN-US-275, ADMIN-US-281]
capabilities:
  [
    rx:US-239,
    rx:US-321,
    rx:US-322,
    rx:US-915,
    rx:US-334,
    rx:US-335,
    rx:US-336,
    rx:US-337,
    rx:US-338,
    rx:US-339,
    rx:US-340,
    rx:US-341,
    rx:US-342,
    rx:US-343
  ]
---

# 用户故事：协作包改用平台的团队协作能力

## 作为/我想要/以便

**作为** 维护 Admin 模板的开发者与部署方
**我想要** 成员与邀请、提交交换、数据 PR（候选、审核、合并）、工作台的规则与 schema 都由 `@aiao/rx-plugin-team` 承担，协作包只保留分支登记、转交、接替记录、讨论、通知、配额、审计、目录与订单这些产品扩展
**以便** 仅经 PR 的团队数据在仓库里只有一份实现，Admin 下一版规则不再加厚产品私有服务端（[D-41](../../decisions.md#d-41协作服务端迁到平台)），三端行为与契约 C01～C14 不倒退

## 背景

- 来源：[D-41](../../decisions.md#d-41协作服务端迁到平台) 第 2 项（平台交付之后另立 Admin 故事迁移）与 [D-42](../../decisions.md#d-42协作服务端迁到平台的做法)（迁移的做法，九项）。归属 [ADMIN-EPIC-004](../../epics/ADMIN-EPIC-004.md)，排在根 [roadmap 批次 23](../../../../requirements/roadmap.md#批次-23supabase-适配器与-admin-协作包) 主线第 5 步。
- 平台的 [US-239](../../../../requirements/stories/adapter/US-239-supabase-team-membership-realtime.md)、[US-321](../../../../requirements/stories/collaboration/US-321-supabase-commit-exchange.md)、[US-322](../../../../requirements/stories/collaboration/US-322-pr-only-write-mode.md) 交付的是契约 C01～C06 那一部分；C07～C14 的规则 US-322 明确留给这一步（它的「已知边界与遗留风险」：迁移时按契约的生效版本补齐）。
- 协作包的命令入口收 35 种命令（`server/input.ts` 的 `parseCommand`）：成员与邀请、schema、上传、PR 生命周期与三种组合命令共 19 种归平台；分支登记、转交、讨论与通知共 16 种是产品功能，留作扩展。两部分共用一次工作区加载、一套锁、一种合并形状与互有外键的表，所以平台先补 10 处缺口（根 [US-334](../../../../requirements/stories/collaboration/US-334-team-server-extension-seam.md)～[US-343](../../../../requirements/stories/collaboration/US-343-team-realtime-upload-broadcast-presence.md)），协作包才能删掉引擎。

## 范围边界

### In Scope

- 安装集加入平台团队 SQL `01`～`07`，`rx_caller_grants()` 由 Admin 独占，同时给出 `team:<团队>` 与 `team:<团队>:app:<应用>`
- 成员与邀请改走平台 SQL；Admin 的审计与通知由 `rx_team.members` / `invitations` 上的触发器写
- 共享数据、提交、引用、PR、候选、审核与工作台存进 `rx_team`；19 种上移命令由平台引擎执行，Admin 规则经平台扩展点在同一事务里生效
- 客户端改用 `TeamCommitClient`、`TeamPullClient`、`TeamMembersClient` 与 `TeamChannel`；删掉上移的服务端模块、读取视图与迁移
- 本地预演栈从零重建验证（D-12、D-39）

### Out of Scope

- 平台侧的扩展点与通用规则：根 epic-017 下的 US-334～US-343，是本故事阶段 A～E2 的前置（见下文「交付阶段」）
- 分支登记、转交、接替、讨论线程、通知、配额、审计归档、目录、订单与购物车的规则本身：不变，只改外键与读取来源
- 旧数据迁移：产品没有存量部署（D-31），预演栈从零重建，浏览器本机团队库换新的基础库名、旧库放弃（D-42 第 4 项）
- 上传过渡阶段（上传先经平台引擎、数据仍存 Admin 的表）：不做（D-42 第 9 项）

## 交付阶段

| 阶段 | 范围                                                                 | 前置                              | 承诺 | 状态 |
| ---- | -------------------------------------------------------------------- | --------------------------------- | ---- | ---- |
| A    | 安装集与授权来源：团队 SQL 并装，Admin 独占授权函数，行为不变        | 平台 US-335                       | 当前 | ⚠️   |
| M    | 成员与邀请改走平台 SQL                                               | A、平台 US-341                    | 当前 | ⬜   |
| C    | 存储切到 `rx_team`，上移命令经平台引擎（命令入口与读取视图形状不变） | M、平台 US-334、US-336～US-340    | 当前 | ⬜   |
| E1   | 实时改用 `TeamChannel`                                               | C、平台 US-343                    | 当前 | ⬜   |
| E2   | 客户端改用平台客户端，删上移的命令入口与读取视图                     | E1、平台 US-338（客户端）、US-342 | 当前 | ⬜   |
| F    | 收尾：删残留、文档、协作契约改指平台、根 roadmap 第 5 步关闭         | E2                                | 当前 | ⬜   |

每个阶段单独合入，合入时协作包的单测、PostgreSQL 集成用例、Deno 入口用例与三端全栈 e2e（含 `-en`）都要通过；阶段 C 合入之前全栈 e2e 不改断言，作为引擎等价的回归基线。

## 验收标准

| #   | 前置条件                                 | 操作                                                                                                                                   | 预期结果                                                                                                                                                                                                                         | 状态 |
| --- | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 阶段 A；预演栈 `local-down -- --volumes` | `deploy-local` 之后跑 `verify-install`、`migration-check`                                                                              | 安装顺序是平台日志同步 SQL → 平台团队 SQL `01`～`07`（逐个文件，各自的事务）→ Admin 迁移；两次安装字节一致；安装基线含 `rx_team` 模式、`rx_team_*` 函数与 `rx_team_commands` 角色                                                | ✅   |
| 2   | 阶段 A；一个 Admin 成员                  | 调 `rx_caller_grants()`；重跑平台团队 SQL 再重跑安装                                                                                   | 同时含 `team:<团队>` 与 `team:<团队>:app:<应用>`；订单与购物车的 RLS、`rx_team_refs` 都可读；篡改演练之后恢复为 Admin 的版本，升级过程中订单 RLS 没有拒绝窗口                                                                    | ✅   |
| 3   | 阶段 M；三端，有 manage 的成员           | 邀请、撤销邀请、接受、拒绝、调权限、离开                                                                                               | 都经 `rx_team_*` 的 RPC；最后一个持六项权限的成员不能降级或离开；绕过界面发自定义权限的邀请被服务端拒绝；邀请列表可见                                                                                                            | ⬜   |
| 4   | 阶段 M                                   | 同 AC#3 的各命令                                                                                                                       | Admin 审计照旧记成员与邀请动作（邮箱打码快照）；「邀请被拒」「角色变更」「成员离开（遗留分支与变更请求的计数）」通知照旧                                                                                                         | ⬜   |
| 5   | 阶段 C；三端                             | 推送、提交变更请求、生成预览、审核、驳回、合并、改主干保护                                                                             | 都由 `@aiao/rx-plugin-team/server` 的引擎函数执行；客户端与命令入口的形状不变；三端全栈 e2e 与阶段开始之前的断言一致                                                                                                             | ⬜   |
| 6   | 阶段 C                                   | 合并一个变更请求                                                                                                                       | 主干写入单父版本（压缩合并，D-25 第 5 项），带候选引用；分支版本不进主干的祖先链；`squash-merge`、`merge-landing` 三端通过                                                                                                       | ⬜   |
| 7   | 阶段 C                                   | 推送他人的分支；推送已合并、已归档或已被接替的分支；以同事的分支为起点建分支；超配额推送                                               | 都在写入任何版本之前被拒（C09、C10），错误与现行一致                                                                                                                                                                             | ⬜   |
| 8   | 阶段 C                                   | 并行的审批阶段各自批准；批准并合并；开启自动合并后最后一人批准；一键合并到主干；主干前进后只有审核权的成员刷新预览；审核中推送         | 行为与现行 C10、C12 一致：阶段按 `after` 并行，组合命令单事务、全有或全无；审核中推送时预览在同一事务重算并通知审核者                                                                                                            | ⬜   |
| 9   | 阶段 C                                   | 有未解决的必需线程时合并；同一分支上一个变更请求的「要求修改」未撤销时开新变更请求再合并                                               | 合并被拒，阻塞按分支与接替链延续（C12）                                                                                                                                                                                          | ⬜   |
| 10  | 阶段 C                                   | 成员会话登记 schema；部署身份重跑同内容；`schema-dry-run`                                                                              | 成员被拒；重跑无变化、不写审计，操作者记为部署身份（ADMIN-US-246 AC#4、AC#5）；类型、格式、范围与规范化唯一值的检查不变弱                                                                                                        | ⬜   |
| 11  | 阶段 C                                   | 合并含公开商品的变更请求；跨工作台的商品标识冲突                                                                                       | 目录在合并事务里发布（触发器在 `rx_team.records`）；冲突给用户可读的错误，不出 500；`storefront/catalog`、`checkout`、`fullflow/storefront-admin` 通过                                                                           | ⬜   |
| 12  | 阶段 C                                   | 检查迁移目录、`deploy/migrations.json` 与协作包源码                                                                                    | 上移表的迁移已删或压成新基线，清单与目录一一对应；`admin_private` 没有 commits、commit_changes、shared_records、prs、candidates、reviews、refs、policies、schemas、memberships、invitations 表；Admin 专属表的外键指向 `rx_team` | ⬜   |
| 13  | 阶段 E1；三端                            | 一台设备推送；降级一个仍有 read 的成员；撤销一个成员                                                                                   | 其他设备实时看到推送；降级的成员不被锁；被撤销者立即离开在线列表；在线信息仍显示成员在看的变更请求与分支                                                                                                                         | ⬜   |
| 14  | 阶段 E2；三端                            | 断网后恢复，确认待确认请求                                                                                                             | 经只读回执查询确认，不重发、不重复执行（C13）；`offline-*`、`multi-tab*` 通过                                                                                                                                                    | ⬜   |
| 15  | 阶段 E2                                  | 检查客户端与服务端                                                                                                                     | 上移命令经平台客户端；命令入口只剩 16 种 Admin 专属命令与 `/health`、`/config`、`/catalog/*`；`reader.ts` 不再读上移的视图，上移的视图已删                                                                                       | ⬜   |
| 16  | 阶段 F；预演栈从零重建                   | `deploy-local`、`migration-check`、`env-check`、`backup-drill`、`rollback-drill`（以切换后首个发布为 A 重定基线）、`e2e-deployed` 三端 | 全部通过；CI 上三端全栈 e2e 分片（含 `-en`）与三端比对全部放行；`rg` 查不到上移的模块、视图与夹具                                                                                                                                | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- 阶段 A（AC#1、AC#2）。本地的单测、PostgreSQL 集成用例、Deno 入口用例与预演栈都已通过；阶段 A 的合入还要 CI 的三端全栈分片（含 `-en`）放行，所以交付阶段 A 标 ⚠️。
  - AC#1 安装顺序：[`install.spec.ts`](../../../packages/collaboration/src/server/install.spec.ts)「安装顺序」用假连接记下执行顺序：平台四份脚本一个事务，之后逐个执行团队 SQL 01～07（每个文件在它自己的事务里执行，末尾的 `COMMIT;` 换成「收回阶段 A 关着的六个命令、再提交」；不包外层事务，没有 08），最后才是产品迁移。在一个团队文件之后注入失败时，之前的文件已经提交，之后的文件与产品迁移都不执行。[`install.integration.spec.ts`](../../../packages/collaboration/src/server/install.integration.spec.ts)「去掉注入之后」在一次性库上核对四项：安装日志的先后、报告里的团队 SQL、`rx_team` 模式与 `rx_team_commands` 角色、专用角色带继承的成员资格（能写 `rx_team.commits`）。团队 SQL 装到一半的起点（`team-partial`，`public.rx_team_refs` 不再被判成 `occupied`）见同文件「团队 SQL 装到一半」与 `install.spec.ts`「起点判定」：只重跑产品迁移被拒，重走安装步骤会接着装完。
  - AC#1 两次安装字节一致：预演栈从零起栈后跑 `pnpm nx run rx-admin-template:migration-check`，全部检查通过。其中 `fullDumpIdentical`、`productDumpIdentical`（产品导出加了 `rx_team`）、`catalogIdentical` 与 `dataUnchanged`（数据摘要含 `rx_team` 的表与团队修订号）比两次安装；`teamSqlInstalled` 核对起点判定为团队 SQL 七个齐全，`teamRoleInherited` 核对专用角色经继承的成员资格加入 `rx_team_commands`。摘要与产品结构快照存在部署目录 `deploy/evidence/local-preview-2026-12-19/`，也是部署手册第 10 节托管比对的新基线。之后 `deploy-local` 照常发布，第 1 步的安装集核对与随后的 `pnpm nx run admin-collaboration:verify-install` 都通过。
  - AC#1 安装基线：[`supabase/install-baseline.json`](../../../supabase/install-baseline.json) 由 `install.integration.spec.ts` 带 `ADMIN_UPDATE_INSTALL_BASELINE=1` 重新生成。它新收了 `rx_team` 模式的表、序列、函数与触发器，`public` 的 `rx_team_*` 函数与只读投影 `rx_team_refs`，团队 SQL 的行级策略与 Realtime 上的两条团队频道策略，以及 `roles` 一节：`admin_collaboration` 是 NOINHERIT，成员资格为 `rx_team_commands (inherit)`；`rx_team_commands` 是 NOLOGIN。核对的角色加了 `rx_team_commands`（[`install-check.ts`](../../../packages/collaboration/src/server/install-check.ts) 的 `checkedRoles`、`installRoles`），角色缺了、成员资格丢了或不再继承、属性变了都逐条报出（`install-check.spec.ts`「团队 SQL 的模式与角色」）。
  - AC#2 授权函数与读取：`install.integration.spec.ts`「团队的作用域、团队 SQL 重跑与篡改演练、升级过程中的订单读取」覆盖四件事。一，成员的授权同时含 `team:<团队>` 与 `team:<团队>:app:<应用>`，经团队作用域读得到 `rx_team_members()` 与 `rx_team_refs`，非成员与邮箱未验证的成员都读不到。二，直接重跑团队 SQL 01～07 之后，授权函数的 OID、定义与执行权不变，每个人的授权不变；核对只报出六个平台成员与邀请命令重新获得 `authenticated` 的执行权（见下面「平台的成员与邀请命令关着」）。这段时间里管理员经 `rx_team_set_permissions` 给只读成员加上 manage、经 `rx_team_invite` 发一份自定义权限的平台邀请，授权快照的 `team:<团队>` 跟着变；重走安装步骤之后每个人的授权与平台邀请表都回到之前，核对通过。三，篡改演练：装平台默认的 08 之后工作台的作用域没了，核对指出授权函数不是产品的版本，重走安装步骤恢复成 Admin 的版本。四，升级安装期间另一个会话以成员身份不停读一张订单，没有一次被拒或读到空。分区函数照旧只给 `public`、`user:<id>` 与团队 × 应用的键（同文件「分区函数」用例不改）。
  - AC#2 镜像与同口径：[`caller-grants.integration.spec.ts`](../../../packages/collaboration/src/server/caller-grants.integration.spec.ts)「团队的作用域与成员表的镜像」核对四条。团队作用域 ⇔ 至少一个工作区里 `authorize()` 放行 read，权限取各工作区放行权限的并集；只取能读的工作区行，A 里 `{read}`、B 里 `{edit, manage}` 没有 read 时团队只有 `{read}`，B 补回 read 之后才取两边的并集。镜像随成员命令改，团队修订号加一；只改配额用量的成员行写入不碰镜像。删掉一个团队的全部工作区时，镜像的成员行与团队行一起删，镜像之外的成员行与平台邀请（邀请对团队行有外键）也一起删，清理不会卡在外键上。订单与购物车的行级安全：`orders.integration.spec.ts`、`storefront-cart.integration.spec.ts`、`storefront.integration.spec.ts` 照旧通过。`storefront-cart` 与 `read-only-projections` 里各有一处逐行比对授权函数的结果，加上了团队那一行。
  - 阶段 A 平台的成员与邀请命令关着（复核）：团队 SQL 03、04 授给 `authenticated` 的六个写命令，安装步骤在这两个文件自己的事务里、提交之前收回，`202611290001_team_grants.sql` 也收回，阶段 A 只有 Admin 的命令入口写成员（见技术笔记「平台的成员与邀请命令（阶段 A）」）。`caller-grants.integration.spec.ts`「阶段 A 平台的成员与邀请命令不对客户端开放」核对三条。一，访客与登录账号都不能执行这六个命令，登录账号能执行的团队函数只剩成员列表、邀请列表、邀请预览与提交分页。二，复核里的绕过路径：管理员发 `{read, manage}` 的平台邀请、受邀人接受与拒绝、撤销邀请、给审核者调权限、只读成员退出，以登录账号与访客各调一次，都以 `permission denied for function …` 被拒，每次成功就提交的写法下授权快照、`rx_team.members`、平台邀请表与 Admin 的成员与邀请行数都不变。三，镜像照旧随 Admin 的命令入口改：邀请与撤销邀请不碰 `rx_team`，接受之后有镜像行，调权限、移出、再加回、退出都跟着改，平台邀请表一直是空的。[`install-check.spec.ts`](../../../packages/collaboration/src/server/install-check.spec.ts)「阶段 A 关着的平台成员与邀请命令」核对登记的基线里这六个命令谁都不能执行；平台 SQL 绕过安装步骤授回执行权时逐个报出，并提示重走安装步骤。
  - 阶段 A 安装期间没有开放的窗口（复核）：`install.spec.ts`「阶段 A 关着的六个命令在团队 SQL 的同一个事务里收回」核对四条。一，收回语句按名字在 `public` 里找已建出的命令，签名（带参数名）是安装集核对的那一份（`closedTeamWriters`）才收回，`FROM PUBLIC, anon, authenticated`；名字对上、签名对不上时整句报错（失败关闭），不跳过。二，每个团队 SQL 文件依次执行「原文去掉末尾的 `COMMIT;`、收回、提交」。三，文件不是恰好一个以 `COMMIT;` 结尾的事务（末尾没有 `COMMIT;`、两个事务、没有 `BEGIN;`）时，安装在执行任何 SQL 之前报错。四，文件在自己的事务里失败时先回滚再抛出，之后的文件与产品迁移都不执行。`install.integration.spec.ts` 在一次性库上核对访客与登录账号都不能执行这六个命令：「安装步骤的升级」在团队 SQL 重跑之后、产品迁移重跑之前查，核对已经通过；「团队 SQL 装到一半」在首次安装于团队 SQL 06 之后中断时查，已装好的库再走安装步骤、在每个团队 SQL 文件提交之后中断时也逐个查，安装集核对都通过（这条用组里自己起的已装好的库，可以单独运行）。同组「团队 SQL 改了阶段 A 关着的命令的参数名」模拟平台把 `rx_team_leave` 的 `p_team_id` 改名：安装在 04 的事务里报错、指出命令与预期的签名，04 回滚，访客与登录账号照样不能执行，起点仍是已装好、核对通过；修复之前同样的输入让改名后的命令带着登录账号的执行权提交出去。安装与只重跑产品迁移只收单个连接：团队 SQL 每个文件的「原文、收回、提交」三条消息要落在同一个连接上，传连接池时编译期就报错，`.mjs` 脚本绕过类型时在发出任何语句之前报错；集成用例经 `test-database.testing.ts` 的 `rerunProductMigrationsOn()` 借出一个连接再调（`install.spec.ts`「安装与只重跑产品迁移要单个连接」）。预演栈 `migration-check` 的 `teamWritersClosedDuringInstall` 在首次安装与升级期间不停查目录，一次都没看到访客或登录账号能执行它们。
  - 已部署目标的测试团队标识（复核）：[`tests/e2e-fixtures.spec.ts`](../../../packages/collaboration/tests/e2e-fixtures.spec.ts)「部署的团队标识很长」核对 `teamAfterDeployed()` 对 23、24、43、44 与 64 个字符的部署团队标识（含末尾是 `z` 的）派生的标识都符合平台的写法、不超过 64 个字符、按码点排在部署的团队标识之后、每次不同。
  - AC#2 预演栈：`migration-check` 的 `callerGrantsBothScopes`、`ordersAndCartReadable`、`teamReadsReadable`、`noOrderDenialDuringUpgrade`（第二次安装期间以初始管理员身份读订单）、`teamSqlRerunKeepsAdminGrants`、`teamTamperDetectedAndRestored`、`teamWriterRpcsClosed`（初始管理员、非成员与访客调用六个命令都被拒、没有执行权；直接重跑团队 SQL 时核对只报出这六个命令，重走安装步骤之后重新关上）与 `teamWritersClosedDuringInstall`（首次安装与升级期间一次都没看到它们开着）都通过。
  - 平台第二批（复核）：团队 SQL 05、06、07 随平台 US-336、US-338、US-343 改过之后，安装基线由 `install.integration.spec.ts` 带 `ADMIN_UPDATE_INSTALL_BASELINE=1` 重新生成，差异只在函数一节：新收 `rx_team.commit_event()`（专用角色与 `rx_team_commands` 能执行）、`rx_team.commit_records()` 与 `rx_team.trunk_page()`（核对的角色都不能执行），`rx_team_broadcast()` 的执行者加上专用角色与 `rx_team_commands`；表、触发器、策略与角色不变。`install-check.spec.ts` 在登记的基线上核对：访客与登录账号能执行的团队函数只剩成员列表、邀请列表、邀请预览与提交分页，`rx_team` 模式里的一个都不能；平台命令入口的角色能执行的团队函数，专用角色经继承同样能执行；下载的内部函数只给迁移所有者（见技术笔记「平台第二批的授权」）。预演栈从零起栈重跑 `migration-check`，全部检查通过（含 `teamWriterRpcsClosed`、`teamWritersClosedDuringInstall`、`teamSqlRerunKeepsAdminGrants`、`teamTamperDetectedAndRestored`），摘要与产品结构快照按原来的方式重新导出（产品结构快照多了 `rx_team` 的新列、约束、索引与函数）；之后 `deploy-local` 第 1 步的安装集核对与 `verify-install` 都通过。
  - 回归：`pnpm nx run admin-collaboration:test`、`admin-collaboration:test-integration`、`admin-collaboration:test-deno`、`admin-collaboration:sql-templates-parity`（新迁移两边都装，模板生成的四份照旧与原文逐项相同），`pnpm nx run rx-admin-template:deploy-test`（迁移清单按安装顺序先团队 SQL、后产品迁移，回滚说明与清单一一对应；备份演练的比对范围加了 `rx_team`）。全栈用例只改了 `e2e/shell/mixed-write-gateway.spec.ts` 里逐行比对授权函数结果的一处，加上 AC#2 要求的团队那一行；引擎与界面相关的断言都不改，由 CI 三端分片跑。
- AC#1、AC#2、AC#12、AC#16：`pnpm nx run rx-admin-template:deploy-local`、`migration-check`、`env-check`、`backup-drill`、`rollback-drill`，`pnpm nx run admin-collaboration:verify-install`、`admin-collaboration:e2e-deployed`；运行记录放 `plans/` 与 `deploy/evidence/`
- AC#3～AC#11、AC#13～AC#15：`pnpm nx test admin-collaboration`、`pnpm nx run admin-collaboration:test-integration`、`admin-collaboration:test-deno`、`admin-collaboration:e2e`（react / angular / vue 及 `-en`）
- 平台前置：`pnpm nx test rx-plugin-team`、`pnpm nx run rx-plugin-team:test-stack`、`rx-plugin-team:test-runtimes`，三端绑定用例

## 技术笔记

未带前缀的路径相对协作包源码 `rx-admin-template/packages/collaboration/src/`；以 `supabase/`、`deploy/` 开头的相对产品根 `rx-admin-template/`。

- **平台现状。** 平台命令入口的装配项 [`TeamCommitHandlerOptions`](../../../../packages/rx-plugin-team/src/server/commit-handler.ts) 只有存储、验签、来源、路径前缀、请求体上限、错误钩子、时钟与默认规则，没有扩展点；[`pgCommitDatabase`](../../../../packages/rx-plugin-team/src/server/pg-pull-store.ts) 导出了，存储类与事务助手没有导出。合并写双父提交（`pull-engine.ts` 的 `writeMergeCommit()`）。团队 SQL 每个文件自带事务（[`teamMigrationFiles`](../../../../packages/rx-plugin-team/src/server.ts)），只能逐个文件装。
- **安装（阶段 A）。** `server/install.ts` 在 `runPlatform` 与 `applyMigrations` 之间加团队 SQL 阶段，目录按 `platformSqlDirectory()` 的写法从 `@aiao/rx-plugin-team` 解析；`detectStartPoint` 增加 `rx_team` 标记与「团队 SQL 装了一半」的起点（今天 `public.rx_team_refs` 会让半装的库被判成 `occupied`）；`rerunProductMigrations` 一并重跑团队 SQL。`install-check.ts` 的 `checkedRoles`、`productOverrides` 加 `rx_team` 模式与 `rx_team_commands`。
- **授权（阶段 A）。** Admin 的覆盖函数同时给出两种作用域键（D-42 第 3 项，D-25 第 1 项保留工作区维度）：`team:<团队>` 读 `rx_team.members`（阶段 A 里它是 Admin 成员表的镜像，见下一条）；`team:<团队>:app:<应用>` 与 `can_read`、`can_manage`、`can_read_topic` 在阶段 A 仍按工作区读 `admin_private.memberships`，阶段 M 成员表变成兼容视图时才改为基于 `rx_team.members`（理由见下一条）。平台拆开 `02-grants.sql`（US-335）之前，Admin 可以按 `@aiao/supabase-sql` 的 `callerGrantsSql` 只渲染成员表与作用域两部分、跳过平台的 `02`。
- **阶段 A 的落地（授权来源，实现时的决定）。** 阶段 A 里成员与邀请只由 Admin 的命令入口写 `admin_private.memberships` / `invitations`，阶段 M 才改走平台的成员命令（见「交付阶段」）；平台的成员与邀请命令在阶段 A 关着（见下一条），所以这一点在库里也成立。覆盖函数要按上一条读 `rx_team.members`，行为又不能变，所以迁移 `202611290001_team_grants.sql` 用触发器把 Admin 的工作区与成员行镜像到 `rx_team.teams` 与 `rx_team.members`。镜像是一个团队里一名用户一行：有能读的行（启用且带 read，与 `authorize()` 放行 read 同口径）时，权限取能读的行的并集；没有能读的行而有启用的行时取启用行的并集（`can_read` 为假）；全部停用时照抄停用行的权限。它先锁团队行再写成员行，内容没变时不写。删最后一个工作区时，镜像之外的成员行与平台邀请随团队行一起删。每次安装都补齐并校正镜像：平台邀请表清空，没有 Admin 成员行的镜像成员行删掉，每个镜像行按 Admin 的成员行重算（先锁工作区行，与 Admin 成员命令的锁顺序一致）。授权函数的 `team:<团队>` 读这份镜像。`team:<团队>:app:<应用>` 与 `can_read()`、`can_manage()`、`can_read_topic()` 仍按工作区读 `admin_private.memberships`：`rx_team.members` 没有应用维度，换过去会让同一团队不同工作区的权限串在一起（`caller-grants`、`read-projections` 集成用例里同一团队两个工作区的矩阵）。这三个判定改到 `rx_team.members`，留给阶段 M 成员表变成兼容视图的时候。分区函数 `rx_caller_buckets()` 只取团队 × 应用的键：团队作用域不是日志同步的分区。镜像要求团队标识符合平台的写法（`^[A-Za-z0-9_-]{1,64}$`）。新迁移紧随生成的 `202611290001_rx_caller_grants.sql`，因为模板只有一张成员表、一种作用域，渲染不出两种键。全量重跑时，团队作用域的空窗只在这两个相邻文件之间；阶段 C 删掉生成的那一份之后，空窗也随之消失。读取路径核对 `unverified_read_paths()` 不再把触发器函数算作读取路径（客户端调不到它们）。
- **平台的成员与邀请命令（阶段 A 关，阶段 M 开；复核时的决定）。** 团队 SQL 01～07 里授给客户端的定义者函数逐个定了去留。收回（`202611290001_team_grants.sql`，`FROM PUBLIC, anon, authenticated`）：03 的 `rx_team_invite`、`rx_team_invitation_revoke`、`rx_team_invitation_accept`、`rx_team_invitation_decline`，04 的 `rx_team_set_permissions`、`rx_team_leave`。它们直接写 `rx_team.members` / `invitations`，开着时管理员能绕过 Admin 的预设角色发平台邀请，受邀人接受之后从授权函数拿到 `team:<团队>`、读到全部成员的邮箱与权限，Admin 的成员表、审计与通知都没有记录，镜像也不会把他移出。照旧开放（只读）：`rx_caller_scopes()`、`rx_team_invitation_preview()`、`rx_team_members()`、`rx_team_invitations()`、`rx_team_commit_page()` 与 `rx_team_refs`；阶段 A 的平台邀请表是空的，邀请预览与邀请列表什么都读不到。本来就不给客户端、不动：`rx_team.ensure_team()`、`rx_team.set_member_rules()`、`rx_team.commit_records()`、`rx_team.trunk_page()`（只给迁移所有者），`rx_team.commit_writer()`、`commit_event()`、`pull_lock()`、`pull_members()`、`pull_event()` 与 `rx_team_broadcast()`（给 `rx_team_commands`，后者另给 `service_role`；专用角色经继承同样持有，见下一条）。团队 SQL 03、04 每次执行都会把这六个命令授回去，所以安装步骤（`server/install.ts`）不等产品迁移：每个团队 SQL 文件末尾的 `COMMIT;` 换成「收回、再提交」（`closeTeamWritersSql`），收回按名字在 `pg_proc` 里找已建出的命令（01、02 的事务里一个都没有），签名是 `closedTeamWriters` 的那一份才收回，`FROM PUBLIC, anon, authenticated`。名字对上、签名对不上（平台改了参数名或类型，或加了同名的重载）时整句报错，这个文件回滚，命令不会以开着的状态提交；Admin 跟着平台改 `closedTeamWriters`，连同安装基线与迁移里的收回。授回与收回在同一个事务里，提交之后别的连接看到的始终是关着的，首次安装、升级与只重跑产品迁移的夹具期间都没有能绕过 Admin 写成员与邀请的窗口。这几条消息要落在同一个连接上，所以安装与只重跑产品迁移只收单个连接，传连接池时报错，由调用方借出连接。文件不是恰好一个以 `COMMIT;` 结尾的事务时，安装在执行任何 SQL 之前报错，不退回到让文件自己提交；文件失败时先回滚它的事务。迁移里的收回照旧保留，每次全量重跑再收回一次。绕过安装步骤单独重跑团队 SQL 时它们重新开放，安装集核对（基线里六个命令谁都不能执行，`install-check.ts` 的 `closedTeamWriters`）逐个报出；重走安装步骤恢复，这段时间写进 `rx_team` 的成员与邀请由镜像的校正撤掉（上一条）。阶段 M 重新开放这六个命令（授给 `authenticated`），同时删掉安装步骤与迁移里的收回、平台邀请表的清空与镜像的校正。
- **平台第二批的授权（阶段 A 接受，复核时的决定）。** 平台 US-336、US-338、US-343 改了团队 SQL 05、06、07，装进 Admin 的安装集时授权的变化逐项定了去留。客户端（`PUBLIC`、`anon`、`authenticated`）没有多出任何执行权：新函数 `rx_team.commit_event()`、`rx_team.commit_records()`、`rx_team.trunk_page()` 都 `REVOKE ALL … FROM PUBLIC, anon, authenticated`，`public` 里没有新函数；新列（`refs.squashed_by`，`trunk_commits` 的 `merge_seq`、`squashed`、`candidate_id`，`pulls` 的自动合并四列）与约束不涉及授权。`closedTeamWriters` 不用加：第二批没有客户端能调、写成员或邀请的命令。`commit_records()`、`trunk_page()` 只有迁移所有者能执行，由定义者函数 `rx_team_commit_page()` 调用。`rx_team_commands` 多了 `rx_team.commit_event()` 与 `public.rx_team_broadcast()` 的执行权（06），`admin_collaboration` 经 `WITH INHERIT TRUE` 的成员资格同样持有。阶段 A 接受、不收回。一，继承来的权限不能逐个函数收回，要收回只能改平台角色的授权，而每次重跑 06 又授回去，安装步骤得像六个命令那样在 06 的事务里再收回，平台的角色约定随之改变。二，阶段 C 起 Admin 的命令入口经平台引擎上传，平台的存储在上传的事务里调 `rx_team.commit_event()`（`TeamCommitStore.announceRef`），收回会让上传失败。三，专用角色本来就能发同一类通知：它持有 `admin_private.broadcast()`（`collab:` 频道的 changed / revoked），经继承持有 `rx_team.pull_event()`，写 Admin 成员表时镜像触发器在 `rx:team:` 频道发真的 changed / revoked；`rx_team_broadcast()` 的载荷只有修订号、类别与标识，不含业务内容。阶段 E1 之前 Admin 的服务端不调这两个函数。安装基线记下这两项（`install-check.spec.ts`「平台命令入口的角色能执行的团队函数」），重跑团队 SQL 不改它们（05 的收回不碰 `rx_team_commands`），平台 SQL 不动，安装照旧幂等。
- **平台第二批与 Admin 现行为的差异（阶段 C 要处理）。** 平台 US-336～US-338 与 Admin 现行为不一致的地方（审批阶段的入座与能否批准两边一致）：
  - 错误码：一键合并在要求审核的档位回 `forbidden`（`review_required`），有冲突或检查发现回 `blocked`（`conflicts` / `checks_failed`）；Admin 的 `merge_branch` 分别回 `state`、`conflict`、`checks`，命令入口要映射回现行的错误（AC#5 形状不变）。
  - 空分支：没有净变更的分支（插入又删掉同一行）在压缩合并的工作台上（Admin 阶段 C 用的就是压缩合并）平台同样拒绝、不写任何东西，差别只在错误码：平台回 `state`（`nothing_to_squash`），Admin 回 `empty`，阶段 C 在错误映射里换过来；两父合并的工作台上平台照样合并、写一个空的合并提交。
  - `assertBranchClear`：同一分支上更早、已关闭的 PR 留下的「要求修改」或必需线程，平台没有对应；Admin 经扩展的 `mergeBlockers` 补上（合并、一键合并、批准并合并与自动合并都经它）。
  - 掌舵人：平台默认的「来源分支作者」是 PR 的创建者，一步送审与一键合并时就是调用者；Admin 要装 `pullSteward` = 分支所有者。
  - 扩展事件：组合命令只发一次 `afterCommand`（`command` 是 `submit`、`merge_branch` 或 `approve_merge`），单步的事件在 `steps` 里；自动合并嵌在 `review` 事件的 `autoMerge` 里（`merged` / `lapsed`）。只认 `create`、`merge` 的扩展会漏掉这些 PR 的通知、审计与合并之后的处理。
  - 审计：平台不为开启、关闭自动合并与复核不过写审计行（审计类别只有 merge、policy、schema、dismiss），批准并合并只写一行 merge；Admin 现在都记，批准并合并记 review 与 merge 两行，要在 `afterCommand` 里写。
  - 在等哪些阶段：平台的 `stage_waiting` 只列审核者合格的第一个阶段未完成的前置（直接与间接的）；Admin 的 `stageWaiting`（`approval.ts`）列他合格的全部阶段未完成的直接前置的并集。只有拒绝里列出的阶段不同。
  - 合并标签：`TeamCommitSync` 的落地结果只在内存里（`lastPull.landing.merged`），本机不保存，`sourceRef` 对不上已跟踪分支的压缩合并不出现在结果里；ADMIN-US-275 的合并标签从 `TeamCommitClient.download().squashes` 或 PR 的 `mergeCommitId` 取。
  - 落地结果可能丢：多页下载里后面某页导入失败或 `switchBranch` 抛错时，已导入那几页的压缩合并不再报出，下次从它们之后下载，本机不知道分支已合并、不切回主干（平台的已知遗留，没有多页落地的用例）。
- **角色（阶段 A）。** `admin_collaboration` 建为 `NOINHERIT`，需要 `GRANT rx_team_commands TO admin_collaboration WITH INHERIT TRUE`（PostgreSQL 17），放在团队 `06` 之后的产品迁移里。
- **成员（阶段 M）。** 重新开放阶段 A 关着的六个平台成员与邀请命令（见上文），基线随之重新生成。`admin_private.memberships` 在这一阶段变成兼容视图（取部署工作区的应用），给尚未迁走的 Admin 引擎与读取视图用；Admin 引擎读成员行改为 `FOR SHARE`，与平台成员命令对齐。邀请链接改用服务端返回的令牌拼。
- **锁（阶段 C 起）。** Admin 专属命令按平台顺序加锁：团队行 `FOR NO KEY UPDATE` → 成员行 `FOR SHARE` → PR → 引用的咨询锁，不再用治理行。
- **记录标识。** 从 `recordId` 变为（namespace, entity, entity_id）；阶段 C 由命令入口转换冲突裁决的键，阶段 E2 由客户端直接用。
- **服务端模块的去向。** 删：`pg-store.ts`、`approval-retention.ts`、`availability.ts`、`auth.ts`、`service-role.ts`、`merge-inputs.ts`，以及 `governance.ts`、`membership.ts`、`schemas.ts`、`identity.ts`、`content.ts`、`input.ts`、`sql-templates.ts` 里上移的部分。缩成只跑 16 种 Admin 命令、按平台锁顺序的引擎：`engine.ts`、`service.ts`、`scope.ts`、`store.ts`、`pg-workspace.ts`、`state-changes.ts`、`plan.ts`、`repository.ts`、`access.ts`、`signal.ts`。缩成「平台命令入口（带 `basePath`）在前、Admin 自己的路由在后」的入口：`handler.ts`、`runtime.ts`、`edge.ts`、`main.ts`、`start.ts`、`http.ts`。保留：`tasks.ts` 的登记部分、`transfer.ts`、`discussion.ts`、`quota.ts`、`audit-details.ts`、`audit-archive.ts`、`catalog-snapshot.ts`、`config.ts`、`health.ts`、`encoding.ts`、`pg-read.ts`（改指新表）。
- **迁移的去向。** `installAdmin()` 每次部署重跑全部产品迁移，所以上移表要在同一次改动里从文件中删掉，只加一条「删表」迁移会在下次部署时被旧文件建回来。删：`202611170001_commit_store`、`202611170003_schema_manifests`、`202611180001_service_role`、`202611180002_exchange_commits` 的下发部分、`202611290001_rx_caller_grants`（换成 `rx_team.members` 上的 Admin 覆盖函数）、`202612020245_invitation_preview_decline`、`202612030239_exchange_remaining`、`202612090264_approval_retention`、`202612020275_squash_merge`（由 US-336 承接）、`202612010001_normalize_unique_keys`（由 US-340 承接）、`202612100254_commit_path_retired`。改写或改指 `rx_team`：`202611160001_collaboration`（保留一行精简的工作区，`admin_orders` 有外键指向它）、`202611170002_workspace_tables`（任务、线程、评论、通知保留，外键改指 `rx_team.pulls` / `commits`）、`202611170004_supabase_native`、`202612070249_mainline_seq`、`202612130281_caller_buckets`、`202612130282_public_catalog`（触发器移到 `rx_team.records`）、`202612130284_orders`。其余配额、审计、通知类别、分支概览与接替、转交、团队页窗口、只读投影、读策略、订单、购物车、结算与订单邮件保留。新基线按 `202611180002` 的先例在 `deploy/migrations.json` 记 `reversible:false`。
- **估算。** A 24～40h，M 48～72h，C 140～220h，E1 32～48h，E2 120～180h，F 16～24h；平台 US-334～US-343 另计 260～420h。

## 实现文件

| 阶段 | 文件                                                                                                                                                                                                                                                                                         |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A    | `server/{install,install-check,sql-templates}.ts`、新迁移、`supabase/install-baseline.json`、`deploy/migrations.json`、`deploy/scripts/{migration-check,migration-schema-check,rollback-drill}.mjs`、`deploy/scripts/lib/{digest,stack}.mjs`、`scripts/e2e-fixtures.mjs`、`deploy/README.md` |
| M    | `server/{membership,auth,identity,input,handler,bootstrap,bootstrap-task}.ts`、`client/{invite-view,invitations-view,members-view,leave-workbench,controller}.ts`、`reader.ts`、`scripts/browser-server.mjs`、`e2e/support/api.ts`                                                           |
| C    | `server/` 引擎与存储模块、`supabase/migrations/`、`scripts/{browser-server,deployed-fixtures,e2e-fixtures}.mjs`、`server/*.testing.ts`（换成平台 `./testing` 的内存库加 Admin 扩展存储）、`client/team-database.ts`（本机团队库的新基础库名）                                                |
| E1   | `client/{workspace-feed,controller,presence-menu,team-database}.ts`、`server/signal.ts`、删 `collab:` 频道策略的迁移                                                                                                                                                                         |
| E2   | `client/{api,controller,pr-view,submit-command,conflict-view,conflict-plan,resolution-input,protection-view,team-tasks,task-ledger,error-text}.ts`、`{reader,read-source}.ts`、三端代理配置与 `public/collaboration-sw.js`、`e2e/support/api.ts`                                             |
| F    | `deploy/README.md`、[协作契约](../../collaboration-contract.md)（C04～C06 改指平台）、根 roadmap 批次 23 第 5 步、状态总览、根 epic-017                                                                                                                                                      |

## References

- [D-41 协作服务端迁到平台](../../decisions.md#d-41协作服务端迁到平台)、[D-42 协作服务端迁到平台的做法](../../decisions.md#d-42协作服务端迁到平台的做法)、[D-09](../../decisions.md#d-09协作后端收敛方向)、[D-14](../../decisions.md#d-14单一数据通道)、[D-25](../../decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干)、[D-31](../../decisions.md#d-31首发无需旧版本升级)、[D-39](../../decisions.md#d-39上线复验改为在本地预演栈上验证admin-us-270)
- 根 [epic-017](../../../../requirements/epics/epic-017-pr-only-team-data.md)、[US-239](../../../../requirements/stories/adapter/US-239-supabase-team-membership-realtime.md)、[US-321](../../../../requirements/stories/collaboration/US-321-supabase-commit-exchange.md)、[US-322](../../../../requirements/stories/collaboration/US-322-pr-only-write-mode.md)
- 平台前置：[US-334 事务内扩展点](../../../../requirements/stories/collaboration/US-334-team-server-extension-seam.md)、[US-335 授权快照拆分](../../../../requirements/stories/collaboration/US-335-team-grants-split-app-owned.md)、[US-336 压缩合并](../../../../requirements/stories/collaboration/US-336-team-squash-merge-trunk-paging.md)、[US-337 审批阶段前置](../../../../requirements/stories/collaboration/US-337-team-policy-stage-prerequisites.md)、[US-338 组合命令](../../../../requirements/stories/collaboration/US-338-team-composite-commands-auto-merge.md)、[US-339 预览生命周期](../../../../requirements/stories/collaboration/US-339-team-pull-preview-lifecycle.md)、[US-340 schema 部署登记与检查](../../../../requirements/stories/collaboration/US-340-team-schema-deploy-registration-checks.md)、[US-341 成员规则](../../../../requirements/stories/collaboration/US-341-team-member-rules-invitation-list.md)、[US-342 只读查询](../../../../requirements/stories/collaboration/US-342-team-read-receipts-pull-pages-audit.md)、[US-343 实时](../../../../requirements/stories/collaboration/US-343-team-realtime-upload-broadcast-presence.md)
- 根 [roadmap 批次 23 主线第 5 步](../../../../requirements/roadmap.md#批次-23supabase-适配器与-admin-协作包)
- [协作契约 C01～C14](../../collaboration-contract.md)
