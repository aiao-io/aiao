---
id: US-345
title: 协作包交付测试入口、全栈环境命令与 Edge 函数
status: In Progress
priority: High
epic: epic-019-collaboration-package-delivery
created: 2026-12-31
updated: 2027-01-02
tags: [collaboration, packaging, testing, deploy]
---

# 用户故事：协作包交付测试入口、全栈环境命令与 Edge 函数

## 作为/我想要/以便

**作为** 在别的仓库里用协作包的应用开发者
**我想要** 从协作包的 tgz 里拿到测试助手、起全栈测试环境的命令和可以直接部署的 Edge 函数
**以便** 不检出 aiao 仓库，也能给自己的应用写测试、跑全栈用例、部署上线

## 背景

打包时会去掉 `./testing*` 入口；起测试环境的脚本、Edge 函数与回滚说明都不在包里。aiao-media 因此手工抄了一份测试助手，Admin 模板则直接引用协作包的源码目录、编译产物和 Nx 任务。模板搬走之后，后一种做法行不通。

## 范围边界

### In Scope

- 包的入口按其他平台包的约定声明，普通 Node 脚本可以直接加载
- `./testing*` 入口随包交付，正式入口引用到它们就打包失败
- 起停一次性 Supabase 栈、命令服务与夹具的命令，带上它用到的 docker 文件；应用可以传入自己的安装目录、夹具与服务
- 预先构建好的协作函数、本机运行它的主服务、迁移的回滚说明
- 部署核对里只查协作包自己安装过程的部分，移到协作包的集成用例

### Out of Scope

- 把协作包发布到 npm
- 把测试入口当成稳定接口：不兼容的改动写进 README 的升级表，不保证兼容
- 应用自己的 Edge 函数怎么构建

## 验收标准

| #   | 前置条件                             | 操作                                 | 预期结果                                                                    | 状态 |
| --- | ------------------------------------ | ------------------------------------ | --------------------------------------------------------------------------- | ---- |
| 1   | 本仓库里构建过协作包                 | 用普通 Node 脚本加载 `./server`      | 加载成功；三端的开发、构建与单测照旧用源码，e2e 用构建产物                  | ✅   |
| 2   | 仓库外的空项目，装了 tgz 与可选 peer | 导入每个测试入口                     | 都能用；没装这些 peer 的应用照常安装和构建                                  | ✅   |
| 3   | 正式入口引用了测试文件               | 打包                                 | 失败并点名                                                                  | ✅   |
| 4   | 应用换用带测试入口的包               | 构建应用                             | 产物里没有测试代码，样式体积不变                                            | ✅   |
| 5   | 仓库外的应用，机器上有 Docker        | 用包里的命令起全栈环境并跑浏览器用例 | Node 与 Edge 两种模式都通过；状态文件不写进 `node_modules`                  | ⚠️   |
| 6   | 部署演练                             | 部署协作函数                         | 只复制包里构建好的文件，不调用本仓库的 Nx 任务，不挂载 `packages/` 下的目录 | ✅   |
| 7   | 部署核对原有的 31 项检查             | 逐项对照                             | 每一项都有归属：留在应用的只用公开入口，移走的写明新位置且仍在运行          | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据（复验命令都是 `pnpm nx run rx-collaboration:pack-consumer`，CI 的 extras job 跑它；规则的反例另有单测）：

