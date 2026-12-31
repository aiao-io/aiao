---
id: US-345
title: 协作包交付测试入口、全栈环境命令与 Edge 函数
status: In Progress
priority: High
epic: epic-019-collaboration-package-delivery
created: 2026-12-31
updated: 2026-12-31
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
- 四个 `./testing*` 入口随包交付，正式入口引用到它们就打包失败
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
| 1   | 本仓库里构建过协作包                 | 用普通 Node 脚本加载 `./server`      | 加载成功；三端开发、单测与 e2e 照旧用源码                                   | ⚠️   |
| 2   | 仓库外的空项目，装了 tgz 与可选 peer | 导入四个测试入口                     | 都能用；没装这些 peer 的应用照常安装和构建                                  | ✅   |
| 3   | 正式入口引用了测试文件               | 打包                                 | 失败并点名                                                                  | ✅   |
| 4   | 应用换用带测试入口的包               | 构建应用                             | 产物里没有测试代码，样式体积不变                                            | ✅   |
| 5   | 仓库外的应用，机器上有 Docker        | 用包里的命令起全栈环境并跑浏览器用例 | Node 与 Edge 两种模式都通过；状态文件不写进 `node_modules`                  | ⚠️   |
| 6   | 部署演练                             | 部署协作函数                         | 只复制包里构建好的文件，不调用本仓库的 Nx 任务，不挂载 `packages/` 下的目录 | ✅   |
| 7   | 部署核对原有的 31 项检查             | 逐项对照                             | 每一项都有归属：留在应用的只用公开入口，移走的写明新位置且仍在运行          | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据（复验命令都是 `pnpm nx run rx-collaboration:pack-consumer`，CI 的 extras job 跑它；规则的反例另有单测）：

- AC#2：`scripts/audit/collaboration-consumer.mjs` 打一个包，装进仓库外的两个空项目。装了可选 peer 的那个，`./testing` 在 vitest 里载入并使用，另外三个在普通 Node 里载入；没装的那个，正式入口逐个载入并打包，每个命令都能起动。应用为别的事装着别的版本的 TypeScript、Playwright 与 happy-dom 时，严格核对 peer 也不冲突。
- AC#3：`packages/rx-collaboration/tests/package-manifest.spec.ts` 的「测试助手与夹具只能从 ./testing* 入口走到」。反例有隔着正式文件引用、命令按需载入、引用测试入口自己、只在类型声明里引用、读夹具文件、地址不以点开头、按包名引用，每条都报出入口与经过的文件。
- AC#4：同一个脚本核对应用的产物里没有测试助手；在每份测试助手里各加一个没用过的类名，应用的 Tailwind 生成的样式一个字节都不变。
- AC#6：部署验收 `admin-deploy-acceptance.yml` 在全新的预演栈上九步全过（[运行 52996179396](https://github.com/onemoon/aiao/actions/runs/52996179396)）。打好的函数、本机主服务与回滚说明都随包交付，部署脚本从 `./server` 的 `deploymentFiles()` 取位置、只复制。守着它的检查：
  - 包里缺了哪份就打包失败（`packages/rx-collaboration/tests/package-manifest.spec.ts`「缺任何一份部署用的文件都报出」），装进仓库外的项目后都找得到（`pack-consumer`）；
  - 部署脚本、compose 文件再引用 `packages/` 下的目录或协作包的 Nx 任务，模板的越界检查就失败（`pnpm nx run rx-admin-template:boundary-check`，T16 的登记已清空）；
  - 协作包还在本仓库里时，Nx 目标的 `dependsOn` 先构建它。脚本里常见的几种引用写法都认得，漏了依赖会报出（`rx-admin-template/deploy/scripts/build-prerequisites.spec.mjs`）。改用装好的包之后这几条依赖随 T32 去掉。

还没通过的：

