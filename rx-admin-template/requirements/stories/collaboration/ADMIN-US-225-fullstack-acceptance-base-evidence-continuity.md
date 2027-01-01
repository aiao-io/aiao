---
id: ADMIN-US-225
title: 三端全栈验收基座、角色预置账号与冲突基线用例
status: Done
priority: High
epic: ADMIN-EPIC-006
created: 2026-11-29
updated: 2026-12-01
tags: [admin, collaboration, e2e, acceptance, tooling, tri-framework]
dependsOn: [ADMIN-US-217, ADMIN-US-220, ADMIN-US-224]
capabilities: []
---

# 用户故事：三端全栈验收基座、角色预置账号与冲突基线用例

## 作为/我想要/以便

**作为** 模板维护者，要给后续每条故事写三端浏览器用例
**我想要** 一条命令起一个带真实协作后端的一次性栈，栈上备好五个角色账号与两种主干保护的空间，三端跑同一份外壳用例，改动任一端应用都会运行它
**以便** 新故事从阶段 1 起就有三端浏览器证据，重做冲突界面之前先有一条真实冲突合并的基线用例

## 背景

- 交付阶段：阶段 0，顺序与出口见[计划](../../plans/sync-workbench-redesign-tasks.md#分阶段交付)；归属 [ADMIN-EPIC-006](../../epics/ADMIN-EPIC-006.md)。承接的旧验收：无。旧 AC 的逐行对照表与保留 AC 的用例清单归 [ADMIN-US-269](ADMIN-US-269-ac-continuity-table-evidence-check.md)：两者的评审对象与关闭条件不同，对照表要随新故事的 AC 演进反复更新，不挡阶段 1 在本基座上写用例。
- 现状是两套浏览器用例，各缺一半。三端应用用例（`apps/react-e2e/src/` 的 11 个用例文件，`apps/angular-e2e/e2e.config.ts` 与 `apps/vue-e2e/e2e.config.ts` 把 `testDir` 指向同一目录）跑在模拟认证服务 `apps/react-e2e/auth/e2e-auth-server.mjs` 上：没有命令入口，只读投影一律返回空，进不了任何团队空间（D-10 第 5 条）。协作用例（`apps/fullstack-e2e/e2e/` 下 `collaboration.spec.ts` 的 19 条与 `date-import.spec.ts` 的 1 条）跑在 `scripts/e2e-own-stack.sh` 起的一次性栈上，三端各跑一遍（D-11 第 5 条），但只覆盖 /collaboration 页。团队空间进入外壳（D-17）之后，菜单、路由、顶栏与实体页的用例两套都接不住。
- 接线有缺口：只改某一端应用的外壳源码时，`nx affected` 选中的是该应用和三个应用用例项目（以 `apps/react/src/app/shell/workbench-menu.tsx` 实测），不含 `admin-collaboration`；唯一带真实后端的入口 `rx-admin-template-fullstack-e2e:e2e` 不会运行。
- 夹具不够用。`packages/rx-collaboration/scripts/e2e-fixtures.mjs` 的 `/__fixture` 每次建管理员、审核者、第二审核者三个账号，一个默认策略（一个审核阶段）的工作区和一个只有管理员的隔离团队，只给审核者发一份邀请；本地开发种子 `scripts/dev/accounts.mjs` 有管理员、编辑者、审核者、只读成员四个账号和一个团队。两处都没有合并者，也没有零审批阶段的空间与不属于任何空间的账号。现有用例在用例里临时清空审批阶段，并由管理员反复改同一个账号的权限来覆盖显隐，阶段 3 的五角色差异（[ADMIN-US-241](ADMIN-US-241-role-presets-member-management.md)、[ADMIN-US-242](ADMIN-US-242-role-based-visibility.md)）与新账号、非成员的路径（[ADMIN-US-240](ADMIN-US-240-first-use-guidance-empty-states.md)、[ADMIN-US-244](../../archive/collaboration/ADMIN-US-244-self-serve-team-space-lifecycle.md)、[ADMIN-US-245](ADMIN-US-245-role-based-invite-landing-card.md)）无从验收。
- 冲突没有浏览器证据。现有用例对合并只断言「未解决冲突：0 · 检查错误：0」，冲突选择一律是空数组；[ADMIN-US-211](ADMIN-US-211-three-way-conflict-preview.md) AC#3 的逐项选择只有引擎层证据。阶段 4 重做冲突界面（[ADMIN-US-255](ADMIN-US-255-readable-diff-conflict-resolution.md)）之前，要先在现有界面上留下一条非零冲突合并的三端用例。

## 范围边界

### In Scope

- 全栈基座：沿用今天 `rx-admin-template-fullstack-e2e:e2e` 的一次性栈（只装产品迁移，跑完删除，成败都清理），栈上有真实的 Auth、PostgREST、Realtime、命令入口（Node 与 Edge 两种运行模式，各跑一遍）与三端产物；入口改由新建的全栈用例项目承载，改动任一端应用源码都会被 affected 选中，本机数据用例不随之起栈。
- 角色夹具：一次请求得到五个角色账号（管理员、合并者、编辑者、审核者、只读成员）与两个空间（需要审核：一个审核阶段；直接推送：零审批阶段），五个账号在两个空间都是有效成员；同一次请求可按需追加不属于任何空间的账号。本地开发种子备同一组账号与空间，重复运行不改动已有数据。
- 三端共用的外壳用例目录：三个 Playwright 项目指向同一目录、跑同一份文件。
- 共享用例助手：登录与退出、双账号双上下文、同账号第二标签页、断网与恢复、让命令入口对指定命令返回错误、以页面里的会话直接调用命令入口与只读投影（绕过界面），以及负例断言。
- 首批外壳用例：三端各完成一次真实非零冲突的合并，各有一组绕过界面被拒的负例。

### Out of Scope

- 旧 AC → 新 AC 逐行对照表、保留 AC 的用例清单与校验：[ADMIN-US-269](ADMIN-US-269-ac-continuity-table-evidence-check.md)。本故事首批外壳用例的标题注明承载的旧 AC，由它登记为证据入口。
- 把协作用例改写到新术语与新入口：[ADMIN-US-228](ADMIN-US-228-terminology-switch-e2e-migration.md)。
- 顶栏同步组、空间路由、实体页、按角色显隐等新界面的用例：由各自故事在本基座上新增（[ADMIN-US-227](ADMIN-US-227-sync-workbench-kernel-bindings-header.md)、[ADMIN-US-237](ADMIN-US-237-space-switcher-routes-restore.md)、[ADMIN-US-238](ADMIN-US-238-team-space-entity-pages.md)、[ADMIN-US-242](ADMIN-US-242-role-based-visibility.md) 等）。
- 自定义权限组合的账号：夹具不预置，由用例以管理员会话调用改权限命令临时生成（[ADMIN-US-242](ADMIN-US-242-role-based-visibility.md)、[ADMIN-US-245](ADMIN-US-245-role-based-invite-landing-card.md)）。
- 本机数据用例（`apps/react-e2e/src/`）改跑真实后端：继续用模拟认证服务；在个人空间上复验归 [ADMIN-US-267](ADMIN-US-267-migrate-local-data-into-personal-space.md)。
- 种子与开发导航里已有账号职责说明的术语切换：[ADMIN-US-228](ADMIN-US-228-terminology-switch-e2e-migration.md)。本故事只新增合并者账号（职责说明直接用计划的用户词）与第二个空间。
- 角色常量：由 [ADMIN-US-227](ADMIN-US-227-sync-workbench-kernel-bindings-header.md) 在协作包新增，种子、夹具与初始管理员改为引用它属 [ADMIN-US-241](ADMIN-US-241-role-presets-member-management.md)。
- 自助创建空间：夹具与种子仍经可信初始化建空间，自助路径归 [ADMIN-US-244](../../archive/collaboration/ADMIN-US-244-self-serve-team-space-lifecycle.md)。
- 技术验证与性能、规模基准：[ADMIN-US-226](ADMIN-US-226-tech-validation-platform-gap-stories.md)、[ADMIN-US-248](ADMIN-US-248-space-scale-quota-retention.md)。ADMIN-US-226 的验证用例在同一份 Playwright 配置里另设项目，不计入本故事的三端比对。
- 云上托管项目复验：按 D-12 不是关闭条件，不在本轮。

## 验收标准

| #   | 前置条件                                                                                                                                                                                              | 操作                                                                                                                                                        | 预期结果                                                                                                                                                                                                                                                                                                                                                                   | 状态 |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 干净环境：没有残留的一次性栈、测试账号与测试空间                                                                                                                                                      | 运行三端全栈用例入口两次：一次全部通过，一次故意让一条用例失败；用例向夹具服务请求一组角色夹具，并要求追加 2 个账号                                         | 两次运行中栈上都只有产品迁移；夹具返回管理员、合并者、编辑者、审核者、只读成员五个账号和两个空间（一个需要审核、一个直接推送），五个账号在两个空间都是有效成员、权限与角色预设一致；追加的 2 个账号不属于任何空间，登录后空间列表为空；七个账号都能在登录页用验证码登录。失败的那次入口以非零状态退出，留下该用例的 trace 与截图。两次结束后栈、测试账号与空间数据全部清除 | ✅   |
| 2   | 干净的本地开发栈                                                                                                                                                                                      | 运行开发种子；管理员改一名成员的权限，并给直接推送空间加回一个审核阶段；再运行一次开发种子                                                                  | 第一次运行后有同样的五个角色账号与两个空间；第二次运行正常退出（退出码 0，不把已改过的策略当作错误），不新增账号、成员与空间，改过的成员权限与审核阶段保持不变                                                                                                                                                                                                             | ✅   |
| 3   | 角色夹具已就绪                                                                                                                                                                                        | 用共享助手分别做四件事：两个账号各开一个浏览器上下文；同一账号在同一上下文再开一个标签页；让页面断网后再恢复；让命令入口对下一条命令返回服务暂不可用（503） | 两个上下文的账号菜单各显示自己的邮箱，经助手读到的当前账号各是自己；第二个标签页不经登录页即进入同一空间；断网期间经助手发出的命令失败且空间状态不变，恢复后不重新登录即可再发一条命令并成功；被设为返回 503 的那条命令失败、空间状态不变，紧接着的下一条命令照常成功                                                                                                      | ✅   |
| 4   | 现有界面（ADMIN-US-228 交付前仍是任务 / PR / 候选的说法）；需要审核的空间里，编辑者与合并者各自在自己的任务上改了同一条记录：同一字段改成不同的值，另各改一个不同的字段；合并者的修改已合并进共享数据 | 编辑者打开自己的 PR，在「三方合并预览」里逐项选择冲突的取值并生成合并候选；审核者批准，合并者合并；命令入口分别以 Node 与 Edge 两种运行模式各跑一遍         | 两种运行模式下结果相同：选择之前界面列出这处冲突，批准与合并不可用；审核者打开同一 PR 时没有改冲突取值的控件；合并后共享数据上该字段等于所选的值，双方各自改的另一个字段都保留。ADMIN-US-228 换术语、ADMIN-US-255 换界面后只改用例的定位，断言不变                                                                                                                         | ✅   |
| 5   | 只读成员、编辑者与审核者各有一个有效会话；需要审核的空间里有一个带冲突、作者是编辑者的变更请求                                                                                                        | 绕过界面直接调用命令：只读成员调用推送，编辑者调用合并到主干，审核者带冲突选择调用生成合并预览；命令入口分别以 Node 与 Edge 两种运行模式各跑一遍            | 两种运行模式下，三条命令都被服务端以无权限拒绝（403，错误码 `forbidden`）；每条命令前后空间的分支、版本、主干头与变更请求都没有变化                                                                                                                                                                                                                                        | ✅   |
| 6   | 全栈用例项目已接入 Nx；工作区只改了一端应用外壳的一个源码文件                                                                                                                                         | 列出 `nx affected -t e2e` 要运行的目标；对另两端各重复一次；再只改本机数据用例（`apps/react-e2e/src/`）的一个文件列一次                                     | 前三次列出的目标里都包含全栈用例项目的 `e2e`，它在一次运行里只执行一遍，三个应用用例项目的 `e2e` 不依赖它；第四次只列出三个应用用例项目，不起一次性栈                                                                                                                                                                                                                      | ✅   |
| 7   | 同一份全栈用例目录                                                                                                                                                                                    | 分别以 Angular、React、Vue 应用为目标运行                                                                                                                   | 三端执行的用例文件与用例标题集合相同、结果一致；任一端缺被断言的入口即失败；某端独有的用例文件或按端跳过的用例使运行失败                                                                                                                                                                                                                                                   | ✅   |

接替注记（D-25）：AC#1、AC#2 里「两个空间（一个需要审核、一个直接推送）」「登录后空间列表为空」由 [ADMIN-US-237](ADMIN-US-237-space-switcher-routes-restore.md) 改为一个工作台：角色夹具 `/__roles` 只建一个工作台，`?protection=none` 给出无需审核的工作台，两种进入主干的流程靠切换主干保护覆盖；开发种子只初始化一个工作台（主干保护为需要审核，不再清空审批阶段）；不属于任何工作台的账号登录后到「还不是成员」页。当前规则见契约 [C12「一个工作台」](../../collaboration-contract.md#一个工作台)，用例与单测已随 ADMIN-US-237 改写（`e2e/shell/acceptance-base.spec.ts`、`scripts/dev/prepare.spec.mjs`）。

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据（本地一次性栈；复验 `pnpm nx run rx-admin-template-fullstack-e2e:e2e` 与 `pnpm nx run rx-admin-template-fullstack-e2e:e2e -c edge`；运行摘要在 [plans/evidence/fullstack-acceptance-base/](../../plans/evidence/fullstack-acceptance-base/full-node-run.txt)）：

- AC#1：完整入口一轮 72 项全部通过（协作用例 60 项、外壳用例 12 项），三端比对一致，栈上只有产品迁移（`full-node-run.txt`）；`e2e/shell/acceptance-base.spec.ts`「角色夹具：五个角色账号在两个空间都是有效成员…」三端通过，夹具 `/__roles?extra=2` 的五个账号在两个空间的权限等于 `scripts/dev/accounts.mjs` 的角色预设，审批阶段分别为 1 与 0，七个账号都在登录页用验证码登录，追加的两个账号登录后是空团队列表。故意失败的一次（临时用例，验证后删除）以退出码 1 结束、留下 trace 与截图，栈容器为 0（`ac1-deliberate-failure-run.txt`）；栈以 `down -v` 整栈删除，测试账号与空间数据随之清除。
- AC#2：本地开发栈上 `node scripts/dev/prepare.mjs` 运行两次，中间管理员经命令在直接推送空间把只读成员改为 read + comment、加回一个审核阶段；第二次退出码 0，账号、成员与空间不增，改动保持（`ac2-seed-run1.log`、`ac2-seed-run2.log`、`ac2-state-after-change.txt` 与 `ac2-state-after-run2.txt` 逐行相同）。单测 `scripts/dev/accounts.spec.mjs`（五个角色预设与合并者）、`prepare.spec.mjs`（两个空间、`stale` 视为已处理、其他错误照常报出）、`dashboard.spec.mjs`（开发导航的空间表）。说明：本机这套开发栈已有发布预演团队与四个账号，第一次运行新增了合并者与直接推送空间，验证完把那两项手工改动改回种子的取值。
- AC#3：「共享助手：双账号各自的上下文、同账号第二标签页、断网与恢复、命令入口返回 503」三端在 Node 与 Edge 下通过；助手在 `e2e/support/`（`accountContext`、`secondTab`、`whileOffline`、`currentAccount`、`failNextCommands`、`spaceSnapshot`、`expectForbidden`），协作用例的私有助手移入其中、断言不改。
- AC#4：「非零冲突合并：作者逐项选择冲突取值生成合并预览，审核者批准、合并者合并…（ADMIN-US-225 AC#4，承载 ADMIN-US-211 AC#3）」三端在 Node（`full-node-run.txt`）与 Edge（`shell-edge-run.txt`）下通过；冲突基线由 `e2e/support/conflict.ts` 的 `prepareConflict()` 经命令入口建出。
- AC#5：「绕过界面被拒：只读成员推送、编辑者合并到主干、审核者带冲突选择生成合并预览…」三端在 Node 与 Edge 下通过：只读成员的建分支与上传、编辑者的合并、审核者带选择的合并预览都返回 403 与错误码 `forbidden`，前后的分支、版本、主干头与变更请求相同。
- AC#6：只改一端外壳的一个文件时 `nx show projects --affected --withTarget e2e` 都列出 `rx-admin-template-fullstack-e2e`，只改 `apps/react-e2e/src/` 的文件时只列出三个应用用例项目，三个应用用例项目的 `e2e` 只依赖各自应用的 `build`（`ac6-affected.txt`）。
- AC#7：入口跑完按 JSON 报告比对三端（`scripts/framework-parity.mjs`，单测 `tests/framework-parity.spec.ts` 覆盖缺用例、独有用例、按端跳过、结果不一致与某端零用例；中文与英文两组都必须有用例，三个 -en 项目一条都没跑同样失败，只有没有 -en 项目的已部署目标走只要求中文一组的 `compareFrameworks`）；调试期间一次只在 React 出现的失败即被报为「三端结果不一致」使入口失败。只带 `--project` 调试一端时跳过比对并写明。

## 技术笔记

**基座**

- 全栈用例入口沿用今天 `rx-admin-template-fullstack-e2e:e2e` 的命令与栈，不新造第二套栈，只把这个目标搬到新的全栈用例项目上（见下文 affected 接线）。`packages/rx-collaboration/scripts/e2e-own-stack.sh` 今天以新的 `SUPABASE_CI_ID` 起隔离栈（`SUPABASE_CI_INIT=none`，不装平台参考 SQL），运行 Playwright，核对 `public` 里 `rx_` 开头的对象只有 `rx_caller_grants`，最后用 `docker/supabase-ci-down.sh` 整栈删除；清理挂在 EXIT trap 上，没跑完就退出一律按失败处理。这些保持不变，AC#1 的清理与非零退出直接由它保证；`playwright.config.ts` 已配 `trace: 'retain-on-failure'` 与 `screenshot: 'only-on-failure'`。
- `packages/rx-collaboration/scripts/browser-server.mjs` 今天执行迁移、设专用角色口令、按 `ADMIN_E2E_COMMANDS` 起 Node 或 Edge 命令入口、起夹具服务（8309）并托管三端产物（React 8306、Angular 8307、Vue 8308，`/collaboration-api` 反代到命令入口）。拓扑不改，只接入新的夹具路由。
- `apps/fullstack-e2e/playwright.config.ts` 今天 `testDir: './e2e'`，`react`、`angular`、`vue` 三个项目各指一端。外壳用例放 `e2e/shell/`（新增），仍由这三个项目运行；已部署目标（`ADMIN_E2E_TARGET=deployed`，经 `rx-admin-template:e2e-local` → `rx-admin-template-fullstack-e2e:e2e-deployed` 运行）用同一份文件。
- affected 接线：新建产品成员项目 `rx-admin-template-fullstack-e2e`（`apps/fullstack-e2e/project.json`，当时只有项目配置，用例仍在协作包的 `e2e/`；2026-12-24 起用例与 `e2e-deployed` 也搬进这个项目，协作包改名 `rx-collaboration`），`implicitDependencies` 为三端应用与 `admin-collaboration`，所以改动任一端应用或协作包时 affected 都选中它。今天 `admin-collaboration` 的 `e2e` 目标（含 `edge` 配置与对三端 `build` 的依赖）原样搬到这个项目，`cwd` 仍是协作包；协作包不再保留 `e2e`，`e2e-deployed` 留在原处。三个应用用例项目的 `e2e` 不依赖它：只跑本机数据用例时不起一次性栈。CI 按「每个 (项目, target) 一个 e2e job」生成矩阵（仓库根 `.github/workflows/ci-template.yml`），全栈入口只有这一个项目、一个 job，不会在三个应用 e2e job 里各起一次栈。新成员登记进 `rx-admin-template/AGENTS.md` 的产品成员与 `scripts/check-requirements.mjs` 的 `PRODUCT_MEMBERS`（先补门禁夹具）。AC#6 以 `nx affected -t e2e --graph` 或试运行列出的任务判定。后续在外壳写真实后端用例的故事（ADMIN-US-227、ADMIN-US-237、ADMIN-US-238、ADMIN-US-242 等）都经这个入口运行。
- 两种运行模式：AC#4、AC#5 在 Node（默认）与 Edge（`edge` 配置，`ADMIN_E2E_COMMANDS=edge`）下各跑一遍；其余外壳用例平时只跑 Node，Edge 一遍随阶段出口复验。2027-01-01 起 PR 的 CI 也用 Edge 模式跑一组：这两条与另外三条，只跑 React 一端（Nx 目标 `e2e-edge`）。

**角色夹具与种子**

- 在 `scripts/e2e-fixtures.mjs` 的 `fixtureService()` 增加一条角色夹具路由，返回五个账号（各带一次性验证码）与两个空间；请求可带追加账号数，追加的账号与现有夹具一样经 `auth.admin.createUser()` 建出、带验证码，不加入任何空间，供新账号、非成员与邮箱不匹配的受邀人这类路径使用。`/__fixture` 的行为原样保留，现有用例不动。`scripts/deployed-fixtures.mjs` 共用同一个 `fixtureService()`，两种目标都可用；清理沿用它的 `removeRows()` 与 `removeUsers()`。
- 只用现有入口，不新增服务端命令与迁移：空间经 `CollaborationRepository.initialize()` 建，默认策略是一个审核阶段（`src/server/engine.ts` 的 `bootstrap()`）；直接推送空间由管理员再发一条 `policy` 命令把审批阶段清空（`stages: []`，`src/server/membership.ts` 接受零阶段，现有用例也这样做）；成员经 `invite` 与 `accept_invite` 两条命令加入，与界面上邀请、接受是同一条写路径。
- 直接推送空间在本阶段只是「零审批阶段的空间」，合并仍走变更请求；推送即进入主干的命令由 [ADMIN-US-261](../../archive/collaboration/ADMIN-US-261-direct-push-to-main.md) 交付，届时夹具不变。
- 角色的权限组合取计划「角色与显隐」的五个预设：管理员 = 六项；合并者 = read、edit、comment、review、merge；编辑者 = read、edit、comment；审核者 = read、comment、review；只读成员 = read。本故事交付时协作包还没有角色常量，组合放在 `scripts/dev/accounts.mjs`（`accounts.spec.mjs` 已对照 `packages/rx-collaboration/src/model.ts` 的 `permissions`），夹具从它取。ADMIN-US-227 在协作包新增 `src/roles.ts` 之后，由 ADMIN-US-241 把种子、角色夹具、`/__fixture` 里审核者的权限与服务端初始管理员改为引用那一份，取值不变，与本故事「`/__fixture` 原样保留」不冲突。
- 种子：`scripts/dev/accounts.mjs` 的 `memberAccounts` 加合并者；`scripts/dev/prepare.mjs` 的 `prepareDevelopment()` 今天只初始化 `deployedWorkspace`（`deploy/scripts/lib/paths.mjs`），改为再初始化一个稳定键的直接推送空间。幂等靠现有机制：`initialize()` 对同一稳定键返回既有空间且不重置策略；清空审批阶段的 `policy` 命令带 `expectedVersion: 1`，策略被改过之后命令以 `stale` 被拒，种子把 `stale` 当作已处理、其他错误照常报错；`ensureMemberships()` 只给还不是有效成员的账号发邀请。
- 开发导航（`scripts/dev/dashboard.mjs`、`dashboard.html`）的账号表来自 `developmentAccounts`，合并者随之出现；第二个空间要另加一行。

**共享助手与负例**

- `e2e/collaboration.spec.ts` 文件内的私有函数 `login`、`logout`、`api`、`act`、`rest`、`rpc`、`state`、`anotherDevice` 与编辑区操作（`createRecord`、`listRecords` 等）移到 `e2e/support/`（新增）并导出，原用例改为引用，断言不改。
- `api()` 就是绕过界面的入口：以页面里的会话向 `/collaboration-api/workspaces/:团队/:应用/commands` 发命令。负例助手断言两件事：响应是 403 与错误码 `forbidden`（`src/server/handler.ts` 的状态码映射）；命令前后经只读投影读到的空间状态（分支、版本、主干头、变更请求）相同。被拒的命令不写审计。后续每条按角色隐藏入口的故事都用它写负例。
- 今天「推送」对应 `task`（建分支，`src/server/tasks.ts` 要求 edit）与 `upload`（上传版本）两条命令，「合并到主干」对应 `merge`（要求 merge），「生成合并预览」对应 `candidate`；`candidate` 只接受变更请求作者（有 edit）或有 merge 的成员（`src/server/governance.ts` 的 `candidateGuards()`），审核者带冲突选择调用即被拒。[ADMIN-US-229](ADMIN-US-229-explicit-push.md)、[ADMIN-US-261](../../archive/collaboration/ADMIN-US-261-direct-push-to-main.md) 改命令形态时，负例换成新命令，助手不变。
- 双账号是两个浏览器上下文（现有用例已有 `browser.newContext()` 的写法），断网用上下文的 `setOffline()`（现有用例已有）；同账号第二标签页是同一上下文的 `newPage()`，现有用例里没有，是新写法。三者收成助手后供 [ADMIN-US-232](ADMIN-US-232-needs-attention-divergence-uncertain-session.md)、[ADMIN-US-250](ADMIN-US-250-local-consistency-multi-tab-undo-boundary.md)、[ADMIN-US-252](ADMIN-US-252-offline-start.md) 使用。
- 让命令入口返回错误：用浏览器上下文的 `route()` 拦截发往 `/collaboration-api/workspaces/*/*/commands` 的接下来 n 次请求，按参数返回 503 或 500，不转发到命令入口，所以空间状态不变；撤销拦截后恢复正常。供 [ADMIN-US-232](ADMIN-US-232-needs-attention-divergence-uncertain-session.md)（服务暂不可用与自动重发）、[ADMIN-US-240](ADMIN-US-240-first-use-guidance-empty-states.md)（失败的首次推送）写失败路径。

**非零冲突合并**

- AC#4 跑在需要审核的空间、用现有界面：编辑者的变更请求在「数据变更」页签的「三方合并预览」里出现冲突（`src/client/pr-view.ts` 用 `mergeRecords()` 预览，每处冲突给「采用来源」「保留目标」「自定义」三种选择）。选择控件只对作者（有 edit）或有 merge 的成员出现（同文件的 `canManage`），与服务端口径一致。选择后生成合并预览，审核者批准，合并者合并。合并者的修改可经 `act()` 预先合入主干，不必走界面。
- 用例标题注明承载 ADMIN-US-211 AC#3。[ADMIN-US-228](ADMIN-US-228-terminology-switch-e2e-migration.md) 换术语、[ADMIN-US-255](ADMIN-US-255-readable-diff-conflict-resolution.md) 换界面时只改定位，不删用例。

**三端比对**

- AC#7 用 Playwright 的 JSON 报告核对：现有配置已支持用 `ADMIN_E2E_REPORT` 输出报告；只比较 `react`、`angular`、`vue` 三个项目的用例标题集合与结果，出现跳过或缺项即失败；只在已部署目标下运行的项目（`rls`、`otp-*`、`smoke-*`）与 ADMIN-US-226 的验证项目不参与比较。

**三端对称**

- 本故事没有三端各写一份的代码：用例、助手、夹具都只有一份，三端的差别只在 Playwright 项目的 `baseURL`。

## 实现文件

- `packages/rx-collaboration/scripts/e2e-fixtures.mjs` —— 增加角色夹具路由：五个账号、两个空间、成员关系与验证码，可按需追加不属于任何空间的账号
- `packages/rx-collaboration/scripts/deployed-fixtures.mjs` —— 已部署目标同样提供角色夹具
- `packages/rx-collaboration/scripts/browser-server.mjs` —— 接入角色夹具路由，拓扑不变
- `rx-admin-template/apps/fullstack-e2e/playwright.config.ts` —— 三个项目纳入外壳用例目录；输出供三端比对的报告
- `rx-admin-template/apps/fullstack-e2e/e2e/collaboration.spec.ts` —— 私有助手移出，断言不改
- `packages/rx-collaboration/src/e2e/fixtures.testing.ts` —— 增加角色夹具与追加账号的类型与取用函数
- `rx-admin-template/apps/fullstack-e2e/e2e/support/`（新增）—— 共享助手：登录、双账号、第二标签页、断网、让命令入口返回错误、绕过界面的命令与读取、负例断言
- `rx-admin-template/apps/fullstack-e2e/e2e/shell/`（新增）—— 三端共用的外壳用例目录；首批放助手自检、非零冲突合并、绕过界面负例
- `rx-admin-template/apps/fullstack-e2e/project.json`（新增）—— 全栈用例项目 `rx-admin-template-fullstack-e2e`：`implicitDependencies` 为三端应用与 `admin-collaboration`，`e2e` 目标（含 `edge` 配置）从协作包搬来，说明写明它是三端全栈用例入口
- `packages/rx-collaboration/project.json` —— 去掉 `e2e` 目标，`e2e-deployed` 不变
- `rx-admin-template/AGENTS.md`、`rx-admin-template/scripts/check-requirements.mjs`、`rx-admin-template/scripts/check-requirements.spec.mjs` —— 产品成员加上 `fullstack-e2e`（先补门禁夹具）；需求 [README](../../README.md)「产品归属与校验」与 [CONVENTIONS](../../CONVENTIONS.md)「多应用产品归属」同批改写成员清单
- `rx-admin-template/requirements/decisions.md` —— D-11 第 5 条里的入口名随之改为全栈用例项目
- `rx-admin-template/scripts/dev/accounts.mjs` —— 增加合并者账号与五个角色的权限组合
- `rx-admin-template/scripts/dev/accounts.spec.mjs` —— 先写红测试：五个角色、合并者的权限组合
- `rx-admin-template/scripts/dev/prepare.mjs`、`rx-admin-template/scripts/dev/prepare.spec.mjs` —— 初始化第二个空间并幂等地清空审批阶段（`stale` 视为已处理）
- `rx-admin-template/scripts/dev/dashboard.mjs`、`rx-admin-template/scripts/dev/dashboard.html`、`rx-admin-template/scripts/dev/dashboard.spec.mjs` —— 开发导航列出第二个空间
- `rx-admin-template/deploy/scripts/lib/paths.mjs` —— 增加直接推送空间的稳定键
- `rx-admin-template/requirements/verification-report.md` —— 记录基座、角色夹具与首批外壳用例的复验入口

## References

- [同步、空间与分支体验重做：方案与实施计划](../../plans/sync-workbench-redesign-tasks.md)
- [协作共享契约](../../collaboration-contract.md)：C04（冲突选择与合并预览）、C06（主干唯一写入入口）；[下一版规则](../../collaboration-contract.md#下一版规则)
- [决策记录](../../decisions.md)：D-10 第 5 条、D-11 第 5 条、D-12、D-15、D-17、D-23
- [ADMIN-EPIC-006](../../epics/ADMIN-EPIC-006.md)
- 前置：[ADMIN-US-217 协作服务生产部署与运维闭环](ADMIN-US-217-production-deployment-operations.md)
- 前置：[ADMIN-US-220 协作服务只部署 Supabase 即可运行](ADMIN-US-220-supabase-only-deployment.md)
- 前置：[ADMIN-US-224 团队库接入标准 Supabase 适配器：身份核对、成员授权快照与按权限显隐](ADMIN-US-224-team-database-standard-grants.md)（一次性栈与「栈上只有产品迁移」的核对）
- 相关旧故事：[ADMIN-US-211 三方冲突检测与合并预览](ADMIN-US-211-three-way-conflict-preview.md)（AC#3 由本故事的非零冲突合并用例承载）
- 同批：[ADMIN-US-269 旧 AC 连续性对照表与证据入口校验](ADMIN-US-269-ac-continuity-table-evidence-check.md)（登记本故事首批外壳用例承载的旧 AC）
- 后续：[ADMIN-US-226 阶段 0 技术验证与平台缺口立项](ADMIN-US-226-tech-validation-platform-gap-stories.md)、[ADMIN-US-227 同步工作台内核、三端同名绑定与顶栏同步组](ADMIN-US-227-sync-workbench-kernel-bindings-header.md)（角色常量）、[ADMIN-US-228 术语一次切换与协作用例迁移](ADMIN-US-228-terminology-switch-e2e-migration.md)、[ADMIN-US-241 角色预设与成员管理](ADMIN-US-241-role-presets-member-management.md)、[ADMIN-US-255 看得懂的差异与冲突处理](ADMIN-US-255-readable-diff-conflict-resolution.md)
- 用到追加账号与错误注入的故事：[ADMIN-US-232](ADMIN-US-232-needs-attention-divergence-uncertain-session.md)、[ADMIN-US-240](ADMIN-US-240-first-use-guidance-empty-states.md)、[ADMIN-US-242](ADMIN-US-242-role-based-visibility.md)、[ADMIN-US-244](../../archive/collaboration/ADMIN-US-244-self-serve-team-space-lifecycle.md)、[ADMIN-US-245](ADMIN-US-245-role-based-invite-landing-card.md)
- [验收台账](../../verification-report.md)