- AC#1：加载成功见 `packages/rx-collaboration/tests/built-output.spec.ts`「普通 Node 按包名加载脚本与 Playwright 用的入口」（`pnpm nx test rx-collaboration`，CI 的 test job 跑它）。用源码见 `rx-admin-template/scripts/dev/collaboration-source.spec.mjs`「Angular 的每种构建都用协作包的源码」「React、Vue 的开发服务器、正式构建与用例构建都用协作包的源码」与「三端的单测都用协作包的源码」三条（`pnpm nx run rx-admin-template:dev-test`）。Playwright 用例取的是 `dist`，README「[装进别的仓库](../../../packages/rx-collaboration/README.md#装进别的仓库)」写明了哪边用哪一份。标准原来写的是 e2e 也用源码，改定见拆分计划的 [K9](../../../rx-admin-template/requirements/plans/standalone-repository-tasks.md#产品负责人的决策)。
- AC#2：`scripts/audit/collaboration-consumer.mjs` 打一个包，装进仓库外的两个空项目。装了可选 peer 的那个，`./testing` 在 vitest 里载入并使用，其余的在普通 Node 里载入；没装的那个，正式入口逐个载入并打包，每个命令都能起动。应用为别的事装着别的版本的 TypeScript、Playwright 与 happy-dom 时，严格核对 peer 也不冲突。
- AC#3：`packages/rx-collaboration/tests/package-manifest.spec.ts` 的「测试助手与夹具只能从 ./testing* 入口走到」。反例有隔着正式文件引用、命令按需载入、引用测试入口自己、只在类型声明里引用、读夹具文件、地址不以点开头、按包名引用，每条都报出入口与经过的文件。
- AC#4：同一个脚本核对应用的产物里没有测试助手；在每份测试助手里各加一个没用过的类名，应用的 Tailwind 生成的样式一个字节都不变。
- AC#6：部署验收 `admin-deploy-acceptance.yml` 在全新的预演栈上九步全过（[运行 52996179396](https://github.com/onemoon/aiao/actions/runs/52996179396)）。打好的函数、本机主服务与回滚说明都随包交付，部署脚本从 `./server` 的 `deploymentFiles()` 取位置、只复制。守着它的检查：
  - 包里缺了哪份就打包失败（`packages/rx-collaboration/tests/package-manifest.spec.ts`「缺任何一份部署用的文件都报出」），装进仓库外的项目后都找得到（`pack-consumer`）；
  - 部署脚本、compose 文件再引用 `packages/` 下的目录或协作包的 Nx 任务，模板的越界检查就失败（`pnpm nx run rx-admin-template:boundary-check`，T16 的登记已清空）；
  - 协作包还在本仓库里时，Nx 目标的 `dependsOn` 先构建它。脚本里常见的几种引用写法都认得，漏了依赖会报出（`rx-admin-template/deploy/scripts/build-prerequisites.spec.mjs`）。改用装好的包之后这几条依赖随 T32 去掉。
- AC#7：31 项都有归属，见下面的「部署核对的 31 项检查」。留在模板的 18 项与新加的 `installSetVerified`，在干净的预演栈上逐项通过（部署验收 `admin-deploy-acceptance.yml`，[运行 53002148096](https://github.com/onemoon/aiao/actions/runs/53002148096)，九步全过）；移走的 13 项由协作包与订单包的集成用例接着跑。

还没通过的：

