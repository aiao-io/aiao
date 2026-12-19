---
id: US-916
title: Supabase 开发配套包：@aiao/supabase-dev
status: Done
priority: High
epic: epic-018-server-public-packages
created: 2026-12-08
updated: 2026-12-19
tags: [supabase, dev-tooling, bootstrap, e2e, server, packaging]
---

# 用户故事：Supabase 开发配套包

## 作为/我想要/以便

**作为** 在本地搭 Supabase 开发与验收环境的产品维护者
**我想要** 把 admin-template 的开发配套沉淀成公共包 `@aiao/supabase-dev`——迁移 + 稳定键幂等初始化（预置账号/角色口令，重复执行保留已有数据）、一次性隔离栈 e2e（起栈 → 装迁移 → 跑验收 → 删除）与开发导航（服务状态、测试账号与验证码、常用命令，只监听 127.0.0.1）
**以便** 每个 Supabase 产品的本地联调不再各写一套初始化与验收脚本

## 解决的问题

Admin 协作包的 `bootstrap.ts`（幂等初始化）与 `scripts/e2e-own-stack.sh`（一次性隔离栈）、产品根的 `scripts/dev/services.mjs` 与开发导航已验证了本地整套开发环境的组织方式。这些脚本散在产品目录里，新产品与闭源企业平台需要同样的能力时只能复制改造。

## 立项

