---
id: ADMIN-US-267
title: 本机工作台库下线
status: Done
priority: Medium
epic: ADMIN-EPIC-010
created: 2026-11-29
updated: 2026-12-07
tags: [admin, workbench, local-first, decommission, collaboration]
dependsOn:
  [
    ADMIN-US-204,
    ADMIN-US-222,
    ADMIN-US-234,
    ADMIN-US-239,
    ADMIN-US-246,
    ADMIN-US-247,
    ADMIN-US-268,
    ADMIN-US-237,
    ADMIN-US-242,
    ADMIN-US-250
  ]
capabilities: []
---

# 用户故事：本机工作台库下线

## 作为/我想要/以便

**作为** 用模板搭后台的开发者与部署者，以及升级前在这台设备上用过本机工作台的用户
**我想要** 工作台具备概览、搜索与命令面板、未推送修改的导出与云端重建和全部实体之后，本机工作台库与它的入口一起下线：原来的地址落到工作台的同名页面，旧数据原样留在设备上，不打开、不迁移、不删除，旧备份文件也不做任何处置；三端应用用例改跑全栈基座
**以便** 每个人只面对一份数据（共享工作台），外壳不再同时开两套库，也不会在我不知情时读取、上传或删除设备上的旧数据

## 背景

- **D-29 改写（2026-12-06）**：[D-29](../../decisions.md#d-29多标签页写入待确认请求与本机库下线按-git-的做法收口) 第 3 项拍板：产品还没上线，删去旧本机数据的过渡窗口与旧备份的处置；本机工作台库仍按 D-25 第 6 项的顺序下线，前置改为 [ADMIN-US-246](ADMIN-US-246-entity-space-declaration-schema-rollout.md)、[ADMIN-US-247](ADMIN-US-247-team-space-search-dashboard.md) 交付，以及 [ADMIN-US-268](ADMIN-US-268-backup-restore-cloud-reconcile.md) 收窄后的两项（未推送修改的可读导出、从云端重建）；下线时旧库照旧不打开、不迁移、不删除（D-11 第 4 条），这点不变。工作台副本同样不提供从备份文件恢复（268 不再有恢复），所以：AC#8 原位改写，侧栏「备份」进入工作台的导出页（268），没有任何从文件恢复的入口，`/local/backup` 落到工作台的导出页（与 AC#3 一致），不再断言「本机库的备份被拒」与「工作台的备份照常恢复」；AC#9 里「备份恢复（由 ADMIN-US-268 在工作台上复验）」改为工作台没有备份恢复、对应旧断言作废，随本机库删除；旧本机库导出的备份文件不做任何处置，不拒绝、不提示，也不需要「被拒并写明……」这类验收。依据 D-29 与 [C13](../../collaboration-contract.md#c13多标签页写入待确认请求与本机库下线) 的「本机工作台库下线与恢复」。状态保持 ⬜，dependsOn 不变（已含 246、247、268）。
- **实现落地（2026-12-07）**：本机工作台库已按计划下线（`/local/*` 与账号菜单入口撤下、退役模拟认证服务），AC 全部转 ✅，证据见各条。
- **D-28 改写（2026-12-03）**：[D-28](../../decisions.md#d-28线上同步与实体页减负) 把「从本机数据导入…」随实体页改版提前删去（ADMIN-US-238、ADMIN-US-239），本故事不再负责删它；本故事处理 `/local/*` 与账号菜单的本机库入口，接着把三端应用用例切到全栈基座。产品内从备份文件恢复副本的取舍由 ADMIN-US-268 单独评估，结论已由 D-29 给出：不提供文件恢复，下线依赖 268 收窄后的导出与云端重建两项；退出时的未推送修改保护按 ADMIN-US-234 验收。
- **D-25、D-26 改写（2026-12-01）**：改为「本机工作台库下线」。不再把旧本机数据搬入个人空间（[ADMIN-US-266](../../archive/collaboration/ADMIN-US-266-personal-space.md) 不交付），旧数据不迁移，按 D-11 第 4 条对旧设备共用库的做法不打开、不迁移、不删除；原来的引导卡、预览导入、只读保留与清除都取消，对应的 AC 原位改写成反向断言。以 [ADMIN-US-246](ADMIN-US-246-entity-space-declaration-schema-rollout.md)、[ADMIN-US-247](ADMIN-US-247-team-space-search-dashboard.md)、[ADMIN-US-268](ADMIN-US-268-backup-restore-cloud-reconcile.md) 交付为前提（D-25 第 6 项，阶段 0 的 V8、V9 已通过），不再需要产品负责人单独确认，也不是价值待证，删去解锁条件；dependsOn 去掉 266、加上 268。下线时删去本机库子树 `/local/…` 与账号菜单里的本机数据入口，不再保留「仅本机」实体的入口（下线之后没有仅本机的实体，246 的启动期校验已不接受）；三端应用用例改跑 ADMIN-US-225 的全栈基座，D-10 第 5 条的模拟认证服务退役。依据 [D-25](../../decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干)、[D-26](../../decisions.md#d-26外壳减负顶栏只留全局入口分支进底部状态栏推送与拉取合成一个按钮修改独立成页)、[C12](../../collaboration-contract.md#c12统一工作台主干写入与压缩合并)，处置见[改动清单](../../plans/unified-workbench-tasks.md)。
- 交付阶段：阶段 8（[统一工作台改动清单](../../plans/unified-workbench-tasks.md)「实施顺序」第 7 步）；归属 [ADMIN-EPIC-010](../../epics/ADMIN-EPIC-010.md)。开工前提：ADMIN-US-246（实体接入工作台，planning 成为工作台实体）、ADMIN-US-247（工作台的搜索、概览与命令面板）、ADMIN-US-268（工作台的导出与云端重建）都已交付；任一条未交付时不开工，本机库与它的入口保持现状。
- 承接的旧验收：[ADMIN-US-222](ADMIN-US-222-identity-bound-local-databases.md) AC#1 的「打开工作台并录入」改由共享工作台承载（本故事 AC#7），「库名由身份派生、库记下身份」继续成立（工作台副本同样按身份、工作台与应用派生），所以旧验收对照表里记为「保留」，去向列写明被本故事接替的部分（D-23）；旧故事保持 Done 留档，接替注记在本故事交付时加。[ADMIN-US-204](ADMIN-US-204-local-context-explicit-import.md) 的本机数据隔离与显式导入随本机库下线由本故事接替（统一工作台改动清单「已交付故事的接替」）。新批次里被本故事接替的 AC，在本故事交付的同一个 PR 里于原 AC 旁注明由本故事接替：[ADMIN-US-239](ADMIN-US-239-first-load-offline-import-local.md) 的「从本机数据导入…」已随 D-28 提前删去，移除回归在 239 的 AC#5～AC#8（`e2e/shell/local-import-removed.spec.ts`），不由本故事承接；[ADMIN-US-237](ADMIN-US-237-space-switcher-routes-restore.md) 的 AC#10、AC#12（账号菜单里的本机数据入口与本机库页面顶部横幅 `local-data-banner`）随 `/local/…` 子树删去，由本故事 AC#2、AC#3 承接；[ADMIN-US-234](ADMIN-US-234-device-only-content-protection.md)「此设备上的数据」里本机数据那一行（`device-data-row` 的 `data-row-kind` 取 `local`）删去，由本故事 AC#2 承接。222 的 AC#2～#6、#8 保留；其中 AC#6 所说 222 之前的设备共用库（库名就是应用配置的 `admin-workbench` 等）仍然不打开、不迁移、不删除，本故事对 222 之后按账号派生的本机库采用同一做法。
- 现状：三端 `apps/{react,angular,vue}/src/app/rxdb/setup_rxdb.ts` 的 `createWorkbenchDatabase()` 建出本机工作台库：库名是 `getRxDBIdentityDatabaseName(基础名, 身份)`，注册 `entities/workbench-entities.ts` 的 `ENTITIES`，装 history、活动索引与全文搜索，`context.userId` 是常量 `'userId'`，库级同步为 `SyncType.None`。[ADMIN-US-237](ADMIN-US-237-space-switcher-routes-restore.md) 把它移到 `/local/…` 子树（`/local/dashboard`、`/local/entities/…`、`/local/search`、`/local/backup`），入口在账号菜单，工作台占用站点根下的业务路由；ADMIN-US-246、247、268 交付后，实体、概览、搜索与命令面板、未推送修改的导出与云端重建在工作台都有着落，本机库不再承载工作台没有的能力（工作台副本不提供从备份文件恢复，D-29，本机库的备份恢复随下线一并退役）。
- 为什么不迁移：产品还没上云、没有存量用户（D-25 理由）。旧库也不能原地变成工作台副本或经备份恢复进工作台：平台的 `enableIfEmpty()` 以变更日志为空判定空库，旧库有内容时返回 `not_empty`；平台的 `importCommits()` 只在受版本控制的业务表一行都没有时才接受以云端根为起点的版本链（`packages/rxdb-plugin-working-tree/src/working-tree/import-command.ts`）；本机库的备份也不能恢复进工作台：工作台副本不提供从备份文件恢复（D-29，ADMIN-US-268 AC#2）。迁移只能逐条导入，D-25 决定不做。
- 规则依据：契约 [C12](../../collaboration-contract.md#c12统一工作台主干写入与压缩合并)「一个工作台」（本机工作台库下线之前移到单独的子树、入口在账号菜单，下线时连同子树删去）与它的被取代条文表（C01 修订第 ① 项「本机数据与各空间的本机副本、显式导入」在本机工作台库下线时删去）；D-25 第 6 项；[D-11](../../decisions.md#d-11supabase-接入走平台标准层) 第 4 条（旧设备共用库不打开、不迁移、不删除）；D-10 第 5 条（三端应用用例的模拟认证服务，在本故事交付时失效）。

## 范围边界

### In Scope

- 下线：外壳不再创建、打开或探测本机工作台库；`/local/…` 子树（`/local/dashboard`、`/local/entities/…`、`/local/search`、`/local/backup`）删去，打开这些旧地址重定向到工作台。备份旧地址转到概览
- 入口删去：账号菜单里本机数据的入口与本机库页面顶部横幅 `local-data-banner`（ADMIN-US-237 AC#10、AC#12）、「此设备上的数据」里本机数据那一行（ADMIN-US-234 的 `device-data-row`，`data-row-kind` 取 `local`）（「从本机数据导入…」已随 D-28 提前删去，移除回归见 ADMIN-US-239 AC#5～AC#8）、本机库子树的菜单与首页；外壳根上不再注入本机库，命令面板与菜单计数只读工作台
- 旧数据不处理：此设备上按账号派生的本机库不打开、不迁移、不删除，同 D-11 第 4 条对旧设备共用库的做法；不提供旧数据的过渡窗口与导出，旧本机库导出的备份文件也不做任何处置（工作台不提供从备份文件恢复，ADMIN-US-268 AC#2），下线之后不再有可以恢复它的页面
- 「仅本机」实体不再有入口：下线之后没有仅本机的实体，含提交通道不支持字段类型的实体由 ADMIN-US-246 的启动期校验判为配置错误，本故事不为它们保留本机库
- 换号判定不再依赖本机库：登录门禁与三端根组件改为与内核持有的身份比对，ADMIN-US-222 AC#4 的行为不变
- 三端应用用例（`apps/*-e2e`）改跑 ADMIN-US-225 的全栈基座，模拟认证服务退役；既有用例以工作台为数据面三端复验，首页入口、本机库概览的最近活动、本机库的备份恢复三类断言在旧验收对照表里登记去向（备份恢复的断言随本机库删除，D-29 之后工作台没有备份恢复，不在工作台上改写）
- 文档：应用 README、产品 README 与部署手册改写，模板的最小部署面是协作迁移加命令入口

### Out of Scope

- 把旧本机数据搬进工作台（引导卡、预览、导入、分批与续导）：D-25 取消，旧数据不迁移
- 旧数据的只读保留、导出与清除：D-25 取消，下线之后不再打开本机库，也不提供清除；旧库原样留在浏览器里，随用户清除站点数据一并消失
- 把旧库原地改造成工作台副本、把本机库的备份文件恢复进工作台：不做，平台限制见背景；工作台副本不提供从备份文件恢复（D-29）
- 旧数据的过渡窗口与旧备份文件的处置（拒绝、提示、导出入口）：D-29 删去，不做
- 个人空间与它的备份页：D-25 取消（ADMIN-US-266 不交付）；工作台的备份页（未推送修改的导出与说明）由 [ADMIN-US-268](ADMIN-US-268-backup-restore-cloud-reconcile.md) 交付
- ADMIN-US-222 之前的设备共用库：不打开、不迁移、不删除（222 AC#6 保留）
- 「仅本机」实体的另一个去处（单独的本机库、工作台里不进提交通道的实体）：不做；更多字段类型进入提交通道列在[后续需求](../../future-requirements.md)的候选
- 搜索、概览与命令面板在工作台的实现：[ADMIN-US-247](ADMIN-US-247-team-space-search-dashboard.md)；实体接入工作台：[ADMIN-US-246](ADMIN-US-246-entity-space-declaration-schema-rollout.md)；工作台的导出与云端重建：ADMIN-US-268
- 本机库子树与账号菜单入口的建立：[ADMIN-US-237](ADMIN-US-237-space-switcher-routes-restore.md)；本故事只删去它们

### 前置的平台能力

- 不依赖平台新能力：下线只删去本机库的入口、路由与注入，不连接、不探测、不删除旧库，所以不需要「不建库判断本机库是否存在」（根 [US-243](../../../../requirements/stories/adapter/US-243-local-database-exists-without-creating.md)，ADMIN-US-226 缺口 19）与适配器的 `dropStorage()`；也不再用只读实例与本机库的备份恢复，`capabilities` 因此为空。

## 验收标准

| #   | 前置条件                                                                                                                                                                       | 操作                                                                                                                                                              | 预期结果                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | 状态 |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---- |
| 1   | 下线已交付；账号甲在此设备的本机库里有升级前录入的记录；账号乙在此设备从没有过本机库                                                                                           | 甲登录进入工作台，刷新，断网再恢复，在工作台新增一条记录并推送；乙登录进入工作台                                                                                  | 两人都直接进入工作台，没有任何搬入、导入或「此设备有旧数据」的引导；工作台里没有本机库的记录，推送只带走新增的那一条，命令入口没有收到本机库的内容。甲的本机库没有被打开（用例记录 `indexedDB.open` 的库名，其中没有本机库），乙的设备上也没有新建本机库                                                                                                                                                                                                                                                                                                                                                                                                                 | ✅   |
| 2   | 下线已交付；甲在此设备的本机库里有记录                                                                                                                                         | 查看账号菜单、「此设备上的数据」、侧栏与命令面板                                                                                                                  | 账号菜单里没有本机数据的入口，也没有「搬入本机数据…」；任何页面都没有本机库的顶部横幅 `local-data-banner`；「此设备上的数据」只列工作台副本，没有 `data-row-kind` 为 `local` 的行；侧栏与命令面板里没有指向 `/local/…` 的条目；「从本机数据导入…」已随 D-28 删去，不在这里核对                                                                                                                                                                                                                                                                                                                                                                                           | ✅   |
| 3   | 下线已交付；分两次：在线；离线且此设备已载入过工作台                                                                                                                           | 依次打开 `/local/dashboard`、`/local/entities/<命名空间>/<实体名>`、`/local/search`、`/local/backup` 与 `/local`                                                  | 分别落到工作台的 `/dashboard`、`/entities/<命名空间>/<实体名>`、`/search`，备份旧地址与 `/local` 落到 `/dashboard`，地址变为工作台地址；离线时同样落到工作台的页面，可以浏览与编辑；整个过程本机库没有被打开                                                                                                                                                                                                                                                                                                                                                                                                                                                             | ✅   |
| 4   | 下线已交付；此设备上有甲按账号派生的本机库（有记录），还有 ADMIN-US-222 之前的设备共用库                                                                                       | 甲登录，在工作台编辑并推送，退出账号；再登录，在「此设备上的数据」移除工作台副本                                                                                  | 两个旧库都原样留在浏览器里：没有被打开、写入或删除（用例比对存储里的库名与内容）；移除只删工作台副本，确认框写明的项数只计工作台副本里未推送的修改，不提旧库                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | ✅   |
| 5   | 下线已交付；一份注册了含 JSON 字段实体的应用配置                                                                                                                               | 以这份配置启动三端应用                                                                                                                                            | 启动即报配置错误（ADMIN-US-246 的启动期校验），写明这个实体不能进工作台；没有创建任何数据库实例；外壳里没有可以承载它的本机库入口，不降级为只在本机运行                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | ✅   |
| 6   | 下线已交付；甲在同一浏览器开着两个工作台的标签页；工作台主干与甲的本机库里各有一条含同一关键词的记录                                                                           | 在一个标签页打开命令面板搜索该关键词，查看侧栏实体菜单的计数徽标；随后在同一浏览器退出甲、登录乙                                                                  | 命令面板只返回工作台的那条记录，计数徽标是工作台当前分支的数字；换成乙之后两个标签页都发现换号（与内核持有的身份比对，不再读本机库），乙看到的是自己的工作台副本，看不到甲的数据，行为与 ADMIN-US-222 AC#4 相同                                                                                                                                                                                                                                                                                                                                                                                                                                                          | ✅   |
| 7   | 下线已交付，默认应用配置；两种账号：此设备上从没有过本机库的账号、本机库里有升级前数据的账号                                                                                   | 各自在线打开原地址（`/`、`/dashboard`、一个实体页、`/search`、`/backup`）并在实体页录入一条记录；另在离线时打开原实体页地址，此设备载入过工作台与没有载入过各一次 | 两种账号打开原地址都进入工作台的对应页面（`/` 落到概览）；录入的记录在当前分支上并计入 ↑N，工作台副本按身份、工作台与应用派生并记下该账号的身份。此设备上不新建本机库；有旧数据的账号也没有本机数据的入口，旧库原样保留。离线时，载入过则原地址可打开并可编辑；没有载入过显示首次进入工作台需要联网，不空白、不报错，也不给出本机数据的入口                                                                                                                                                                                                                                                                                                                              | ✅   |
| 8   | 甲在此设备上有工作台副本与升级前的本机记录                                                                                                                                     | 查看侧栏并打开 `/backup` 与 `/local/backup`                                                                                                                       | 侧栏没有「备份」入口。备份旧地址转到概览，整个过程不打开旧库                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | ✅   |
| 9   | 三端（Angular / React / Vue）；下线已交付；ADMIN-US-002、ADMIN-US-003、ADMIN-US-101、ADMIN-US-102 现有的浏览器用例与 ADMIN-US-222 的换账号隔离用例已改在带命令入口的全栈基座上 | 以三个应用为目标运行同一份下线用例（界面语言中文与英文各一遍），以及以工作台为数据面的上述既有用例；运行需求门禁                                                  | 下线用例：旧地址的重定向、入口删去与旧库原样保留在三端结果一致，原地址在三端落到相同的工作台页面，任一端不一致即失败。既有用例：导航与实体可见性、录入与校验、关联选择与筛选、列设置与排序分组、刷新后数据仍在、搜索与命令面板、概览统计卡、语言切换、自定义页面与偏好、换账号隔离在三端逐条通过，断言不变，只换地址与定位；三类断言不在此列，已在旧验收对照表里逐行登记去向：首页的两个入口（首页下线）、概览的最近活动（工作台概览不提供，见 ADMIN-US-247）、备份恢复（D-29：工作台没有备份恢复，对应旧断言作废、随本机库删除，不在工作台上改写；导出与云端重建由 ADMIN-US-268 另行验收）。用例项目不再引用模拟认证服务；ADMIN-US-001、ADMIN-US-004 的需求门禁照常通过 | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据（In Review：AC 全部 ✅，硬依赖 ADMIN-US-234、ADMIN-US-242、ADMIN-US-246、ADMIN-US-250、ADMIN-US-268 尚未 Done。按 D-30 浏览器层只在 React 的中英文项目上验收；浏览器用例在 CI 的「Admin React e2e」工作流全量运行 47677265380 的 `react`、`react-en` 两个项目上通过）：

- 步骤一，用例基座：`apps/react-e2e/src/` 的既有用例搬到全栈基座 `rxdb-admin-template/packages/collaboration/e2e/app/`（`workbench.spec.ts`、`list-view.spec.ts`、`entity-table-layout.spec.ts`、`planning-domain.spec.ts`、`dashboard.spec.ts`、`i18n.spec.ts`、`admin-shell.spec.ts`、两份无障碍用例与 `account-isolation.spec.ts`），共享助手 `e2e/app/app-support.ts` 以 worker 级角色夹具的编辑者经全局登录页登录（每次签出新的验证码），在工作台的同名地址上跑，断言不变、只换地址与定位；`apps/{react,angular,vue}-e2e` 三个项目与模拟认证服务 `e2e-auth-server.mjs` 删去（D-10 第 5 条失效，决策记录已注明），用例由 `rxdb-admin-template-fullstack-e2e` 与「Admin React e2e」工作流运行（工作流跑协作包 `e2e/` 下的全部用例，`e2e/app/` 随之进入）。
- 搬家时工作台缺的行为一并补上（断言不改）：概览的连接状态、记录总数、空态与快捷操作，搜索每页条数跟随外壳偏好（ADMIN-US-247 的证据有详情）；同步按钮里看得见的上次检查时间移出按钮，满足 axe 的 label-content-name-mismatch。定位上的改动：工作台的侧栏标识（`space-*`）、实体标签按协作界面的写法（「分类 · 名称」）、只看实体页里的「N 条记录」（侧栏的未推送徽标也这样写）。
- 三类断言按 AC#9 删去、不在工作台上改写，旧验收对照表的去向如下：首页的两个入口（`workbench.spec.ts`「首页可选择打开工作台……」整条、`workbench.a11y.spec.ts`「首页 axe 零违规」整条、`dashboard.spec.ts` 与 `admin-shell.spec.ts` 里落在首页的断言）——首页下线、站点根落到概览；概览的最近活动（`dashboard.spec.ts`「最近活动按增删改时间倒序展示五条……」「语言切换同时更新活动、实体和时间……」整条及其余用例里的最近活动断言、`workbench.a11y.spec.ts`「Dashboard 最近活动有数据时 axe 零违规」、`planning-domain.spec.ts` AC#3 的最近活动）——工作台概览不提供（ADMIN-US-247）；备份恢复（`backup-restore.spec.ts` 全部、`planning-domain.spec.ts` AC#3 与 `i18n.spec.ts` 里的恢复步骤、`account-isolation.spec.ts` 的 AC#7）——D-29 之后工作台没有备份恢复，导出与云端重建由 ADMIN-US-268 另行验收。
- 步骤二，下线：三端路由表删去 `/local/…` 子树，`/local` 与 `/local/<段>` 交给旧地址的重定向页（协作包 `legacyWorkbenchPath()` 接管 `/local`，`/local` 到站点根、`/local/<段>` 到工作台的同名页面；React 的重定向页随工作台预取进离线缓存）；根组件不再创建、打开或注入本机库（三端 `rxdb/setup_rxdb.*`、本机库的概览、搜索、备份与开始页、本机库菜单与命令面板来源、`local-data-banner` 删去）；登录门禁不再拿本机库身份比对，三端根组件经协作包 `followSessionAccount()` 与本页持有的账号比对发现换号（`src/client/account-follow.ts`）；协作包的账号菜单删去本机数据入口，「此设备上的数据」删去 `data-row-kind="local"` 的行与「先去备份」，全部移除的确认框不提旧库；`mirror-dirty`、`repairing` 两种遮罩不再给本机数据的出路；文档：产品 README（共享工作台一节与升级说明、「接入一组新业务」）、三端应用 README 与部署手册的「最小部署面」改写。
- 下线用例 `e2e/shell/local-decommission.spec.ts`（全部带 `@bilingual`）：页面脚本加载之前在 IndexedDB 预置两个旧库（下线前按账号派生的本机库与 ADMIN-US-222 之前的设备共用库，内容含一条带关键词的记录），并包一层 `indexedDB.open`、`indexedDB.deleteDatabase` 记下页面打开与删除的库名。
- AC#1 ✅：用例「AC#1、AC#2、AC#6」：有旧库的甲与从没有本机库的乙都直接进入工作台，没有任何搬入、导入或「此设备有旧数据」的引导；刷新、断网再恢复照常；推送只带走新增的那一条（命令请求里没有旧库的记录）；页面打开的 sqlite 库只有各账号的工作台副本，旧库没有被打开或删除、内容不变。
- AC#2 ✅：同一用例：账号菜单与「此设备上的数据」没有本机数据的入口与行、没有从文件恢复的输入，页面没有 `local-data-banner`，侧栏没有指向 `/local` 的链接，命令面板没有 `/local` 的条目。单测：协作包 `src/client/account-menu.spec.ts`、`src/client/device-data.spec.ts`。
- AC#3 ✅：用例「AC#3、AC#7、AC#8」：在线依次打开 `/local/dashboard`、`/local/entities/assets/AssetCategory`、`/local/search`、`/local/backup`、`/local`，地址分别变为 `/dashboard`、`/entities/assets/AssetCategory`、`/search`、`/backup`、`/dashboard`（比对整段路径），并显示工作台的对应页面；离线（此设备载入过工作台）打开 `/local/entities/…` 与 `/local/search` 同样落到工作台、可录入；全程旧库没有被打开。单测：协作包 `src/client/space-directory.spec.ts`、React `src/app/router.spec.tsx` 的「本机工作台库下线」。
- AC#4 ✅：用例「AC#4」：甲编辑、推送、留下 2 项未推送、退出、再登录，在「此设备上的数据」移除工作台副本：只有工作台副本一行，确认框写明 2 项、不提本机库或设备共用库，移除成功；两个旧库没有被打开、删除，内容不变。
- AC#5 ✅：启动期校验由 ADMIN-US-246 AC#2 交付（三端 `app-config.spec.ts` 的「注册清单有误时工作台副本的模块一导入就失败……」，错误在创建任何数据库实例之前抛出、写明实体不能进工作台）；本机库子树与入口已删去（AC#2、AC#3 的用例），没有可以承载它的本机库。
- AC#6 ✅：用例「AC#1、AC#2、AC#6」：命令面板与搜索页只返回工作台的那条记录（旧库里有同一关键词），侧栏实体菜单的徽标是工作台当前分支的未推送数；同一浏览器两个标签页，一个退出甲、登录乙，另一个回到登录页、再打开时是乙的工作台副本。单测：协作包 `src/client/account-follow.spec.ts`，React `src/app/shell/auth-gate.spec.ts`。
- AC#7 ✅：用例「AC#3、AC#7、AC#8」：原地址落到工作台的对应页面，在实体页录入的记录计入 ↑N，此设备上不新建本机库；离线载入过工作台时原地址可打开并可编辑。从没载入过工作台的设备离线打开时显示首次进入需要联网（`space-unavailable` 的 `offline-first-entry`），由 `e2e/shell/offline-start.spec.ts` 与 `e2e/shell/space-session.spec.ts` 的 AC#5 用例覆盖，同一全量运行通过。
- AC#8 ✅：用例「AC#3、AC#7、AC#8」：侧栏「备份」进入站点根下的 `/backup`（工作台的导出页），`/local/backup` 落到同一页，备份页与「此设备上的数据」都没有文件输入、没有 `restore-input`，也没有对旧备份文件的提示；全程旧库没有被打开。
- AC#9 ✅（按 D-30 只在 React 上验收）：下线用例与 `e2e/app/` 的既有用例在全量运行 47677265380 的 `react`（既有用例与下线用例）、`react-en`（下线用例）上通过；用例项目不再引用模拟认证服务；ADMIN-US-001、ADMIN-US-004 的需求门禁（`node rxdb-admin-template/scripts/check-requirements.mjs`）照常通过。Angular、Vue 的宿主做了对称的删改，单测与生产构建通过，不作放行条件。
- 依赖 `/local` 的既有外壳用例已随下线改写（入口删去、旧地址落到工作台）：`device-data.spec.ts`、`local-import-removed.spec.ts`、`multi-tab.spec.ts`、`offline-start.spec.ts`、`permission-change.spec.ts`、`pull-landing.spec.ts`、`role-visibility.spec.ts`、`space-session.spec.ts`、`space-routes.spec.ts`、`sync-group.spec.ts`、`collaboration.spec.ts`；对应故事（ADMIN-US-234、ADMIN-US-237、ADMIN-US-239、ADMIN-US-230 等）里本机数据入口与横幅的断言由本故事接替。

## 交付阶段

1. 步骤一，用例基座：`apps/*-e2e` 改跑全栈基座，既有用例改以工作台为数据面、逐条改定位，三类断言在旧验收对照表登记去向；模拟认证服务退役。对应 AC#9 的既有用例部分。
2. 步骤二，下线：外壳不再创建或打开本机库，`/local/…` 子树与账号菜单入口删去（「从本机数据导入…」已随 D-28 删去），旧地址重定向，换号判定改读内核身份，文档改写。对应 AC#1～AC#8 与 AC#9 的下线用例。

开工条件：[ADMIN-US-246](ADMIN-US-246-entity-space-declaration-schema-rollout.md)、[ADMIN-US-247](ADMIN-US-247-team-space-search-dashboard.md) 交付，以及 [ADMIN-US-268](ADMIN-US-268-backup-restore-cloud-reconcile.md) 收窄后的两项（未推送修改的导出、云端重建）交付（D-29）。两步可以分开合入，步骤一可以先于步骤二；故事在步骤二之后才能标 Done。

## 技术笔记

未带前缀的路径相对协作包源码 `rxdb-admin-template/packages/collaboration/src/`；以 `apps/`、`packages/`、`rxdb-admin-template/` 开头的是仓库根路径，其中 `apps/*` 指 `rxdb-admin-template/apps/{react,angular,vue}`。

**不打开、不迁移、不删除**

- 下线之后外壳不调用 `createWorkbenchDatabase()`，不连接、不探测本机库。探测要连接一次（平台没有不建库的存在性判断，根 US-243），连接本身就是「打开」，所以不做；也不在 `localStorage` 记旧数据的状态。旧库按 D-11 第 4 条留在浏览器里，随用户清除站点数据一并消失。ADMIN-US-234「此设备上的数据」里本机数据那一行（`device-data-row`，`data-row-kind` 取 `local`）下线时删去，不改成「已下线」的只读行：这一行要显示项数与清除入口，列它就得打开旧库，与「不打开」冲突，清除又与「不删除」冲突（AC#2）。
- 用例怎样断言「没有打开」：在页面脚本加载之前包一层 `indexedDB.open` 记下库名，断言其中没有本机库的库名；「没有删除、没有写入」比对用例预先写入的库名与内容（AC#1、AC#4）。

**下线**

- 路由：`/local/dashboard`、`/local/entities/:namespace/:name` 与 `/local/search` 转到工作台的同名页面。`/local`、`/local/backup` 和 `/backup` 转到概览（AC#3、AC#8）。
- 根上的库：ADMIN-US-237 之后本机库只在 `/local/…` 子树里提供（React `app.tsx`、Angular `main.ts`、Vue `App.vue` 原来在根上调用 `setup_rxdb()` 并注入）。下线删去 `createWorkbenchDatabase()` 与子树的库注入；命令面板的记录来源（`shell/record-search.ts`）与菜单计数徽标只读工作台副本（ADMIN-US-247，AC#6）。
- 身份跟随：登录门禁 `shell/auth-gate.ts` 与三端根组件今天拿本机库的 `config.identity.subject` 与会话比对来发现换号（ADMIN-US-222）。没有本机库之后改为与内核持有的身份比对，222 AC#4 的行为不变（AC#6）。
- 菜单：本机库子树的菜单（`shell/workbench-menu.*` 的 `buildWorkbenchMenu()`）删去；首页 `pages/start-page.*` 若仍在本机库子树里，随之下线，它的「打开工作台」并入默认落点 `/`。工作台的备份页与入口已下线（ADMIN-US-268）。
- 随本机库删去的入口（交付的同一个 PR 里在对应 AC 旁注明由本故事接替）：账号菜单里本机数据的入口与本机库页面顶部横幅 `local-data-banner`（ADMIN-US-237 AC#10、AC#12）；ADMIN-US-234「此设备上的数据」里 `data-row-kind` 为 `local` 的那一行（见上一节）。
- 「仅本机」实体：下线之后没有仅本机的实体。ADMIN-US-246 的启动期校验已把含提交通道不支持字段类型的实体判为配置错误（不降级为只在本机），本故事不保留本机库来承载这类实体，也不另开入口（AC#5）。
- 离线：原 `/local/…` 地址在离线外壳的导航应答范围内，重定向到工作台的同名页面后同样在范围内；工作台完成首次载入后离线冷启动可用（AC#3、AC#7）。
- 文档：应用 README「这是单人、本地优先的 Web 应用」一段、产品 README 的运行说明与部署手册的最小部署面随之改写——下线后模板必须部署协作迁移与命令入口才能使用。升级说明写明本机库的旧数据不迁移：此设备上的旧库原样保留、不再打开，旧本机库导出的备份文件也没有恢复入口（工作台不提供从备份文件恢复，D-29）；不写旧数据的过渡窗口。

**用例**

- 基座：模拟认证服务 `apps/react-e2e/auth/e2e-auth-server.mjs` 对只读投影一律返回空、没有命令入口，撑不起工作台。`apps/react-e2e/src/` 的用例文件改跑 ADMIN-US-225 的全栈基座，三个应用用例项目照旧指向同一目录（`apps/angular-e2e/e2e.config.ts`、`apps/vue-e2e/e2e.config.ts`）；模拟认证服务与它的启动配置删去，D-10 第 5 条随之失效（统一工作台改动清单「开发与验收环境」）。
- 复验范围：`workbench.spec.ts`、`list-view.spec.ts`、`entity-table-layout.spec.ts`、`planning-domain.spec.ts`、`dashboard.spec.ts`、`i18n.spec.ts`、`admin-shell.spec.ts`、两份无障碍用例与 `account-isolation.spec.ts` 逐条改定位。三类断言按 AC#9 登记去向：`workbench.spec.ts` 与 `dashboard.spec.ts` 里首页入口的断言、`dashboard.spec.ts` 的最近活动两条、`backup-restore.spec.ts` 全部与 `planning-domain.spec.ts`、`i18n.spec.ts` 里的备份恢复步骤（D-29 之后工作台没有备份恢复，这些断言作废，随本机库下线删除，不在工作台上改写；工作台上的导出断言与云端重建的用例由 ADMIN-US-268 AC#8 承载）。
- 下线用例需要「升级前的本机库」：由用例直接向本机库写入记录，不经界面，再以下线后的应用登录（AC#1、AC#4）。

**三端对称**

- 下线是三端路由表、根组件与身份比对三处的删改，三端文件同名、改法相同；协作包里删去账号菜单的本机数据入口与读取本机库的登记。下线用例一份，跑三端。
- testid：本故事不新增；原计划里搬入、只读保留与清除用的 `local-data-card`、`local-data-import`、`local-data-later`、`local-data-dismiss`、`local-data-readonly`、`local-data-clear-confirm`、`account-local-data-migrate` 取消（从未实现）；ADMIN-US-237 为账号菜单本机数据入口登记的标识与本机库页面顶部横幅 `local-data-banner` 随入口删去；ADMIN-US-234 的 `device-data-row` 不再出现 `data-row-kind="local"` 的取值；ADMIN-US-239 为「从本机数据导入…」登记的标识随入口删去。AC#2 断言这些标识都不出现。
- 不新增服务端命令，不新增迁移。

## 实现文件

- `rxdb-admin-template/apps/react/src/app/rxdb/setup_rxdb.ts`、`rxdb-admin-template/apps/angular/src/app/rxdb/setup_rxdb.ts`、`rxdb-admin-template/apps/vue/src/app/rxdb/setup_rxdb.ts` —— 删去 `createWorkbenchDatabase()` 与本机库的建库参数
- `rxdb-admin-template/apps/react/src/app/router.tsx`、`rxdb-admin-template/apps/angular/src/app/app.routes.ts`、`rxdb-admin-template/apps/vue/src/app/router.ts` —— 删去 `/local/…` 子树，旧地址重定向到工作台的同名页面
- `rxdb-admin-template/apps/react/src/app/app.tsx`、`rxdb-admin-template/apps/angular/src/main.ts`、`rxdb-admin-template/apps/angular/src/app/app.ts`、`rxdb-admin-template/apps/vue/src/app/App.vue`、`rxdb-admin-template/apps/vue/src/app/app-layout.vue` —— 不再注入本机库；换号判定改读内核身份
- `rxdb-admin-template/apps/react/src/app/shell/auth-gate.ts`、`rxdb-admin-template/apps/angular/src/app/shell/auth-gate.ts`、`rxdb-admin-template/apps/vue/src/app/shell/auth-gate.ts` —— 身份比对不再依赖本机库
- `rxdb-admin-template/apps/react/src/app/shell/workbench-menu.tsx`、`rxdb-admin-template/apps/angular/src/app/shell/workbench-menu.ts`、`rxdb-admin-template/apps/vue/src/app/shell/workbench-menu.ts` —— 删去（本机库子树的菜单）
- `rxdb-admin-template/apps/react/src/app/pages/start-page.tsx`、`rxdb-admin-template/apps/angular/src/app/pages/start-page.ts`、`rxdb-admin-template/apps/vue/src/app/pages/start-page.vue` —— 若仍在本机库子树里，随之下线
- `rxdb-admin-template/apps/react/src/app/pages/collaboration-page.tsx`、`rxdb-admin-template/apps/angular/src/app/pages/collaboration-page.ts`、`rxdb-admin-template/apps/vue/src/app/pages/collaboration-page.vue` —— 删去向内核登记读取本机库的函数（文件若已由 ADMIN-US-237 移除，则在其接替位置删去）
- `rxdb-admin-template/packages/collaboration/src/client/account-menu.ts` —— 删去本机数据的入口；本机库页面顶部横幅 `local-data-banner`（ADMIN-US-237 交付，文件以 237 为准）随子树删去
- `import-anonymous.ts` 与控制器里读取本机库、导入的入口已随 D-28 删去（ADMIN-US-238、ADMIN-US-239），本故事不再改它们
- `rxdb-admin-template/packages/collaboration/src/client/device-data.ts`（由 ADMIN-US-234 新增）—— 删去 `data-row-kind` 为 `local` 的本机数据行
- `rxdb-admin-template/packages/collaboration/src/messages.ts` —— 删去本机数据入口与导入的词条
- `rxdb-admin-template/apps/react-e2e/src/` —— 既有用例改定位并改跑全栈基座；新增下线用例
- `rxdb-admin-template/apps/react-e2e/playwright.config.ts`、`rxdb-admin-template/apps/angular-e2e/e2e.config.ts`、`rxdb-admin-template/apps/vue-e2e/e2e.config.ts` —— 用例项目接到一次性栈
- `rxdb-admin-template/apps/react-e2e/auth/e2e-auth-server.mjs` —— 删去（模拟认证服务退役）
- `rxdb-admin-template/apps/react/README.md`、`rxdb-admin-template/README.md`、`rxdb-admin-template/deploy/README.md` —— 本机库下线与旧数据不迁移、最小部署面

## References

- [统一工作台改动清单](../../plans/unified-workbench-tasks.md)：拍板记录「本机工作台库」、信息架构的路由、开发与验收环境、实施顺序第 7 步；[同步、空间与分支体验重做：方案与实施计划](../../plans/sync-workbench-redesign-tasks.md)（阶段 8）
- [协作共享契约](../../collaboration-contract.md)：[C12](../../collaboration-contract.md#c12统一工作台主干写入与压缩合并)「一个工作台」与被取代条文表（C01 修订第 ① 项）
- [决策记录](../../decisions.md)：[D-25](../../decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干) 第 6 项；[D-11](../../decisions.md#d-11supabase-接入走平台标准层) 第 4 条（不打开、不迁移、不删除）；D-10 第 5 条（应用用例的认证服务）；D-03（数据库名与偏好前缀）；D-23
- [ADMIN-EPIC-010](../../epics/ADMIN-EPIC-010.md)
- 下线的前提（前置）：[ADMIN-US-246 实体接入工作台：声明、启动期校验与数据模式升级](ADMIN-US-246-entity-space-declaration-schema-rollout.md)、[ADMIN-US-247 工作台的搜索、概览与命令面板](ADMIN-US-247-team-space-search-dashboard.md)、[ADMIN-US-268 工作台的导出与云端重建](ADMIN-US-268-backup-restore-cloud-reconcile.md)
- 前置：[ADMIN-US-204 本地数据上下文隔离与显式导入](ADMIN-US-204-local-context-explicit-import.md)（本机数据隔离与显式导入，随本机库下线由本故事接替）
- 前置：[ADMIN-US-222 本机库按账号隔离：工作台库与团队库按身份命名并绑定](ADMIN-US-222-identity-bound-local-databases.md)（AC#1 由本故事接替；AC#4 的换号行为不变；AC#6 的设备共用库不受影响）
- 前置：[ADMIN-US-239 首次载入、离线浏览与从本机数据导入](ADMIN-US-239-first-load-offline-import-local.md)（「从本机数据导入…」已随 D-28 提前删去，移除回归在 239 的 AC#5～AC#8）
- 前置：[ADMIN-US-234 只在此设备的内容：退出拦截、导出与移除](ADMIN-US-234-device-only-content-protection.md)（「此设备上的数据」不列本机库）
- 前置：[ADMIN-US-237 进入共享工作台、路由与上下文恢复](ADMIN-US-237-space-switcher-routes-restore.md)（本机库子树与账号菜单入口，本故事删去）、[ADMIN-US-242 按角色显隐：菜单、路由、顶栏与页面入口同一口径](ADMIN-US-242-role-based-visibility.md)（功能权限表）、[ADMIN-US-250 本机一致性保护：多标签页、切换与拉取期间不写错分支、撤销边界](ADMIN-US-250-local-consistency-multi-tab-undo-boundary.md)（跨标签页通道）
- 相关：[ADMIN-US-226 阶段 0 技术验证与平台缺口立项](ADMIN-US-226-tech-validation-platform-gap-stories.md)（V8、V9 的结论；缺口 19「不建库判断本机库是否存在」本故事不再需要）、[ADMIN-US-225 三端全栈验收基座、角色预置账号与旧验收证据连续性](ADMIN-US-225-fullstack-acceptance-base-evidence-continuity.md)（全栈基座）、[ADMIN-US-269 旧 AC 连续性对照表与证据入口校验](ADMIN-US-269-ac-continuity-table-evidence-check.md)（旧验收对照表）、[ADMIN-US-238 实体页](ADMIN-US-238-team-space-entity-pages.md)、[ADMIN-US-227 同步工作台内核、三端同名绑定与顶栏同步组](ADMIN-US-227-sync-workbench-kernel-bindings-header.md)（testid 契约）
- 不交付：[ADMIN-US-266 个人空间](../../archive/collaboration/ADMIN-US-266-personal-space.md)（D-25 取消，本故事不再搬入个人空间）
- [后续需求](../../future-requirements.md)：更多字段类型进入提交通道（下线之后没有仅本机的实体）
- 复验的旧故事：[ADMIN-US-001 应用需求管理与结构门禁](../platform/ADMIN-US-001-application-requirements.md)、[ADMIN-US-002 应用标识与存储配置](../platform/ADMIN-US-002-application-configuration.md)、[ADMIN-US-003 完整客户端国际化接入](../platform/ADMIN-US-003-client-i18n.md)、[ADMIN-US-004 三端共用产品根需求与统一门禁](../platform/ADMIN-US-004-product-requirements.md)、[ADMIN-US-101 示例实体替换与元数据贯通](../domain/ADMIN-US-101-replace-sample-domain.md)、[ADMIN-US-102 自定义页面与导航扩展路径](../domain/ADMIN-US-102-custom-pages-navigation.md)
- 相关平台故事：[US-243 不建库判断本机库是否存在](../../../../requirements/stories/adapter/US-243-local-database-exists-without-creating.md)（下线之后不探测旧库，不需要它）
