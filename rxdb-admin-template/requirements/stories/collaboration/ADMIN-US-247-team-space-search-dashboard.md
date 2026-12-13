---
id: ADMIN-US-247
title: 工作台的搜索、概览与命令面板
status: Done
priority: Medium
epic: ADMIN-EPIC-007
created: 2026-11-29
updated: 2026-12-06
tags: [admin, workbench, search, dashboard, command-palette, collaboration]
dependsOn:
  [ADMIN-US-226, ADMIN-US-227, ADMIN-US-231, ADMIN-US-238, ADMIN-US-242, ADMIN-US-250, ADMIN-US-256, ADMIN-US-265]
capabilities: [rxdb:US-306, rxdb:US-702]
---

# 用户故事：工作台的搜索、概览与命令面板

## 作为/我想要/以便

**作为** 工作台的成员（含只读成员）
**我想要** 在工作台里搜索记录、看一页概览、用命令面板跳转，范围就是我当前所在的这条分支
**以便** 工作台的数据和原来本机库里的一样好找，不会搜到本机库或上一条分支的内容；本机工作台库因此可以下线

## 背景

- **2026-12-11 拍板（同日更新）**：概览的快捷操作（宿主的入口与「搜索记录」）删去不回；按实体的记录数统计卡、记录总数与空态同日按用户要求找回（统计卡随注册实体自动派生，相关 AC 与用例照旧），但统计卡区不写「记录数」标题与「当前分支」说明，卡片直接列出。契约表与 README 里 `dashboard-quick-actions` 与 `dashboard-metrics-scope` 保持删除。
- **D-25、D-26 改写（2026-12-01）**：改为工作台的搜索、概览与命令面板，是本机工作台库下线（[ADMIN-US-267](ADMIN-US-267-migrate-local-data-into-personal-space.md)）的前提（D-25 第 6 项）；阶段 0 的 V8（含补充观测）已通过，不再是价值待证，删去解锁条件；交付后 `/dashboard`、`/search` 是工作台的页面，此前这两个地址重定向到本机库子树里的同名页面，`/` 改为落到概览（新增 AC#10）；没有空间与空间切换，原 AC#5 的「切换到空间乙」改为切换分支与进入本机库子树；同步状态区的未推送与待拉取点开「我的修改」页的修改与历史页签，待我审核的数字取变更请求收件箱；「空间」读作工作台。依据 [D-25](../../decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干)、[D-26](../../decisions.md#d-26外壳减负顶栏只留全局入口分支进底部状态栏推送与拉取合成一个按钮修改独立成页)、[C12](../../collaboration-contract.md#c12统一工作台主干写入与压缩合并)，处置见[改动清单](../../plans/unified-workbench-tasks.md)。
- 交付阶段：阶段 7，顺序与出口见[计划](../../plans/sync-workbench-redesign-tasks.md#分阶段交付)；归属 [ADMIN-EPIC-007](../../epics/ADMIN-EPIC-007.md)。承接的旧验收：无。开工前提是 [ADMIN-US-226](ADMIN-US-226-tech-validation-platform-gap-stories.md) 的第 8 项验证（V8，含 AC#6 所依赖的补充观测），已通过（[阶段 0 技术验证记录](../../plans/sync-workbench-validation-verification.md)）。[ADMIN-US-267](ADMIN-US-267-migrate-local-data-into-personal-space.md)（本机工作台库下线）以本故事、[ADMIN-US-246](ADMIN-US-246-entity-space-declaration-schema-rollout.md) 与 [ADMIN-US-268](ADMIN-US-268-backup-restore-cloud-reconcile.md) 都已交付为前提：下线之后搜索、概览与命令面板只在工作台里有。
- 现状：搜索、概览、命令面板的数据记录来源都只接本机库（本机工作台库）。本机库在 history 之外还装了全文搜索与活动索引（三端 `apps/*/src/app/rxdb/setup_rxdb.ts`）；工作台副本（团队库）只装 history，注释写明「搜索与活动索引是匿名工作台自己的功能，团队库不装」（三端 `rxdb/team-database.ts`）。命令面板的数据记录来源在外壳根部用本机库注册一次（React `app.tsx`、Angular `app.ts`、Vue `app-layout.vue`），跳转目标写死 `/entities/命名空间/实体`。概览页三端都直接导入原实体类计数，统计卡清单 `DASHBOARD_METRICS` 的路由同样写死；工作台副本里注册的是克隆出来的实体类。ADMIN-US-237 把本机库移到 `/local/…` 子树之后，`/dashboard`、`/search` 暂时重定向到 `/local/dashboard`、`/local/search`。
- 为什么曾以 V8 为前提：工作台副本启用了版本能力，切换分支、拉取、放弃修改都会整体改写业务表；平台的搜索插件对「主检出位上切分支、导入、放弃之后索引是否跟随」没有用例（计划登记的平台缺口「working-tree 库与搜索、活动索引的组合验收」）。V8 的结论：1 万条记录的库装上搜索与活动索引，切分支、导入、放弃修改、恢复历史版本之后 12 次搜索都与当前分支的数据逐条一致；存量回填 788 毫秒，在连接时完成；部分实体已建好全文索引时不装插件打开、写一条、再带插件重开不报错。
- 工作台的概览不显示操作级的「最近活动」。本机库的概览读变更日志里当前分支的操作（`pages/dashboard-activity-source.ts`）。在工作台里，工作分支每次拉取后随主干重建，未推送的修改会被重放一遍，这张操作列表没有稳定含义，也与「我的修改」页的「最近活动」（本机最近 20 轮推拉）同名不同义。主干发生了什么看历史页，本机推拉记录看「我的修改」页。工作台副本因此不需要活动索引。
- 相关规则：契约 C07（↑N、↓N 的口径，徽标数等于清单行数）、C08（功能权限表；界面层不是安全边界）、C12「一个工作台」（站点根下的业务路由，本机库下线之前在单独的子树）；D-25。

## 范围边界

### In Scope

- 工作台副本装上全文搜索；已有的本机副本升级后首次进入时补建索引。
- 工作台的搜索页 `/search`：范围是工作台当前分支的本机数据，含未推送的修改。
- 工作台的概览页 `/dashboard`：按实体的记录数统计卡，加同步状态四项（当前分支、未推送、待拉取、待我审核）；`/` 落到概览。
- 命令面板在工作台里只给工作台的菜单与当前分支的记录，跳转目标是站点根下的工作台页面；本机库子树（`/local/…`，下线之前）里的命令面板照旧只读本机库。
- 切换分支、拉取、更新分支、放弃修改之后，搜索结果与统计跟随当前数据。
- 搜索、命令面板与统计卡里实体的可见范围与侧栏同一口径。
- 工作台侧栏的「概览」「搜索」菜单项随本故事出现；`/dashboard`、`/search` 从重定向到 `/local/…` 改为工作台的页面。

### Out of Scope

- 跨分支搜索、在本机库与工作台之间互相搜索：不在本轮。
- 搜索云端尚未拉取的内容或同事的分支：不做，搜索只读本机。
- 工作台概览里的操作级「最近活动」：不提供。主干的变化在历史页（[ADMIN-US-258](ADMIN-US-258-version-history-compare-restore.md)），本机推拉记录在「我的修改」页（[ADMIN-US-231](ADMIN-US-231-sync-center.md)）。本机工作台库下线时（ADMIN-US-267），旧验收里断言概览最近活动的用例在旧验收对照表里登记去向。
- 搜索结果行直接打开某条记录：不在本轮；搜索页的结果今天不可点，工作台里保持一致。
- 命令面板里的拉取、推送等同步命令：不在本故事，入口是顶栏的同步按钮（[ADMIN-US-227](ADMIN-US-227-sync-workbench-kernel-bindings-header.md)）。
- 工作台的路由与实体页本身：[ADMIN-US-237](ADMIN-US-237-space-switcher-routes-restore.md)、[ADMIN-US-238](ADMIN-US-238-team-space-entity-pages.md)。
- 实体接入工作台：[ADMIN-US-246](ADMIN-US-246-entity-space-declaration-schema-rollout.md)；搜索与统计卡随注册的实体自动派生。
- 工作台的导出与云端重建：[ADMIN-US-268](ADMIN-US-268-backup-restore-cloud-reconcile.md)（D-29 之后不提供从备份文件恢复）。工作台概览的备份快捷入口指向 `/backup`（导出页），只在 268 交付之后给出（此前 `/backup` 重定向到本机库的备份页，工作台概览不指向它）；两条故事谁后交付由谁接上。
- 工作树页面本身：[ADMIN-US-260](ADMIN-US-260-worktree-parallel-editing-management.md)。工作树子树里的搜索与概览随本故事的路由段一起出现，行为见技术笔记。
- 本机库子树（`/local/…`）里的搜索、概览与命令面板：下线之前行为不变，随 ADMIN-US-267 删去。

### 前置的平台能力

- 已有，直接使用：全文搜索插件与三端同名的 `useSearch`（[US-702](../../../../requirements/stories/future/US-702-full-text-search.md)），装到已有库时对存量数据回填；后台外壳的命令面板来源注册 `palette.registerSource()` 与菜单来源；工作树与版本操作（[US-306](../../../../requirements/stories/collaboration/US-306-working-tree-commits.md)）。
- 已验证：启用了版本能力的库同时装搜索，切分支、导入、放弃修改之后索引与查询跟随当前分支（ADMIN-US-226 的 V8，平台缺口「working-tree 库与搜索、活动索引的组合验收」）。
- 与 AC#6 有出入：搜索插件的安装与存量回填在 `connect()` 之内完成（`RxDB.connect()` 等待 `#await_plugin_installs()`），回填期间工作台副本连不上，安装失败时这次连接回滚。AC#6 要求的「建立失败时实体页照常可用」平台不提供，做法见技术笔记；这条做法的前提已由 V8 的补充观测验证通过。

## 验收标准

| #   | 前置条件                                                                                                                                                                   | 操作                                                                                                                                              | 预期结果                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | 状态 |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 工作台的主干有 1 条含某个关键词的记录；编辑者在自己的一条分支上另新建了 1 条含该关键词、尚未推送的记录；编辑者的另一条分支与本机库（下线之前）里各有一条含同一关键词的记录 | 在工作台的搜索页 `/search` 输入该关键词                                                                                                           | 结果是这 2 条记录，每条写明实体与命中字段；不含另一条分支与本机库的记录                                                                                                                                                                                                                                                                                                                                                                                                                                                       | ✅   |
| 2   | 搜索页保留着关键词与结果，当前在一条已推送、未送审的分支上；同一浏览器另开着一个标签页，停在同一搜索页                                                                     | 依次：在实体页保存 1 条含该关键词的修改后回到搜索页，再放弃这条修改；拉取（主干新版本删除了一条命中记录并新增了一条）；更新分支；切换到另一条分支 | 每一步之后不重新输入，结果按当前分支此刻的数据重查：保存后那条修改出现在结果里，放弃后不再命中；拉取后分支尚未并入主干新版本，结果与实体页一样不变；更新分支后已删除的不再出现、新增的出现；切到另一条分支后不残留原分支的记录；另一个标签页不刷新得到同样的结果                                                                                                                                                                                                                                                              | ✅   |
| 3   | 合并者在工作台里（主干保护为需要审核），当前分支有 2 条未推送的修改（其中 1 条是新增的资产）；云端有 3 个待拉取的版本；另一名成员送审的 1 条变更请求等我审核               | 打开概览；逐个点统计卡与同步状态区的数字                                                                                                          | 每张统计卡是当前分支该实体的记录数（条），数字与对应实体页的总数相等、含那条未推送的新增；统计卡区不写「记录数」标题与「当前分支」说明；同步状态区写明当前分支名（没有修改时为「主干」）、未推送 2 条（等于 ↑N）、待拉取 3 个版本（等于同步按钮上的 ↓N，附上次检查时间）、待我审核 1 条（等于变更请求收件箱里待我审核的数字）；页面不出现「最近活动」。点统计卡进入该实体的页面，点未推送与待拉取分别打开「我的修改」页的修改页签与历史页签，点待我审核进入变更请求页的「待我审核」分组；所有跳转地址都是站点根下的工作台页面 | ✅   |
| 4   | 在工作台的页面上；本机库下线之前另有本机库子树 `/local/…`                                                                                                                  | 打开命令面板输入关键词并选中一条记录；再从账号菜单进入本机库子树重复一次                                                                          | 在工作台：菜单分组只有工作台侧栏的条目，数据记录分组只有当前分支的记录，选中后进入该实体在站点根下的页面；在本机库子树：结果与跳转都在 `/local/…` 之下，与交付前相同                                                                                                                                                                                                                                                                                                                                                          | ✅   |
| 5   | 在工作台的搜索页与命令面板里各输入了关键词，结果尚未返回；我另有一条分支乙                                                                                                 | 立即在芯片下拉里切到分支乙；另一次立即从账号菜单进入本机库子树（下线之前）                                                                        | 分支乙与本机库子树的搜索页与命令面板都不出现原先那次查询的任何结果；原查询被中止，页面不报错                                                                                                                                                                                                                                                                                                                                                                                                                                  | ✅   |
| 6   | 升级前已进入过工作台的设备，本机副本有 1 万条记录、没有搜索索引，有 2 条未推送的修改                                                                                       | 升级后首次进入工作台并打开搜索；另一次让索引建立失败，进入工作台后打开实体页，再在搜索页点重试                                                    | 建立索引期间页面写明正在为搜索建立索引，不出现空白页；完成后实体页、概览与搜索都可用，可搜到既有记录。建立失败时实体页、概览、推送与拉取照常可用，2 条修改仍在，搜索页写明搜索暂不可用的原因并给出重试；重试成功后可搜到既有记录                                                                                                                                                                                                                                                                                              | ✅   |
| 7   | 此设备完成过工作台的首次载入，当前分支有未推送的修改；已断网                                                                                                               | 在搜索页搜索；打开概览；打开命令面板选中一条记录                                                                                                  | 搜索与命令面板照常返回本机结果，选中后进入该实体的页面；统计卡与未推送条数照常；待拉取与待我审核显示上次检查到的值与时间，并标明离线；全程不发云端请求                                                                                                                                                                                                                                                                                                                                                                        | ✅   |
| 8   | 只读成员已进入工作台；另一个实体的菜单在功能权限表里声明了只读成员没有的权限；另有一个非成员的有效会话                                                                     | 只读成员搜索、打开概览与命令面板；非成员绕过界面，直接调用概览所读的待拉取计数与待我审核两个读取函数                                              | 只读成员可以搜索、看概览、经命令面板跳转，跳转后的实体页只读并写明原因；被隐藏实体的记录与统计卡不出现在搜索结果、命令面板与概览里；非成员的两次调用都不返回工作台的任何版本、数字或分支头                                                                                                                                                                                                                                                                                                                                    | ✅   |
| 9   | 三端                                                                                                                                                                       | 以 Angular、React、Vue 三个应用为目标运行同一份用例                                                                                               | 搜索页、概览与命令面板的范围、文案、testid 与结果一致，任一端缺入口即失败                                                                                                                                                                                                                                                                                                                                                                                                                                                     | ✅   |
| 10  | 本故事已交付，本机工作台库尚未下线；成员已登录                                                                                                                             | 依次打开 `/`、`/dashboard`、`/search`、`/local/dashboard`、`/local/search`，每次刷新一次；在侧栏点「概览」「搜索」                                | `/` 落到工作台的概览，地址变为 `/dashboard`；`/dashboard`、`/search` 是工作台的概览与搜索页，不再重定向到 `/local/…`，统计卡与搜索结果来自工作台当前分支，侧栏对应项高亮；`/local/dashboard`、`/local/search` 仍是本机库的同名页面，数据来自本机库；刷新后各停在原页；侧栏「概览」「搜索」进入的是工作台的这两页                                                                                                                                                                                                              | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据（待评审：十条 AC 都已 ✅；停在待评审是因为硬依赖 ADMIN-US-231、ADMIN-US-242、ADMIN-US-250、ADMIN-US-256、ADMIN-US-265 尚未 Done。本故事的验证层级是浏览器用例，单测只作支撑；按 D-30 浏览器层只在 React 的中英文项目上验收。浏览器用例 `e2e/shell/search-dashboard.spec.ts`（全部带 `@bilingual`）在 CI 的「Admin React e2e」工作流定向运行 47675265215 的 `react`、`react-en` 两个项目上全部通过（同一分支的全量运行 47677265380 里其余用例同样通过）；本机工作台库随 ADMIN-US-267 下线之后，各 AC 里「本机库子树（下线之前）」的部分改为断言原地址落到工作台的同名页面，旧库含同一关键词的内容不出现由 ADMIN-US-267 的 `e2e/shell/local-decommission.spec.ts` 断言）：

- 实现与技术笔记的出入：概览与搜索页按用户的指示做成协作包里的一份原生 DOM（`client/workbench-dashboard.ts`、`client/workbench-search.ts`，由 `client/workbench-pages.ts` 接到内核、控制器与工作台副本），与 `/my-changes`、`/branches` 一样由工作台宿主按路由清单的 `dashboard`、`search` 段挂载；三端原来的 `pages/search-page.*`、`pages/dashboard-page.*` 随 ADMIN-US-267 删去。概览另有连接状态、记录总数与空态；快捷操作（宿主的入口与「搜索记录」）已按「背景」中的决定移除；搜索每页条数取外壳的「搜索每页条数」偏好（三端 `shell/workbench-page-settings.ts` 经 `mountCollaboration()` 的 `pageSettings` 交给协作界面），这几项随 ADMIN-US-267 步骤一把三端应用的既有用例搬到工作台时补上。testid 已登记进 ADMIN-US-227 的契约表与协作包 README「概览与搜索页的标识」。
- 待我审核的来源：概览的「待我审核」已改读 ADMIN-US-265 的待我审核收件箱（控制器的 `reviewInbox`，`client/workbench-overview.ts` 的 `pendingReviewCount()`，与铃铛的「待我审核」筛选同一口径）；点开进入 `/changes?group=review`：变更请求页按地址的 `group` 参数停在 ADMIN-US-265 交付的「待我审核」分组（`client/change-request-path.ts` 的 `changeRequestsPath()`、`changeRequestGroupOf()`，`client/mount.ts` 按地址取分组；不写分组的地址不改动列表当前的分组），刷新后仍停在这一组。
- 搜索暂不可用时的「重试」重新载入页面，带搜索插件重开工作台副本（不另加不刷新的重开入口）。
- 路由与侧栏：`client/space-directory.ts` 加 `dashboard`、`search` 两段（顶层菜单 `space-dashboard`、`space-search`，功能键 `browse`），`workbenchHome` 为 `/dashboard`；`space-features.ts` 的 `browse` 行登记这两个入口。React `router.tsx` 的站点根与未知地址落到 `/dashboard`；Angular、Vue 的路由表同步改了站点根（D-30 第 2 项）。
- 工作台副本装搜索：`client/team-database.ts` 的 `openTeamDatabase()` 在带搜索打开时搜索的安装失败后不带搜索重开（`TeamDatabaseOpenOptions.search: false`），副本的 `search` 写明暂不可用与原因；带搜索连接期间 `teamSearchIndexing` 为真。浏览器用例经测试注入点 `search-install`（`client/test-points.ts`）停住以观察建立索引、抛错以注入索引建立失败。三端 `rxdb/team-database.ts` 的工厂默认装 `rxDBPluginSearch`，选项为 `search: false` 时不装。
- 命令面板：`client/workbench-palette.ts` 的 `workbenchRecordSource()`（来源 `records`）由 React 的工作台布局 `pages/space-page.tsx` 在工作台副本装了搜索之后登记，当前分支变了注销再登记，离开工作台布局时注销；本机库子树里的来源随 ADMIN-US-267 删去。
- 单测（在 `rxdb-admin-template/packages/collaboration` 下 `npx vitest run --maxWorkers=2 <文件>`）：`src/client/workbench-search.spec.ts`（含每页条数随偏好重查）、`src/client/workbench-dashboard.spec.ts`（含连接状态、记录总数与空态；并断言不再显示快捷操作）、`src/client/workbench-palette.spec.ts`、`src/client/workbench-overview.spec.ts`、`src/client/workbench-pages.spec.ts`（含宿主设置）、`src/client/team-database-search.spec.ts`（PGlite，含注入点 `search-install`），`src/client/mount.spec.ts` 里带「ADMIN-US-247」的两条，`src/client/space-directory.spec.ts`；React（在 `rxdb-admin-template/apps/react` 下）：`src/app/router.spec.tsx`、`src/app/pages/space-page.spec.tsx`、`src/app/shell/workbench-menu.spec.tsx`、`src/app/shell/workbench-page-settings.spec.ts`、`src/app/rxdb/team-database.spec.ts`。
- 复验：`gh workflow run "Admin React e2e" --ref <分支> -f specs="e2e/shell/search-dashboard.spec.ts"`，或本机 `pnpm nx run rxdb-admin-template-fullstack-e2e:e2e:react -- search-dashboard.spec`。
- AC#1 ✅：浏览器用例「AC#1、AC#10」：主干 1 条与当前分支未推送的 1 条含关键词，另一条分支的那条不出现，每条写明实体与命中字段；原本机库的 `/local/search` 落到工作台的搜索页、结果不变。「本机库里含同一关键词的记录」：ADMIN-US-267 的 `local-decommission.spec.ts` 预置含同一关键词的旧本机库，搜索页与命令面板都只给工作台的那一条、旧库没有被打开。单测 `src/client/workbench-search.spec.ts` 的「AC#1」。
- AC#2 ✅：浏览器用例「AC#2」在一条已推送、未送审的分支上依次保存（出现）、放弃（不再命中）、拉取（主干新版本删掉一条命中、新增一条，分支未并入，结果不变）、更新分支（删掉的不再出现、新增的出现）、切到另一条分支（不残留），同一浏览器的另一个标签页不刷新得到同样的结果。单测 `src/client/workbench-search.spec.ts` 的「AC#2」、`src/client/workbench-pages.spec.ts` 的位置键。
- AC#3 ✅：浏览器用例「AC#3：统计卡……点开进入变更请求页的「待我审核」分组」（统计卡等于实体页总数、未推送、点开各页、没有最近活动；另一名成员送审之后审核者的待我审核为 1，点开地址为 `/changes?group=review`（D-33 起是 `/pulls?group=review`，用例随之改写），「待我审核」分组按下、写 1 条、列表就是那 1 条，「全部」未按下，刷新后仍停在这一组）与「AC#3：云端有 3 个待拉取的版本时……」（检查之后待拉取 3 个版本、等于同步按钮上的 ↓N、附上次检查时间，点开进入历史页签）在 CI 的「Admin React e2e」定向运行 47699880895 的 `react`、`react-en` 两个项目上通过（同一运行里 ADMIN-US-265 的 `e2e/shell/review-inbox.spec.ts` 同样通过，收件箱的数字与分组同一口径）；单测 `src/client/workbench-dashboard.spec.ts`（待我审核点开 `/changes?group=review`）、`src/client/change-request-path.spec.ts`、`src/client/mount.spec.ts` 的「按地址上的分组打开变更请求列表」、`src/client/workbench-pages.spec.ts`、`src/client/workbench-overview.spec.ts`。
- AC#4 ✅：浏览器用例「AC#4」：工作台里数据记录分组只给当前分支的记录、选中进入站点根下的实体页；菜单分组读外壳当前的工作台侧栏，没有本机数据的条目，选中「搜索」进入站点根下的搜索页。「本机库子树里结果与跳转都在 `/local/…` 之下」随 ADMIN-US-267 下线改为原 `/local/search` 落到工作台、命令面板仍给工作台的记录（用例同一条）。单测 `src/client/workbench-palette.spec.ts`、React `space-page.spec.tsx` 的命令面板来源。
- AC#5 ✅：浏览器用例「AC#5」：搜索页输入关键词后（防抖之内）立即切到另一条分支，那条分支的搜索页只给它自己的记录；命令面板输入后立即关上、切回原分支，面板只给该分支的记录；全程没有页面错误。「从账号菜单进入本机库子树」随 ADMIN-US-267 没有了入口（`local-decommission.spec.ts` 断言账号菜单没有本机数据的入口）。单测 `src/client/workbench-search.spec.ts` 的「AC#5」、`src/client/workbench-palette.spec.ts` 的中止。
- AC#6 ✅：浏览器用例「AC#6」：带 2 条未推送修改的副本以注入点停住带搜索的连接，概览写明正在为搜索建立索引、不出现空白页，完成后可搜到既有记录；注入索引建立失败时实体页、概览照常、2 条修改仍在并可推送，搜索页写明暂不可用的原因、输入框停用并给出重试，重试（重新载入、带搜索重开）后可搜到。前置条件里的「1 万条记录」没有放进浏览器用例：在全栈基座里造 1 万条要么经界面逐条录入、要么经命令入口推送一个超出单版本上限（100 个版本、每版变更数受配额限制）的版本，都不是本条要验的行为；存量回填的规模由阶段 0 的 V8 实测（1 万条回填 788 毫秒，在连接时完成）覆盖，回填期间与失败之后的页面行为与记录条数无关，由本条用例验证。单测 `src/client/team-database-search.spec.ts`。
- AC#7 ✅：浏览器用例「AC#7」：离线时搜索与命令面板返回本机结果、选中进入实体页，统计卡与未推送照常，待拉取与待我审核标明离线；断网期间逐个记下页面发出的请求，没有任何发往云端（命令入口、REST、认证、实时）的请求。单测 `src/client/mount.spec.ts`、`src/client/workbench-dashboard.spec.ts` 的「AC#7」。
- AC#8 ✅：浏览器用例「AC#8：只读成员可以搜索……」：只读成员可以搜索、看概览、经命令面板跳转，跳转后的实体页只读并写明角色（`space-entity-readonly`）；非成员直接读 `admin_commit_exchange`、`admin_prs` 与 `admin_workspaces` 都读不到。浏览器用例「AC#8：实体菜单「里程碑」声明了……」用 React 用例构建的所需权限夹具（`apps/react/src/e2e-fixture/`，为「里程碑」声明 `requires: ["merge"]`，ADMIN-US-242 AC#6 引入）：只读成员搜得到「项目」的记录、搜不到「里程碑」的记录，概览有「项目」没有「里程碑」的统计卡，命令面板同样只给「项目」的记录。单测 `src/client/workbench-overview.spec.ts` 的「AC#8」、`src/client/workbench-pages.spec.ts` 的统计卡过滤。
- AC#9 ✅（按 D-30 只在 React 上验收）：同一份浏览器用例 `e2e/shell/search-dashboard.spec.ts` 在 `react`、`react-en` 两个项目上通过（CI 运行 47675265215；AC#3 补上「待我审核」分组之后整份在运行 47699880895 里再次通过）。Angular、Vue 的宿主同样挂协作包的这两页，不作放行条件。
- AC#10 ✅（按 D-30 只在 React 上验收）：React `src/app/router.spec.tsx` 的「AC#10」两条，`src/client/mount.spec.ts`、`src/client/space-directory.spec.ts`；浏览器用例「AC#1、AC#10」：`/` 落到 `/dashboard`，`/dashboard`、`/search` 刷新后停在原页、侧栏对应项高亮，侧栏「概览」「搜索」进入工作台的这两页。条件里「`/local/dashboard`、`/local/search` 仍是本机库的同名页面」以本机工作台库尚未下线为前提，ADMIN-US-267 下线之后改为落到工作台的这两页（同一条用例断言）。

## 技术笔记

**前提**

- 开工前提是 ADMIN-US-226 V8 的搜索部分与补充观测（部分实体已建好全文索引时，不装搜索插件打开工作台副本、再带插件重开，两次都不报错），两者都已通过（[阶段 0 技术验证记录](../../plans/sync-workbench-validation-verification.md)）。本故事交付之前，`/dashboard`、`/search` 重定向到本机库子树的同名页面（ADMIN-US-237 的路由表），工作台侧栏没有「概览」「搜索」，命令面板在工作台里不出现数据记录分组。
- V8 同时验证活动索引。本故事不给工作台副本装 `workbenchActivityIndex`，V8 的活动索引部分不是本故事的前提。

**工作台副本装搜索**

- 三端 `rxdb/team-database.ts` 的 `createTeamDatabase()` 今天是 `new RxDB(teamDatabaseOptions(...)).use(rxDBPluginHistory).adapter(...)`。加上 `.use(rxDBPluginSearch, { debounce: 300, pageSize: 20, snippetLength: 64 })`，参数与 `setup_rxdb.ts` 相同。working-tree 仍由协作包在连接前装上（`openTeamDatabase()`）；插件的登记先后是否有要求，按搜索插件的 `install-order.spec.ts` 核对。
- 同步改两处约定：`packages/collaboration/src/client/team-database.ts` 里 `TeamDatabaseFactory` 的注释（现写「工厂自己要装上 history」），与三端 `team-database.spec.ts`。
- 已有本机副本：平台的能力守卫（`packages/rxdb/src/system/capability-watermark.ts` 的 `assertClaimedCapabilities()`）只拒绝「库里登记过、本次没装」的能力，给已有的库新增插件不受它限制；搜索插件也不写能力水位行。搜索插件对已有表做存量回填，但回填在 `install()` 里、而 `RxDB.connect()` 要等全部插件装完（`packages/rxdb/src/RxDB.ts` 的 `#await_plugin_installs()`）：回填期间工作台副本连不上，实体页与搜索一起等；安装失败时连接回滚并抛出原始错误。`RxDBPluginSearch.ready` 只是可选的等待点，不改变这一点。
- 因此 AC#6 分两半落：建立期间由工作台的进入页（ADMIN-US-237 的载入状态）写明正在为搜索建立索引，不出现空白页；建立失败时，产品捕获这次由搜索安装引起的连接失败，改为不装搜索插件重新打开工作台副本，实体页、概览与同步照常，搜索页写明搜索暂不可用并给出重试（重试即带搜索插件重开）。这条做法的前提（部分实体已建好全文索引时，不装插件打开、再带插件重开都不报错）已由 V8 的补充观测证明；1 万条记录的回填 788 毫秒，在连接时完成，计划缺口表的「搜索存量回填阻塞连接」（ADMIN-US-226 立项表的第 22 行）因此不立项。
- 存储组合不变：sqlite-wasm 主线程加 IndexedDB（`vfs: 'idb'`），与本机库相同，FTS5 可用（D-03）。
- 插件集合变了，两处要跟上：可写检出位的表集指纹并入了各插件建表集钩子的指纹（`packages/rxdb/src/RxDB.ts` 的 `worktreeTableSetFingerprint()`，搜索插件有这个钩子），已有工作树在升级后下次挂上时按新结构整套重建并补建索引，分支上的修改从变更日志重放回来；[ADMIN-US-268](ADMIN-US-268-backup-restore-cloud-reconcile.md) 的恢复目标要装同一组插件（V9 的补充项：恢复目标多装搜索插件可用、数据一致）。本故事的集成用例覆盖第一处：升级前已有一个带未推送修改的工作树，升级后挂上成功、修改不丢、可搜到。

**搜索页**

- 复用三端现有的 `pages/search-page.*`。它经 `useRxDB()` 取库、经 `visibleEntityEntries(rxdb.config.entities)` 取实体标签，挂在工作台的业务路由下读到的就是工作台副本，`/local/search` 的同一组件读本机库。换库的做法由 ADMIN-US-237、ADMIN-US-238 定（ADMIN-US-226 的 V1 已通过）。
- React 的搜索路由 `loader`（`router.tsx`）写死连接 `setup_rxdb()`；工作台的 `/search` 要连接工作台副本，`/local/search` 照旧连本机库。每页条数偏好 `SEARCH_PAGE_SIZE_KEY` 沿用。
- 跟随当前数据：搜索句柄在本地实体事件（`ENTITY_LOCAL_*`）与表集变化时静默重查（`packages/rxdb-plugin-search/src/plugin.ts`）。V8 实测切分支、导入、放弃修改、恢复历史版本之后的搜索都与当前分支一致；页面另订阅内核状态（ADMIN-US-227 的 `branch` 与 `round`），变化后销毁并重建句柄、重发同一关键词；句柄没有公开的刷新方法。
- 另一个标签页靠 [ADMIN-US-250](ADMIN-US-250-local-consistency-multi-tab-undo-boundary.md) 的跨标签页通知触发同一段重查。

**概览页**

- 复用三端 `pages/dashboard-page.*` 的统计卡，改四处：
  1. 计数今天直接导入原实体类（`Asset`、`Project` 等）。工作台副本里是克隆类，改为按（命名空间, 实体名）从 `rxdb.config.entities` 查类；外壳的计数徽标已经这样做（React `app.tsx` 的 `CountValue` 用 `findWorkbenchEntity()`）。
  2. `DASHBOARD_METRICS` 的 `route` 与快捷入口写死 `/entities/...`、`/search`，改为由当前路由前缀拼出（工作台在站点根，本机库子树是 `/local`）。
  3. 工作台概览只列工作台副本注册的实体：今天五张卡含 planning 两张，planning 在 ADMIN-US-246 接入工作台之前不显示。
  4. 「最近活动」一栏在工作台的概览不渲染，`observeDashboardActivities()` 不订阅；本机库子树下不变。
- 同步状态四项不自己发请求、不另算口径：当前分支、未推送、待拉取与上次检查时间取 `useSyncWorkbench()` 的 `branch`、`pushable`、`pullable`、`checkedAt`；待我审核数取 [ADMIN-US-265](ADMIN-US-265-review-inbox-notifications-presence-in-shell.md) 变更请求收件箱里「待我审核」的同一来源（在线读取并缓存）。
- 统计卡是当前分支工作树的记录数，与主干不同是预期；统计卡区不写「记录数」标题与「当前分支」说明，卡片直接列出（2026-12-11 拍板）。
- 「待我审核」一项随功能权限表的「浏览变更请求」行（C08）显隐。

**工作树子树**

- ADMIN-US-260 的工作树子树（路由前缀以 237 改写后的路由清单为准）由同一份路由清单生成同一组段，概览与搜索随之出现，不另写页面。工作树标签页里，搜索与统计卡读所挂分支的检出位：搜索插件按当前表集取影子表建索引与查询（`packages/rxdb-plugin-search/src/plugin.ts` 读 `rxdb.worktreeTableSet`，平台用例 `worktree-search.suite.ts`）。
- 同步状态区取该标签页内核的同一组值，与它的同步按钮和分支芯片一致；待拉取一项附上停用原因表里 `worktree` 的同一句（ADMIN-US-227 的表，ADMIN-US-260 登记），不另写提示。

**命令面板**

- 来源标识不能重复：`PaletteController.registerSource()` 对已注册的 `id` 抛错。数据记录来源 `records` 今天在外壳根部用本机库注册；ADMIN-US-237 起工作台的业务路由下不登记它。本故事在工作台布局里登记工作台的来源，切换分支后与进入本机库子树时注销（切换分支后重新登记）；注销会中止进行中的查询并清掉它的结果，AC#5 依赖这一点。
- 外壳根部与侧栏在工作台布局的 Provider 之外，`useRxDB()` 在那里取到的不是工作台副本（ADMIN-US-238 的记录数徽标因此在工作台里停用）。工作台的来源必须在工作台布局之内登记，或从内核取工作台副本，不能在外壳根部用 `useRxDB()`。
- `createRecordSearchSource(rxdb, navigate, translate)`（三端 `shell/record-search.ts`）的跳转写死 `/entities/...`，改用 ADMIN-US-238 抽出的「实体页基地址」。
- 菜单来源 `menuSource(shell)` 读外壳当前菜单。侧栏由 ADMIN-US-237 换成工作台菜单后，它自动只含工作台的条目，本故事不改它。
- 路由与侧栏：ADMIN-US-237 的工作台路由由协作包导出的一份路由清单生成（文件名以 237 为准），每项有段名、所属菜单分组，ADMIN-US-242 再加上功能键。本故事往清单里加 `dashboard` 与 `search` 两段，三端路由表把 `/dashboard`、`/search` 从重定向到 `/local/…` 改为挂工作台的页面组件，`/` 改为落到 `/dashboard`（AC#10）。两段所需权限是 read（契约 C08 功能权限表的「浏览概览、实体页、搜索」一行）；交付时在 ADMIN-US-242 的功能权限表（`space-features.ts`）登记这两项，契约测试随之覆盖。

**可见范围**

- 搜索结果、命令面板里的记录与统计卡都先过功能权限表（[ADMIN-US-242](ADMIN-US-242-role-based-visibility.md)，C08）：实体菜单对当前角色不可见时，同一实体的结果与卡片也不显示。这是界面层过滤，数据仍在本机，文档按 C08 写明不是数据隔离。
- 搜索与概览本身没有写操作；跳转后的实体页按授权快照只读（ADMIN-US-238）。AC#8 的服务端负例用 [ADMIN-US-225](ADMIN-US-225-fullstack-acceptance-base-evidence-continuity.md) 的绕过界面助手。

**三端对称**

- 搜索页、概览页是各端原生组件，沿用现有同名文件与 testid（`search-page`、`search-input`、`search-results`、`search-result`、`dashboard-metrics`、`dashboard-metric-card`）。状态来自内核的三端同名绑定。命令面板来源是三端同名的一个函数。同一份浏览器用例跑三端。
- 新增的 testid 三端同名，登记进 ADMIN-US-227 的契约：同步状态区 `dashboard-sync-status`，其中四项 `dashboard-sync-item` 带 `data-item`（`branch`、`pushable`、`pullable`、`pending-review`）；搜索页的 `search-indexing`（建立中）、`search-unavailable`（暂不可用，带原因）与 `search-retry`。（2026-12-11 拍板：统计卡区的「当前分支」说明 `dashboard-metrics-scope` 与「记录数」标题不渲染，契约表已更新。）

## 实现文件

- `rxdb-admin-template/apps/react/src/app/rxdb/team-database.ts`、`rxdb-admin-template/apps/angular/src/app/rxdb/team-database.ts`、`rxdb-admin-template/apps/vue/src/app/rxdb/team-database.ts` —— 工作台副本装搜索插件；工厂可按参数不装搜索，供索引建立失败后的重开
- `rxdb-admin-template/apps/react/src/app/rxdb/team-database.spec.ts`（Angular、Vue 同名）—— 工厂约定的断言加上搜索插件
- `rxdb-admin-template/packages/collaboration/src/client/team-database.ts` —— `TeamDatabaseFactory` 的约定注释；`openTeamDatabase()` 在搜索安装失败时不带搜索重开，并把「搜索暂不可用」与建立中的状态交给内核
- `rxdb-admin-template/apps/react/src/app/pages/search-page.tsx`、`rxdb-admin-template/apps/angular/src/app/pages/search-page.ts`、`rxdb-admin-template/apps/vue/src/app/pages/search-page.vue` —— 挂到工作台的 `/search`；数据换了之后重查；搜索暂不可用的说明与重试
- `rxdb-admin-template/apps/react/src/app/pages/dashboard-page.tsx`、`rxdb-admin-template/apps/angular/src/app/pages/dashboard-page.ts`、`rxdb-admin-template/apps/vue/src/app/pages/dashboard-content.vue` —— 按库里注册的实体计数；工作台的概览不渲染最近活动；加同步状态区
- `rxdb-admin-template/apps/react/src/app/pages/dashboard-model.ts`（Angular、Vue 同名）—— 统计卡按注册实体过滤，路由带前缀
- `rxdb-admin-template/apps/react/src/app/shell/record-search.ts`（Angular、Vue 同名）—— 跳转改用实体页基地址
- `rxdb-admin-template/apps/react/src/app/shell/`、`rxdb-admin-template/apps/angular/src/app/shell/`、`rxdb-admin-template/apps/vue/src/app/shell/` —— 在 ADMIN-US-237 新增的工作台布局里登记与注销工作台的数据记录来源
- ADMIN-US-237 新增的路由清单（`client/space-directory.ts`，名称以 237 为准）—— 加概览与搜索两段
- `rxdb-admin-template/apps/react/src/app/router.tsx`、`rxdb-admin-template/apps/angular/src/app/app.routes.ts`、`rxdb-admin-template/apps/vue/src/app/router.ts` —— `/dashboard`、`/search` 从重定向到 `/local/…` 改为挂工作台的页面组件，`/` 落到概览；搜索路由连接工作台副本；`/local/…` 的同名页面不变
- `rxdb-admin-template/apps/react/src/app/i18n/`、`rxdb-admin-template/apps/angular/src/app/i18n/`、`rxdb-admin-template/apps/vue/src/app/i18n/` —— 同步状态区、建立索引与搜索暂不可用的文案，中英文
- `rxdb-admin-template/packages/collaboration/e2e/shell/`（由 ADMIN-US-225 新增的目录）—— 三端共用用例
- `rxdb-admin-template/packages/collaboration/src/client/change-request-path.ts` —— 变更请求页的分组与地址：概览的待我审核点开 `/changes?group=review`，`client/mount.ts` 按地址的 `group` 让列表停在那一组
- `rxdb-admin-template/README.md` —— 「接入一组新业务」第 6 步：统计卡按注册实体查类计数，工作台里随注册的实体派生，不再逐端补 `useCount`；最近活动只在本机库子树下（与 ADMIN-US-246 改第 7 步同批核对）

## References

- [同步、空间与分支体验重做：方案与实施计划](../../plans/sync-workbench-redesign-tasks.md)（平台缺口「working-tree 库与搜索、活动索引的组合验收」、可裁剪项）
- [协作共享契约](../../collaboration-contract.md#下一版规则)：C07、C08、[C12](../../collaboration-contract.md#c12统一工作台主干写入与压缩合并)
- [决策记录](../../decisions.md)：D-03、D-18、[D-25](../../decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干)、[D-26](../../decisions.md#d-26外壳减负顶栏只留全局入口分支进底部状态栏推送与拉取合成一个按钮修改独立成页)；[统一工作台改动清单](../../plans/unified-workbench-tasks.md)
- [ADMIN-EPIC-007](../../epics/ADMIN-EPIC-007.md)
- 前置：[ADMIN-US-238 实体页](ADMIN-US-238-team-space-entity-pages.md)、[ADMIN-US-227 同步工作台内核、三端同名绑定与顶栏同步组](ADMIN-US-227-sync-workbench-kernel-bindings-header.md)（同步状态四项的来源）、[ADMIN-US-242 按角色显隐](ADMIN-US-242-role-based-visibility.md)（功能权限表）、[ADMIN-US-250 本机一致性保护](ADMIN-US-250-local-consistency-multi-tab-undo-boundary.md)（AC#2 的另一个标签页）、[ADMIN-US-256 更新分支：把主干新版本并进仅在此设备或未送审的分支](ADMIN-US-256-update-branch-local-or-unreviewed.md)（AC#2 的更新分支）、[ADMIN-US-265 变更请求收件箱、通知与在线成员进入外壳](ADMIN-US-265-review-inbox-notifications-presence-in-shell.md)（待我审核数）
- 前提验证：[ADMIN-US-226 阶段 0 技术验证与平台缺口立项](ADMIN-US-226-tech-validation-platform-gap-stories.md)（V1、V8，缺口 6 与缺口 22）
- 以本故事为前提：[ADMIN-US-267 本机工作台库下线](ADMIN-US-267-migrate-local-data-into-personal-space.md)
- 前置：[ADMIN-US-231「我的修改」页](ADMIN-US-231-sync-center.md)（AC#3 点开的修改与历史页签）
- 相关：[ADMIN-US-237 进入共享工作台、路由与上下文恢复](ADMIN-US-237-space-switcher-routes-restore.md)（站点根下的路由与本机库子树）、[ADMIN-US-246 实体接入工作台](ADMIN-US-246-entity-space-declaration-schema-rollout.md)、[ADMIN-US-258 版本历史、对比与恢复](ADMIN-US-258-version-history-compare-restore.md)、[ADMIN-US-260 工作树：为另一条分支开独立编辑位并集中管理](ADMIN-US-260-worktree-parallel-editing-management.md)、[ADMIN-US-268 工作台的导出与云端重建](ADMIN-US-268-backup-restore-cloud-reconcile.md)（概览的备份快捷入口）
- 本机库的同类能力：[ADMIN-US-101 示例实体替换与元数据贯通](../domain/ADMIN-US-101-replace-sample-domain.md)（搜索与命令面板从实体元数据派生）
- 平台能力：[US-306 工作树与提交操作](../../../../requirements/stories/collaboration/US-306-working-tree-commits.md)、[US-702 全文搜索](../../../../requirements/stories/future/US-702-full-text-search.md)