2026-12-18 owner 拍板：开源发布到 npm `@aiao` 作用域，Admin 在同一个 PR 里改用本包、删掉原脚本，仓库里不留两份。排在 [roadmap 批次 23](../../roadmap.md#批次-23supabase-适配器与-admin-协作包) 主线第 2 步。

## 范围边界

### In Scope

- **包结构**：`packages/supabase-dev`（发布名 `@aiao/supabase-dev`），导出初始化、隔离栈与导航三块工具，预置数据经参数/夹具注入
- **幂等初始化**：迁移 + 服务角色口令 + 稳定键初始化（工作台/账号/权限），以唯一约束/原子 upsert 落库；重复或并发执行保留已有数据、不产生重复记录
- **一次性隔离栈**：起栈 → 按调用方给的安装集装 SQL（Admin 是平台日志同步 SQL 加产品迁移，Admin D-36）→ 跑验收 → 删除；失败路径同样清理（exit/signal 处理），不依赖共享测试库，跑完无残留
- **开发导航**：服务状态、测试账号与最新验证码、连接信息、常用命令；只监听 127.0.0.1 并校验 Host 头（拒绝非本地主机名，防 DNS rebinding），不进入构建产物
- **固定端口**：端口登记一处，被占用时报错不换号
- **Admin 同 PR 改用**：协作包的初始化与一次性隔离栈、产品根的开发服务脚本改从本包导入，原实现删掉；三端全栈用例照常经一次性栈运行

### Out of Scope

- 生产部署与发布预演流水线（deploy/ 相关留在各产品）
- 托管 Supabase 项目的账号与密钥管理
- 三端前端开发服务器（各产品自带）

## 验收标准

| #   | 前置条件           | 操作                                                | 预期结果                                                                                   | 状态 |
| --- | ------------------ | --------------------------------------------------- | ------------------------------------------------------------------------------------------ | ---- |
| 1   | 干净环境           | bootstrap 连续执行两次，并同时启动两个 bootstrap    | 结果一致：迁移幂等，稳定键初始化不产生重复账号/组织/权限；修改已预置数据后重跑，修改被保留 | ✅   |
| 2   | 一次性隔离栈脚本   | 起栈 → 装迁移 → 验收 → 删除；另跑一次迁移失败的路径 | 成功与失败两条路径都跑完即删、无残留；共享测试库不受影响                                   | ✅   |
| 3   | 开发导航           | 启动，并用非本地 Host 头访问                        | 只监听 127.0.0.1 且拒绝非本地 Host 头；展示服务状态、测试账号与验证码、常用命令            | ✅   |
| 4   | 全新 checkout      | 从零执行整套                                        | 可跑通；端口被占用时报错不换号                                                             | ✅   |
| 5   | 生产构建产物       | 扫描产物                                            | 开发导航与其测试账号/验证码数据不在产物中                                                  | ✅   |
| 6   | Admin 改从本包导入 | 跑 Admin 的开发脚本单测与三端全栈用例（一次性栈）   | 全部通过；协作包与产品根 `scripts/` 里不再有初始化、隔离栈与开发导航实现的副本             | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- 包：`packages/supabase-dev`（`@aiao/supabase-dev`，0.0.30，`js-lib`，零依赖，Node 端；子入口 `./sql` 只用 WebCrypto 与标准库，Edge Function 里也能导入），进 Nx release 的 `packages/*`、`requirements/package-graph.json`（role `tool`）与 `requirements/api-baseline/supabase-dev.json`。单测 `src/*.spec.ts`；真实 PostgreSQL 验收 `scripts/postgres.mjs`。复验：`pnpm nx run-many -t lint test build typecheck -p supabase-dev`、`pnpm nx run supabase-dev:test-postgres`。
- AC#1 ✅：`test-postgres` 在一次性 postgres 容器上按稳定键初始化（`ensureRows` 的 `INSERT … ON CONFLICT (<稳定键>) DO NOTHING` 加 `rolePasswordStatement` 设服务角色口令，整体在 `withBootstrapLock` 的事务级咨询锁里）连续执行两次、再同时启动两个：只有第一次插入，账号与工作台没有重复；改过的预置行重跑后保持；服务角色能用口令登录。首轮实跑暴露了并发 `ALTER ROLE` 的 `tuple concurrently updated`，因此加了咨询锁。单测 `src/sql.spec.ts` 覆盖语句形状（标识符加引号、取值全部参数化、列不一致与不合规标识符拒绝）、SCRAM 校验值与 RFC 5802 独立计算一致、口令明文不进 SQL；`src/accounts.spec.ts` 覆盖测试账号在 Auth 里的幂等准备（已有的保留 ID、只重新确认邮箱）。迁移本身的幂等由各产品的安装流程保证（Admin 是安装清单，ADMIN-US-281），本包不重写。
- AC#2 ✅：`runIsolatedStack`（`src/isolated-stack.spec.ts`）：成功路径按顺序执行后删栈；必需步骤（装迁移）失败时后面的步骤不再执行、照样删栈；非必需步骤失败时其余核对照常执行、一次报全；起栈失败、删栈失败都报成失败；收到 SIGINT / SIGTERM 先删栈再按信号退出、只删一次。`test-postgres` 用真实容器各跑一次成功路径与迁移语法错误的失败路径：两条路径跑完容器与匿名卷都不在了，「共享库」容器里的数据不受影响。
- AC#3 ✅：`src/tools.spec.ts`「开发导航服务」：`listenLoopback` 只在 127.0.0.1 上监听；`evil.example`、`127.0.0.1.nip.io:<端口>` 与端口不符的 Host 一律 403，`localhost` / `[::1]` 通过；只接受 GET 与 HEAD；响应不缓存、不带来源、CSP 限制脚本与嵌入；重置只接受同源 POST、拒绝并发；服务状态、验证码（收件服务按标题取最新一封）与渲染出错的应答。Admin 的导航页内容（服务清单、测试账号与验证码、连接信息、常用命令）仍由 `scripts/dev/dashboard.mjs` 注入，`dashboard.spec.mjs` 照常通过。
- AC#4 ✅：固定端口部分已验——`checkPorts` 并行检查、一次报全，被占用时报出占用者且不换号（`src/tools.spec.ts`「固定端口」），开发导航经 `listenLoopback` 监听固定端口、被占用时报错退出。全新检出从零执行整套：新建的 worktree（没有 `node_modules`、构建产物与 `deploy/local/.env.local`）上 `pnpm install --frozen-lockfile` 之后 `pnpm nx dev rx-admin-template`：生成本地环境文件、起本地 Supabase 栈、按安装清单装好、初始化工作台并让其余测试账号经邀请加入，开发导航（4209）、协作命令服务（8088 的 `/health`）与 React / Angular / Vue / 店面四个开发服务器（4206～4208、4210）都就绪；整套还开着时再跑 `pnpm nx run rx-admin-template:dev-ports`，两个固定端口都报出占用进程与目录、写明不会切换端口并以非零退出，开着的开发导航不受影响。
- AC#5 ✅：静态边界已查——三端应用（`rx-admin-template/apps/*/src`）与协作包客户端源码里没有 `@aiao/supabase-dev`、`scripts/dev` 的引用，也没有测试账号邮箱；开发导航只在 `scripts/dev/dashboard.mjs` 里装配，`@aiao/supabase-dev` 只被 Node 端脚本与协作包服务端（`service-role.ts` 用 `./sql` 子入口）导入。生产构建产物逐文件扫描：`pnpm nx run-many -t build --projects=rx-admin-template-angular,rx-admin-template-react,rx-admin-template-vue,rx-admin-template-storefront --skip-nx-cache` （Angular 两个应用按 production 配置，React / Vue 为 Vite 生产构建）之后，逐个文件查测试账号邮箱的域 `admin-template.local`、开发导航页标题、本地收件服务（`inbucket` 与它的端口）、`@aiao/supabase-dev`、`scripts/dev` 与建测试账号的 `ensureAuthUsers`，三端与店面的全部产物里一处都没有。
- AC#6 ✅：Admin 改用本包、删掉原实现：`scripts/dev/lifecycle.mjs`、`mail.mjs`（及其用例）删掉，`check-ports.mjs` 只留 Admin 的端口清单，`dashboard.mjs` 的导航服务、模板渲染与探测改从本包导入，`accounts.mjs` 的 `ensureAuthUsers` 改为本包导出；协作包 `service-role.ts` 的 SCRAM 实现删掉、改用 `@aiao/supabase-dev/sql`，`scripts/e2e-own-stack.sh` 换成 `e2e-own-stack.mjs`（编排用 `runIsolatedStack`，起栈、删栈仍用 `docker/supabase-ci-*.sh`）。`pnpm nx run rx-admin-template:dev-test`、协作包 `src/server` 与 `tests/` 的单测、`admin-collaboration:build-server` / `build-edge` / `lint` / `typecheck` 与 `rx-admin-template:lint` 通过；`admin-collaboration:test-integration`（服务角色口令改走本包后，契约栈与服务角色用例照常以 SCRAM 校验值设口令并登录）通过（高负载下撞时限的三份读路径用例单独重跑通过）。三端全栈用例由 PR #12 的 CI 验证（提交 15c6cafe）：`ci / test (rx-adapter-electron +23)` 里 `rx-admin-template:dev-test` 全部通过；`ci / e2e (admin angular …)`、`(admin react …)`、`(admin vue …)` 各片与各自的 `-en` 分片、`ci / e2e (admin storefront …)` 与 `(admin storefront-en …)` 各片、`ci / e2e (admin fullflow-angular 1/1)`、`(admin fullflow-react 1/1)`、`(admin fullflow-vue 1/1)` 都在 `e2e-own-stack.mjs`（`runIsolatedStack` 编排）起的一次性栈上全部通过，安装集核对通过、删栈没有报错，Playwright 汇总只有 passed，没有 flaky 与重试；重跑 benchmark 后 `ci / gate` 的「Compare admin fullstack E2E results」（`framework-parity.mjs` 比对各片报告）通过：三端全栈用例的文件、标题与结果一致。按提交 15c6cafe 的树 grep，协作包与产品根 `scripts/` 里没有初始化、隔离栈与开发导航的实现副本（Host 校验、CSP、收件箱读取、端口探测、模板渲染、SCRAM 都从本包导入）；余下的 SIGINT / SIGTERM 处理只停各自的服务。说明：协作包的 `bootstrap.ts` 是 Admin 自己的部署命令行（`CollaborationRepository.initialize` 里的咨询锁是工作台初始化自己的，不是本包 `withBootstrapLock` 的副本）（安装清单、数据模式登记、配额与工作台初始化都是产品领域逻辑），留在产品里，只把通用的口令设置换成本包。

## 技术笔记

- 来源：`rx-admin-template/packages/collaboration/src/server/bootstrap.ts`、`rx-admin-template/packages/collaboration/scripts/e2e-own-stack.sh`、`rx-admin-template/scripts/dev/services.mjs` 与开发导航（同目录的 `dashboard.mjs`、`dashboard.html`），已在 main
- 依赖 Supabase CLI 本地栈；收件服务（inbucket）与 Studio 由 CLI 栈自带，不要求自托管栈
- 导航页数据只走 127.0.0.1，验证码从本地收件服务读取，不进构建产物

## 实现文件

- `packages/supabase-dev/` — 新包
- `rx-admin-template/scripts/dev/`、`rx-admin-template/packages/collaboration/scripts/e2e-own-stack.sh`、`rx-admin-template/packages/collaboration/src/server/bootstrap.ts` — 抽出后删减，改从包导入

## References

- [US-708 设备间会话](US-708-p2p-peer-session.md)（一次性隔离栈 e2e 的先例口径）
