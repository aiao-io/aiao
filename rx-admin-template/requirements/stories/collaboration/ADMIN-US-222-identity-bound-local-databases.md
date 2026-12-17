---
id: ADMIN-US-222
title: 本机库按账号隔离：工作台库与团队库按身份命名并绑定
status: Done
priority: High
epic: ADMIN-EPIC-005
created: 2026-11-28
updated: 2026-12-17
tags: [admin, local-first, identity, isolation, rx]
dependsOn: [ADMIN-US-201]
capabilities: [rx:US-035, rx:US-040]
---

# 用户故事：本机库按账号隔离

## 作为/我想要/以便

**作为** 在同一台设备上用不同账号登录 Admin 的使用者
**我想要** 每个账号打开自己的本机工作台库与团队库，库记住它属于谁，换了账号就换库
**以便** 上一个账号的本机资产、活动记录与草稿不会出现在下一个账号面前，也不会以下一个账号的身份被导入团队任务

## 背景

- [D-10](../../decisions.md#d-10全站登录与全局会话) 第 4 条：本机工作台库与团队库按账号隔离，同一浏览器换账号看不到上一个账号的本机数据；方向见 [D-11](../../decisions.md#d-11supabase-接入走平台标准层) 第 4 条。
- 平台 [US-035](../../../../requirements/stories/core/US-035-identity-bound-local-database.md)（Done）提供按身份命名与绑定：`getAiaoRxIdentityDatabaseName(base, identity)` 得到 `<base>-<16 位摘要>`，名字里不含用户 id；`AiaoRxOptions.identity` 让库记住身份、打开时核对，对不上抛 `AiaoRxIdentityMismatchError`、不动本地数据、不自动改绑。
- 平台 [US-040](../../../../requirements/stories/core/US-040-restore-identity-binding.md)（Done）让恢复归档核对身份绑定：别的身份的备份在提交之前被拒，目标保持原样。
- 产品尚未部署：改库名不涉及线上用户的数据；上线之后再改，就要给真实设备写迁移。

## 范围边界

### In Scope

- 工作台库名 = `getAiaoRxIdentityDatabaseName(三端 app.config.json 的 dbName, 当前身份)`，并以同一身份开启 `identity` 绑定。身份的 `scope` 与适配器报告的口径逐字相同（Supabase 项目 URL 的 origin），`subject` 为登录用户 id。
- 团队库开启同一身份的 `identity` 绑定；库名继续区分团队与应用，并满足 sqlite-wasm idb VFS 的库名上限。
- 生产代码不再从 `@aiao/rx-test` 取库名。e2e 每个浏览器上下文仍各用一个库：自动化环境（`navigator.webdriver`）下改用一个短的基础名，保证加上 17 字节身份后缀之后仍在 sqlite-wasm 的库名上限内（原来的隔离名本身就有 36 字节）。
- 换账号时不再沿用旧账号的库：账号菜单退出会按 ADMIN-US-234 清除当前账号在此设备的工作台副本与本机记录；新账号登录后整页载入目标地址，按新身份打开自己的库。被移出工作台与会话自然失效仍锁定并保留原副本。更早版本的设备共用旧库依照 D-11 第 4 条不打开、不迁移、不删除。
- 连接前恢复入口与备份导出按当前账号的库工作；本机数据导入（[ADMIN-US-204](ADMIN-US-204-local-context-explicit-import.md)）读的是当前账号的工作台库。
- 旧的设备共用库（`admin-workbench`、`admin-workbench-ng`、`admin-workbench-vue`）直接弃用：不再打开、不迁移、也不删除，留在浏览器存储里。需要旧数据的人在升级之前用现有的备份导出带走。
- Angular / React / Vue 同一行为、同一组 e2e。

### Out of Scope

- 账号退出后的本机数据清理由 ADMIN-US-234 规定；更早版本留下的旧库处置仍依 D-11 第 4 条。
- 本机库加密：本故事防的是误混，不是同一台设备上的其他人读盘。
- 会话层本身的替换：见 [ADMIN-US-223](ADMIN-US-223-platform-supabase-session.md)，身份取自平台会话层的当前用户。

## 约束

旧的设备共用库直接弃用、工作台审计身份不变，两条都以 [D-11](../../decisions.md#d-11supabase-接入走平台标准层) 第 4 条为准：

1. **旧的设备共用库直接弃用**：不打开、不迁移、不删除。产品尚未部署，受影响的只有开发者本机的数据；「预览后导入」要新增旧库探测、三端导入横幅与专门造旧库的 e2e 设施，「归第一个登录的账号」会把数据交给偶然先登录的人。
2. **工作台审计身份不变**：`createdBy` / `updatedBy` 继续写 `'userId'`。库已按账号分开，归属由库本身表达，不需要靠审计字段区分。

## 验收标准

| #   | 前置条件                                    | 操作                                      | 预期结果                                                                                                                                     | 状态 |
| --- | ------------------------------------------- | ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 账号 A 登录                                 | 打开工作台并录入数据                      | 库名由 A 的身份派生；库记下 A 的身份                                                                                                         | ✅   |
| 2   | 同一浏览器里 A 退出、B 登录                 | 打开工作台、搜索与 Dashboard；再以 A 登录 | B 看不到 A 的数据；退出清除 A 的本机副本，A 重新登录后未推送数据不恢复，云端已同步内容可重新载入                                             | ✅   |
| 3   | 以 A 的身份打开 B 的库（篡改配置或库名）    | 打开                                      | 报身份不匹配，不读不写，本地数据不动                                                                                                         | ✅   |
| 4   | 两个标签页都以 A 打开，其中一个退出并换成 B | 另一个标签页继续操作                      | 它随之回到登录页或换到 B 的库；换之前的写入只落在 A 的库，没有写进 B 的库                                                                    | ✅   |
| 5   | A 打开过团队任务                            | 换成 B 后打开同一团队的任务               | 打开 B 自己的团队库，B 读不到 A 的数据；经账号菜单退出换号时 A 的团队库已随退出清除（ADMIN-US-234），会话失效换号时 A 的团队库与草稿锁定保留 | ✅   |
| 6   | 本机有旧的设备共用库                        | 首次登录并打开工作台                      | 打开的是按身份命名的新库；旧库不被打开、不被改写、也不被删除                                                                                 | ✅   |
| 7   | 有账号 A 导出的备份档                       | 在 A 下恢复；在 B 下恢复                  | A 下恢复进 A 的库；B 下恢复被拒（备份属于另一个账号），B 的库保持原样                                                                        | ✅   |
| 8   | 三端                                        | 跑本故事与既有的 e2e                      | 结果一致；各浏览器上下文的库互不相通；生产代码不再从 `@aiao/rx-test` 取库名                                                                  | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- AC#1：三端 `apps/{react,angular,vue}/src/app/rx/setup_rx.spec.ts` 的「工作台库按账号隔离（ADMIN-US-222）」：库名是应用库名加身份摘要、库声明这份身份，名字里没有账号 id，sqlite-wasm 的 idb 文件系统打得开；默认按全局会话本机记下的身份建库，首屏之前不联网。
- AC#2、#6：三端 e2e [`account-isolation.spec.ts`](../../../packages/collaboration/e2e/app/account-isolation.spec.ts) 的 AC#1/#2/#6：B 登录后工作台列表、搜索与 Dashboard 都是空库，A 的副本已随 A 的退出清除；A 换回来未推送的数据不恢复，副本按同一个库名重新载入；任一时刻本上下文里只有当前账号那一个按身份派生的库，没有以基础名本身命名的库。`setup_rx.spec.ts` 另证不是自动化测试时基础名就是应用配置的库名、未登录时的占位实例也不用旧的设备共用库名；代码里没有打开、迁移或删除旧库的路径。
- AC#3：协作包 [`team-database.spec.ts`](../../../packages/collaboration/src/client/team-database.spec.ts)「以别的身份打开已绑定的团队库」：连接报 `AiaoRxIdentityMismatchError`，草稿原样保留；工作台库声明同一份身份（AC#1 的用例），核对由平台 US-035 承担。
- AC#4：三端 e2e `account-isolation.spec.ts` 的 AC#4：一个标签页退出，另一个随之回到登录页；换成 B 之后另一个标签页打开的也是 B 的库，A 的数据只在 A 的库里。三端根组件发现会话换了人就重新载入页面。
- AC#5：`team-database.spec.ts`「每个账号一个团队库」与「身份的主体不是作用域里的用户时不打开」；[`session.spec.ts`](../../../packages/collaboration/src/client/session.spec.ts)「按用户取库身份」：会话换了人或已退出时按会话失效拒绝，协作界面不替别人打开团队库。
- AC#7：三端 e2e `account-isolation.spec.ts` 的 AC#7：同一账号在全新的浏览器上下文里恢复成功；B 恢复 A 的备份被拒，提示「这份备份属于另一个账号」，B 仍是空库、A 的数据不变。三端 `backup/backup-ops.spec.ts` 覆盖这条提示的中英文；拒绝本身由平台 US-040 在提交之前做。
- 首屏身份对不上：三端 e2e `account-isolation.spec.ts`「首屏不知道是谁」：缓存授权被清掉、本机会话仍有效时原地刷新，门禁确认出账号后换到它自己的库，数据都在；三端 `shell/auth-gate.spec.ts` 覆盖门禁的放行、重新载入与去登录页；协作包 `session.spec.ts` 覆盖连不上 Auth 时沿用缓存授权、不退出。
- AC#8：三端各自跑完整的 `react-e2e` 用例集，结果一致；`setup_rx.spec.ts` 证每个浏览器上下文一个短基础名（sessionStorage 里的同一个键），按身份派生之后仍在 sqlite-wasm 的库名上限内；三端生产代码不再引用 `@aiao/rx-test`。

复验：`pnpm nx run-many -t test e2e -p rx-admin-template-react rx-admin-template-angular rx-admin-template-vue rx-admin-template-react-e2e rx-admin-template-angular-e2e rx-admin-template-vue-e2e` 与 `pnpm nx run admin-collaboration:test`。

## 技术笔记

- 库名长度：sqlite-wasm idb VFS 的库名上限约 41 字节（根 roadmap「零散收尾项」第 6 条），按身份派生的名字比基础名多 17 字节；三端基础名最长是 `admin-workbench-vue`（19 字节），在上限内。团队库名要同时区分团队、应用与身份，按同一上限设计；协作包已有的长度校验（`teamDatabaseNameLimit`）保留到平台 US-237 的库名校验接手。
- D-03 里三端各自的默认数据库名（`admin-workbench` / `admin-workbench-ng` / `admin-workbench-vue`）是按身份派生库名的基础名；三端各自的偏好前缀仍按设备共用（外观与布局偏好不涉及业务数据）。
- 三端都是根组件在启动时同步建库并注入（React 顶层、Angular `provideAiaoRx`、Vue `provideAiaoRx`），登录页也挂在同一个根下。所以不改注入结构：启动时用会话缓存下的身份与公开配置同步算出库名；没有身份时建一个不注册本地适配器的占位实例，谁误连它都会当场报错，而登录门禁之外本来就没有页面会连库。登录成功后整页载入目标地址，换号即换库。
- React 的搜索页 loader 与布局路由的登录门禁并行执行，改成先等门禁放行再连库。
- 首屏的身份与门禁确认出的账号对不上时整页重新载入：工作台库在首屏之前按本机记下的身份建好，本机没记下身份（例如缓存授权被清掉）或记的是别人时，三端门禁在确认身份之后重新载入，按确认出的账号建库。根组件的跟随只管本页之后的换号——Angular 的阻塞式首次导航、React 的布局 loader 都在根组件订阅之前就确认完了，Vue 在门禁之后才建库。确认身份时请求被刷新打断不算会话失效（ADMIN-US-201 的口径：连不上 Auth 不清缓存授权），否则下一次载入会落在占位库上。
- 登录页随入口一起加载、不拆懒加载分包：登录成功后整页载入目标地址，那次页面加载不会再取登录页；协作的离线外壳只缓存本次页面加载取过的资源，离线时缓存授权过期（C01）要打得开登录页。三端 `login-route.spec.ts` 守着这条约束。

## 实现文件

- `rx-admin-template/apps/{react,angular,vue}/src/app/rx/setup_rx.ts` — 工作台库名与身份绑定；`team-database.ts` — 团队库工厂声明身份
- 三端登录页（登录成功后整页载入目标地址）与根组件（会话换了人就重新载入）；三端登录门禁（`shell/auth-gate.ts`，首屏身份与确认出的账号对不上时重新载入）；React 搜索页 loader 先等登录门禁；三端路由的登录页随入口一起加载
- 三端 `backup/backup-ops.ts`、`i18n/page-messages.ts` — 备份属于另一个账号时的提示
- `rx-admin-template/packages/collaboration/src/client/session.ts` — `databaseIdentity()` / `databaseIdentityFor()`；`team-database.ts` — 团队库按身份打开；`mount.ts` — 协作界面按会话身份开团队库
- `rx-admin-template/apps/react-e2e/src/account-isolation.spec.ts` — 三端共用的 e2e；`apps/react-e2e/auth/e2e-auth-server.mjs` — 模拟认证服务按邮箱签发不同账号

## References

- [平台 US-035 每个身份一个本地库](../../../../requirements/stories/core/US-035-identity-bound-local-database.md)
- [Supabase 接入标准化计划](../../plans/supabase-standardization-tasks.md)
- [ADMIN-EPIC-005](../../epics/ADMIN-EPIC-005.md)