- AC#1：加载成功有用例，见 `packages/rx-collaboration/tests/built-output.spec.ts`「普通 Node 按包名加载脚本与 Playwright 用的入口」（`pnpm nx test rx-collaboration`，CI 的 test job 跑它）。三端的页面与单测都取源码，但**「e2e 照旧用源码」不成立**：Playwright 用例按包名引用的 `./testing/e2e` 取的是 `dist`，README「[装进别的仓库](../../../packages/rx-collaboration/README.md#装进别的仓库)」写明了哪边用哪一份。「取源码」也只有 Angular 的三种构建有检查（`rx-admin-template/scripts/dev/services.spec.mjs`「Angular 的每种构建都用协作包的源码」那一条），React、Vue 的构建配置与三端的单测配置没有。拆分计划里没有剩下的任务补它；改标准还是改 e2e 的取法，要产品负责人在关闭本故事之前定，两种做法写在计划的[阶段 9](../../../rx-admin-template/requirements/plans/standalone-repository-tasks.md#阶段-9收尾)。
- AC#5：命令做完了，**应用自己的服务还不能由它起**：范围里写的「应用可以传入自己的安装目录、夹具与服务」只差服务这一项，它的字段由 T11 定义，等 T11 合入后补，补上之前这一条不算满足。已经做到的：
  - 命令 `rx-admin-collaboration-e2e` 随包交付，带着栈的 compose 文件与脚本；用法见 README「[在一次性栈上跑全栈用例](../../../packages/rx-collaboration/README.md#在一次性栈上跑全栈用例)」。
  - 仓库外的项目装上 tgz，用它起全栈环境跑协作包自己的浏览器用例，Node 与 Edge 两种命令入口都通过；跑完装好的包一个文件都没变，栈的状态文件写在临时目录并已删掉。复验：`pnpm nx run rx-collaboration-e2e:e2e-packed`，要 Docker，CI 不跑。
  - 包里的命令缺了文件、装好之后去找宿主仓库的 `docker/`，都会报出：`packages/rx-collaboration/tests/stack-command.spec.ts`（`pnpm nx test rx-collaboration`）与 `pack-consumer`。
  - 本仓库的两个 e2e 项目也用这个命令；模板再引用协作包的 `scripts/`，越界检查就失败（T15 的登记已清空）。
- AC#7：还没有开始，由 T17 补。

## 技术笔记

做法与先后见[拆分计划](../../../rx-admin-template/requirements/plans/standalone-repository-tasks.md)的 T05、T13、T15～T17。测试入口与正式代码放在同一个 tgz，是因为测试助手要改应用正在读的模块状态，分成两个包会各有一份。

包里只编译四个测试入口走得到的助手与夹具，连同它们要读的两份夹具文件（数据模式清单、主题样式）。`vitest`、`happy-dom`、`@playwright/test`、`typescript` 与 `@aiao/rx-adapter-pglite` 是可选 peer，前四个不限版本：范围写窄了，不用测试入口的应用也会因为自己的版本装不上。用法见[协作包 README「测试支持」](../../../packages/rx-collaboration/README.md#测试支持)。

**改写的旧验收**：[ADMIN-US-291](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-291-collaboration-in-other-repositories.md) AC#2 的「混进测试时打包失败」，由本故事 AC#3 接替：测试入口现在随包交付，混进用例、或正式入口与命令引用到测试文件时才失败。

## 实现文件

- `packages/rx-collaboration/package.json`、`project.json`、`tsconfig.package.json`、`scripts/package-manifest.mjs`、`scripts/package-references.mjs`、`scripts/pack.mjs`
- `scripts/audit/collaboration-consumer.mjs`
- `packages/rx-collaboration/src/server/package-files.ts`、`packages/rx-collaboration/supabase/functions/admin-collaboration/`
- `packages/rx-collaboration/scripts/`：`build-edge.mjs`、`e2e.mjs`、`e2e-own-stack.mjs`、`browser-server.mjs`、`e2e-fixtures.mjs`、`stack-directory.mjs`、`edge-runtime/`
- `packages/rx-collaboration/src/server.testing.ts`、`apps/rx-collaboration-e2e/`、`rx-admin-template/apps/fullstack-e2e/`
- `rx-admin-template/deploy/`：`scripts/deploy-local.mjs`、`scripts/local-stack.mjs`、`scripts/rollback-local.mjs`、`scripts/lib/stack.mjs`、`local/docker-compose.yml`
- `docker/supabase-ci-*.sh`、`docker/docker-compose.ci.yml`、`docker/ci/`

## References

- [epic-019](../../epics/epic-019-collaboration-package-delivery.md)
- [ADMIN-US-291](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-291-collaboration-in-other-repositories.md) — 协作包以文件交付的由来