- AC#5：**等 CI 跑绿**。范围里写的「应用可以传入自己的安装目录、夹具与服务」，服务这一项由 T11 补上了，带服务的一遍现在由管理台模板的独立安装检查跑，还没有在 CI 上跑过，跑绿之前这一条不算满足。
  - 守着它的检查：`pnpm nx run rx-admin-template:standalone-check`（[check.mjs](../../../rx-admin-template/scripts/standalone/check.mjs)），要 Docker，CI 的 standalone job 跑它，`gate` 把它算进必过项。它把模板复制到仓库外，装上协作包的 tgz，用包里的命令起栈，带着模板自己的安装目录、夹具与商城服务跑浏览器用例，Node 与 Edge 两种命令入口各一遍。每一遍跑完都核对没有往装好的协作包里写过东西：留下的报出是哪个文件；状态文件在删栈时就会被删掉，这种写完又删的报出是哪个目录（`rx-admin-template/scripts/standalone/stages.spec.mjs`、`scripts/audit/lib/directory-snapshot.spec.mjs`）。
  - 应用自己的服务写在 `E2eApp.services` 里，和协作服务同一种模式地起：Node 模式在本进程里，Edge 模式每个服务单独一个函数容器，只拿到公开的配置。写错的项在起栈之前报出：`packages/rx-collaboration/tests/e2e-app.spec.ts`；起停与转发：`packages/rx-collaboration/tests/e2e-services.spec.ts`。本仓库的模板用它起商城服务。
  - 命令 `rx-admin-collaboration-e2e` 随包交付，带着栈的 compose 文件与脚本；用法见 README「[在一次性栈上跑全栈用例](../../../packages/rx-collaboration/README.md#在一次性栈上跑全栈用例)」。
  - 仓库外的项目装上 tgz，用它起全栈环境跑协作包自己的浏览器用例，Node 与 Edge 两种命令入口都通过；跑完装好的包一个文件都没变，栈的状态文件写在临时目录并已删掉。这一遍不带应用自己的服务。复验：`pnpm nx run rx-collaboration-e2e:e2e-packed`，要 Docker，CI 不跑。核对后来加严了，写完又删的也算，加严之后还没有重跑过。
  - 包里的命令缺了文件、装好之后去找宿主仓库的 `docker/`，都会报出：`packages/rx-collaboration/tests/stack-command.spec.ts`（`pnpm nx test rx-collaboration`）与 `pack-consumer`。
  - 本仓库的两个 e2e 项目也用这个命令；模板再引用协作包的 `scripts/`，越界检查就失败（T15 的登记已清空）。

## 部署核对的 31 项检查

原来都在 `rx-admin-template/deploy/scripts/migration-check.mjs`。判断去留只看一条：不起整套预演栈、只用一个临时库就能查的，是协作包自己的安装过程，移走；要整库导出、Auth、PostgREST，或查的是这一次部署装出来的库，留下。

**留在模板的 18 项**：`secondRunSucceeded`、`teamRoleInherited`、`callerGrantsBothScopes`、`ordersAndCartReadable`、`teamReadsReadable`、`noOrderDenialDuringUpgrade`、`memberCommandsAudited`、`workspaceLogsSeeded`、`fullDumpIdentical`、`productDumpIdentical`、`catalogIdentical`、`dataUnchanged`、`rlsOnEveryProductTable`、`noProductTableInRealtimePublication`、`realtimeMessagePolicies`、`readChecksVerifyEmail`、`readOnlyGuardOnEveryProjection`、`serviceRoleIsRestricted`。脚本只引用公开入口 `@aiao/rx-collaboration/server`。另加一项 `installSetVerified`：两次安装之后各跑一遍公开的 `verifyInstallSet()`，都没有偏差。

为此 `@aiao/rx-collaboration/server` 多公开了 `teamScripts`，即安装时执行的团队 SQL 清单。模板的发布清单自己从平台的清单推出要装哪几份团队 SQL，有一条用例核对它与协作包真正执行的那份一致；协作包的那份原来是按路径载入构建产物拿到的。不公开它，这条用例就只能把同一条规则再推一遍，两边不一致时查不出来。

**移走的 13 项**。CI 的「test (integration)」任务跑这些用例，本机用 `pnpm nx run rx-collaboration:test-integration`、`pnpm nx run rx-admin-template-orders:test-integration`。表里「窗口」是协作包的 `src/server/install-window.integration.spec.ts`，走部署命令；「安装」是同目录的 `install.integration.spec.ts`；「商城」是模板的 `packages/orders/src/shop-recovery.integration.spec.ts`。

| 原来的检查                                                                                                               | 新位置                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `injectedFailuresRolledBack`                                                                                             | 窗口「安装命令在 %s 之后注入失败」，新写：看命令的退出状态。直接调函数的在安装「在 %s 之后注入失败」                              |
| `teamSqlInstalled`                                                                                                       | 窗口「整次首次安装期间不停查」的后半：团队 SQL 七个文件都在                                                                       |
| `memberCommandsGuardedDuringInstall`                                                                                     | 窗口「整次首次安装期间不停查」「整次升级期间不停查」，新写。只数安装的 SQL 执行期间查的次数。「这个轮询报得出缺口」证明它不是空过 |
| `teamMemberRulesAdmin`                                                                                                   | 窗口「初始化建出的团队存着 Admin 的成员规则」；`verifyInstallSet()` 也查                                                          |
| `memberCommandsOpen`                                                                                                     | 安装「已装好的库再走安装步骤、在每个团队 SQL 文件提交之后中断」；`verifyInstallSet()` 也查                                        |
| `teamSqlRerunKeepsAdminGrants`、`teamTamperDetectedAndRestored`                                                          | 安装「重跑团队 SQL 01～07」，商城「直接重跑团队 SQL」（新写）                                                                     |
| `upgradeHalfDetected`、`installSetAfterUpgradeHalf`                                                                      | 窗口「手工只执行平台升级的那一半」，商城「平台升级只做了一半」。原有的用例只重跑迁移，这两条重走整个安装步骤                      |
| `systemTablesRerunDetected`、`installSetAfterRecovery`、`dataUnchangedAfterRecovery`、`workspaceLogsHiddenAfterRecovery` | 窗口「误跑平台的系统表脚本」，商城「误跑系统表脚本」，同上                                                                        |

首次安装的那次轮询原来就看不到东西：团队要等安装完、初始化工作台时才有，所以没有守卫可查。新用例把这一点写成断言，不当成「守卫一直都在」。

轮询看得见持续到下一次查询（几毫秒）的缺口，例如一份迁移删掉触发器、后面另一份才建回；同一份文件里提交之后马上建回的看不见。原来的检查也是这样。

移走之后少了一层：这些演练不再对着连着 PostgREST、Realtime 的整套栈做，预演栈上只剩首次安装与一次升级。

## 技术笔记

做法与先后见[拆分计划](../../../rx-admin-template/requirements/plans/standalone-repository-tasks.md)的 T05、T13、T15～T17。原来是四个入口。商城搬到管理台模板（ADMIN-US-293）时加了第五个 `./testing/fixtures`：夹具服务与应用扩展的类型，应用在自己的集成用例里用它；`./testing/server` 同时补上应用核对自己的迁移要用的助手。测试入口与正式代码放在同一个 tgz，是因为测试助手要改应用正在读的模块状态，分成两个包会各有一份。

包里只编译测试入口走得到的助手与夹具，连同它们要读的两份夹具文件（数据模式清单、主题样式）。`vitest`、`happy-dom`、`@playwright/test`、`typescript` 与 `@aiao/rx-adapter-pglite` 是可选 peer，前四个不限版本：范围写窄了，不用测试入口的应用也会因为自己的版本装不上。用法见[协作包 README「测试支持」](../../../packages/rx-collaboration/README.md#测试支持)。

**改写的旧验收**：[ADMIN-US-291](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-291-collaboration-in-other-repositories.md) AC#2 的「混进测试时打包失败」，由本故事 AC#3 接替：测试入口现在随包交付，混进用例、或正式入口与命令引用到测试文件时才失败。

## 实现文件

- `packages/rx-collaboration/package.json`、`project.json`、`tsconfig.package.json`、`scripts/package-manifest.mjs`、`scripts/package-references.mjs`、`scripts/pack.mjs`
- `scripts/audit/collaboration-consumer.mjs`、`scripts/audit/lib/directory-snapshot.mjs`、`rx-admin-template/scripts/standalone/stages.mjs`
- `packages/rx-collaboration/src/server/install-window.integration.spec.ts`、`rx-admin-template/packages/orders/src/shop-recovery.integration.spec.ts`、`rx-admin-template/deploy/scripts/migration-check.mjs`、`rx-admin-template/scripts/dev/collaboration-source.spec.mjs`
- `packages/rx-collaboration/src/server/package-files.ts`、`packages/rx-collaboration/supabase/functions/admin-collaboration/`
- `packages/rx-collaboration/scripts/`：`build-edge.mjs`、`e2e.mjs`、`e2e-own-stack.mjs`、`browser-server.mjs`、`e2e-fixtures.mjs`、`stack-directory.mjs`、`edge-runtime/`
- `packages/rx-collaboration/src/server.testing.ts`、`apps/rx-collaboration-e2e/`、`rx-admin-template/apps/fullstack-e2e/`
- `rx-admin-template/deploy/`：`scripts/deploy-local.mjs`、`scripts/local-stack.mjs`、`scripts/rollback-local.mjs`、`scripts/lib/stack.mjs`、`local/docker-compose.yml`
- `docker/supabase-ci-*.sh`、`docker/docker-compose.ci.yml`、`docker/ci/`

## References

- [epic-019](../../epics/epic-019-collaboration-package-delivery.md)
- [ADMIN-US-291](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-291-collaboration-in-other-repositories.md) — 协作包以文件交付的由来
