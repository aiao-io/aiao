---
id: ADMIN-US-239
title: 首次载入、离线浏览与从本机数据导入
status: Done
priority: Medium
epic: ADMIN-EPIC-007
created: 2026-11-29
updated: 2026-12-05
tags: [admin, workbench, offline, import, collaboration]
dependsOn:
  [ADMIN-US-204, ADMIN-US-229, ADMIN-US-230, ADMIN-US-238, ADMIN-US-249, ADMIN-US-250, ADMIN-US-225, ADMIN-US-237]
capabilities: [rx:US-319, rx:US-306]
---

# 用户故事：首次载入、离线浏览与从本机数据导入

## 作为/我想要/以便

**作为** 工作台的成员
**我想要** 首次进入工作台时看得到载入进度，中断了能接着载；载完之后离线也能完整浏览和编辑；本机数据不会在我不知情时进入工作台
**以便** 数据多时不会像卡死，断网不耽误工作，工作台里只有经过保存、推送与合并的数据

## 背景

- **D-28 改写（2026-12-03）**：[D-28](../../decisions.md#d-28线上同步与实体页减负) 把「从本机数据导入…」随实体页改版一并移除（实体页上方的面板、实体空态与预览、批量写入链路），取代原定等本机库下线（ADMIN-US-267）才删导入的安排；旧本机库按原下线计划处理。导入验收（原 AC#5～AC#8）改为三端共用的移除回归：AC#5 写明实体页与空态都没有导入入口，AC#6 写明导入的批量写入、独占遮罩、权限项与注入点都已删去，AC#7 只读成员同样没有入口，AC#8 不自动导入或上传照旧成立；AC#9 的绕过调用改为直接调用仍在的本机写入口 `writeChanges()`，预期不变。
- **D-25、D-26 改写（2026-12-01）**：[D-25](../../decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干) 废除空间，一个部署只有一个共享工作台。首次载入与离线浏览保留，对象从空间改为工作台。「从本机数据导入…」保留到本机库下线：[ADMIN-US-267](ADMIN-US-267-migrate-local-data-into-personal-space.md) 下线本机库时连同入口与导入一并删去，旧本机数据不打开、不迁移、不删除，导入相关的 AC#5～AC#9 届时由 267 处置。直接推送取消，保存第一条修改一律得到分支，主干位置上的导入随之删去；合并改为压缩合并（[ADMIN-US-275](ADMIN-US-275-squash-merge-single-parent-main.md)）之后新的合并版本不再带进分支版本，载入进度对两种形状的合并都成立，AC#1 的前置随之写明带进分支版本的是压缩合并之前的合并。同步中心改为「我的修改」页（[D-26](../../decisions.md#d-26外壳减负顶栏只留全局入口分支进底部状态栏推送与拉取合成一个按钮修改独立成页)）。规则见 [C12](../../collaboration-contract.md#c12统一工作台主干写入与压缩合并)，处置见[改动清单](../../plans/unified-workbench-tasks.md)。
- 交付阶段：阶段 2，顺序与出口见[计划](../../plans/sync-workbench-redesign-tasks.md#分阶段交付)；归属 [ADMIN-EPIC-007](../../epics/ADMIN-EPIC-007.md)。
- 承接的旧验收：ADMIN-US-204 AC#1、AC#2。旧故事保持 Done 留档，本故事交付时在对应旧 AC 旁注明接替关系。
- 首次载入的现状：[ADMIN-US-237](ADMIN-US-237-space-switcher-routes-restore.md) 交付后，此设备首次进入工作台时把主干载入本机，界面只有「载入中」。载入逐页调用下发函数 `admin_commit_exchange`（每页最多 100 个版本，含合并带进来的分支版本，`reader.ts` 的 `exchangePageSize`），每页交给平台的 `importCommits()`（`client/team-tasks.ts` 的 `pull()`）。函数只返回 `head`、`more`、`commits`，没有总数，所以给不出进度。平台导入不收浅历史（[US-319](../../../../requirements/stories/collaboration/US-319-remote-commit-import.md)），首次必须下载主干的全部版本。
- 续传的现状：`pull()` 以本机主干头为已知版本起步，已导入的页不会重下，但没有用例覆盖中断。ADMIN-US-237 只在工作台级本机记录里记「已载入完成」，没有已载入多少的记录；中断后本机主干停在中间某个版本，再次进入时整段按首次进入重来，界面只有「载入中」。
- 离线的现状：离线外壳只缓存本次页面加载取过的资源（`client/offline-shell.ts` 取 `performance` 的资源条目），没访问过的懒加载分包离线时取不到；数据模式清单只缓存在内存（`client/controller.ts` 的 `schemas`）；变更请求、历史、通知、成员都直读服务端。
- 导入的现状：入口叫「预览匿名数据导入」（`client/workspace-view.ts` 的 `importPreview()`），阶段 1 由 [ADMIN-US-238](ADMIN-US-238-team-space-entity-pages.md) 移到实体页并换词。它在线读主干全部记录来比对同标识与完整性冲突，确认后新建一条分支并写入（`controller.importRecords()`）；超过 10000 条（`client/import-anonymous.ts` 的 `importLimit`，取自协作包 `records.ts` 的 `maxChanges`，即单个版本的变更上限）不能确认；工作台里没有的实体被静默跳过。本机数据已按账号隔离（[ADMIN-US-222](ADMIN-US-222-identity-bound-local-databases.md)），不存在「匿名数据」。
- 规则依据：契约 C01 修订第 ① 项（登录与进入工作台都不自动导入或上传本机数据；显式发起，先预览，确认后成为当前分支的修改，不自动推送；本机库下线之前照旧）、C02 修订第 ④ 项（单个版本上限是协作包的两条限制）、C07 的显式边界（首次进入工作台时的载入是「进」的一种）与本机落地的并发保护（首次载入在跨标签页的锁下进行）、C08（「空间」读作工作台：此设备完成过首次载入后离线可浏览与编辑；首次载入尚未完成时离线不可进入，不显示半截数据）、C12（一个工作台、压缩合并），见[下一版规则](../../collaboration-contract.md#下一版规则)；方向见 [D-14～D-24](../../decisions.md#d-14单一数据通道) 中的 D-15（D-17 由 D-25 取代）。

## 范围边界

### In Scope

- 首次载入进度「已载入 n / 共 m 个版本」，m 由服务端给出，是要下载的版本总数（主干版本加合并带进来的分支版本；只有压缩合并之前的合并带进分支版本）
- 中断后续传；载入完成之前不展示记录、没有写入口，顶栏不出现同步组；本机存储写不下时写明原因、不自动重试
- 载入完成后预取工作台路由的懒加载资源并交给离线外壳，缓存完成后记录当前应用版本。应用升级后在线进入时重新预取，缓存失败时显示警告
- 离线浏览：载入完成后离线可打开全部实体页、详情与关联选择；有编辑权时可保存并计入 ↑N；依赖云端的页面给出需要联网的说明
- 「从本机数据导入…」的移除回归（D-28）：实体页、实体空态与预览都没有导入入口；导入专用的批量写入链路、独占段的导入动作、`import-local` 权限项、词条与注入点一并删去；三端不再把本机数据的读取交给协作界面
- 登录、进入工作台、联网恢复都不自动导入或上传本机数据

### Out of Scope

- 离线冷启动进入工作台路由、离线外壳的接管范围、「此设备没有完成首次载入时离线不可进入」的说明页（[ADMIN-US-237](ADMIN-US-237-space-switcher-routes-restore.md)）
- 离线新建命名分支、联网恢复后的待推送提示（[ADMIN-US-252](ADMIN-US-252-offline-start.md)）
- 推送超过上限时的分批上传（[ADMIN-US-229](ADMIN-US-229-explicit-push.md)）
- 浅历史载入：平台缺口「导入支持已知浅边界」，不在本轮；下发侧按主干位置增量读取与历史过长的提示（[ADMIN-US-248](ADMIN-US-248-space-scale-quota-retention.md)）
- 我在其他设备已推送的分支：首次载入只载主干，分支在切换到它时取回（[ADMIN-US-249](ADMIN-US-249-working-branch-and-branch-chip.md)、[ADMIN-US-230](ADMIN-US-230-explicit-pull-visible.md)）
- 本机副本损坏后的修复入口（[ADMIN-US-236](ADMIN-US-236-local-copy-self-check-repair.md)）与从此设备移除后的重新载入入口（[ADMIN-US-234](ADMIN-US-234-device-only-content-protection.md)）；两者调用本故事的载入
- 本机库下线（[ADMIN-US-267](ADMIN-US-267-migrate-local-data-into-personal-space.md)）：旧本机数据不打开、不迁移、不删除（D-25 第 6 项）；「从本机数据导入…」已随 D-28 提前删去
- 导入后删除本机数据（移动）、从文件导入：不做
- D-25 取消：跨空间导入、把个人空间的数据带进团队空间、直接推送时主干位置上的导入
- 自动导入、自动推送：不做（D-15）

### 前置的平台能力

- `importCommits()`（[US-319](../../../../requirements/stories/collaboration/US-319-remote-commit-import.md)）、`commit()` 与工作树（[US-306](../../../../requirements/stories/collaboration/US-306-working-tree-commits.md)）：已有。
- 缺口「导入支持已知浅边界」：平台交付前首次载入下载全部主干版本，靠进度与续传让等待可接受。
- 缺口「超限拆分」（计划平台缺口表的同名一行）：单个版本的上限是协作包自己的两条限制，不是平台限制（见技术笔记「超限导入」）；平台存版本作用于整棵工作树，没有选择性提交（根 epic-006 的非目标已把它列为已裁决），缺的是超限时的拆分出路。导入不存版本，只按批写进工作树；超限的部分在推送时走 ADMIN-US-229 的分批，导入不另做一套。
- 两项缺口由 [ADMIN-US-226](ADMIN-US-226-tech-validation-platform-gap-stories.md) 在根需求立项，不阻塞本故事。

## 验收标准

| #   | 前置条件                                                                                                                 | 操作                                                                                                                                       | 预期结果                                                                                                                                                                                                                                                                                     | 状态 |
| --- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 在线；首次在此设备进入工作台，主干版本多于两页（每页 100 个），其中一个压缩合并之前写入的合并版本带进 150 个分支上的版本 | 等待载入                                                                                                                                   | 显示「已载入 n / 共 m 个版本」，m 是要下载的版本总数（主干版本加合并带进来的分支版本），n 按已下载的版本数只增不减，完成时等于 m。完成之前不显示任何记录，没有写入口，顶栏不出现同步组。完成后同步组出现，实体页的记录与主干一致，↓N 为 0。页面资源缓存完成后 `data-offline-ready` 为 `true` | ✅   |
| 2   | 载入进行到一半；分两次：断网，关闭页面                                                                                   | 断网那次：留在原页面，另在新标签页离线打开工作台，然后恢复联网、等待片刻再点「重试」；关闭页面那次：重新打开工作台                         | 断网期间原页面显示载入已暂停与原因，不显示半截数据；新标签页说明需要联网完成首次载入。恢复联网本身不续传；点「重试」或重新打开后，进度从已载入的数量继续，已载入的版本不再下载；完成后的记录与一次载完相同                                                                                   | ✅   |
| 3   | 载入途中发生两件事：另一名成员的修改进入主干；同一账号在第二个标签页也打开工作台                                         | 继续等待                                                                                                                                   | 总数随之增加，载入到当时的主干头为止；第二个标签页显示同一进度，不另起一次下载；完成后两个标签页都进入页面，↓N 为 0，新进入主干的修改已在实体页                                                                                                                                              | ✅   |
| 4   | 离线，本机记下的身份未过期；此设备已完成工作台的首次载入；编辑者与只读成员各一次                                         | 关闭全部标签页后重新打开工作台；逐一打开每个实体页并筛选、排序、打开详情与关联选择；编辑者新增并保存一条；再打开变更请求、历史与审计、通知 | 实体页、详情与关联选择全部可用，包括联网时没有打开过的页面；没有发出云端请求；编辑者保存成功，↑N 加 1，刷新后仍在；只读成员没有写入口；依赖云端的页面显示需要联网的说明，不空白、不报错；恢复联网后不自动推送                                                                                | ✅   |
| 5   | 有编辑权；本机数据里有记录；工作台里有没有记录的实体                                                                     | 打开工作台的实体页（含没有记录的实体与代表页 `/entities/assets/Asset`）                                                                    | 「从本机数据导入…」已移除（D-28）：实体页、实体空态与预览里都没有导入入口与导入文案，空态只说明可以用「+ 新增」录入；工作台的实体页里没有本机数据的记录                                                                                                                                      | ✅   |
| 6   | 协作包与三端应用（代码层）                                                                                               | 查找导入的批量写入链路、独占段的导入动作、权限项与注入点                                                                                   | 功能权限表没有 `import-local` 一行与它的入口标识；会话锁的动作只有拉取、切换与进入，其他标签页不会再被「正在从本机数据导入」挡住；没有导入专用的注入点与测试上限；三端挂载协作界面时不再交出本机数据的读取。拉取落地、切换分支与推送的并发保护按 ADMIN-US-250 验收                           | ✅   |
| 7   | 只读成员的有效会话；本机数据里有记录                                                                                     | 查看实体页与实体空态                                                                                                                       | 没有「从本机数据导入…」入口；空态写明有编辑权的成员可以添加记录，没有动作                                                                                                                                                                                                                    | ✅   |
| 8   | 账号的本机数据里有记录，此设备从未进入过工作台                                                                           | 登录，首次进入工作台，断网后再恢复联网                                                                                                     | 没有任何自动导入或上传：工作台的实体页里没有本机数据的记录，命令入口没有收到带本机数据的请求；本机数据照常可用，记录还在                                                                                                                                                                     | ✅   |
| 9   | 没有编辑权的授权快照；协作包对真实 AiaoRX 的单测                                                                         | 绕过界面直接调用本机写入口（`writeChanges()`；导入入口已随 D-28 删去）                                                                     | 被本机写入口以 `PermissionDeniedError` 拒绝，分支上没有新增修改，↑N 不变，没有发出云端请求                                                                                                                                                                                                   | ✅   |
| 10  | 非成员的有效会话；真实库                                                                                                 | 绕过界面直接调用下发函数读工作台的主干                                                                                                     | 得到空结果，拿不到任何版本、主干头与剩余版本数                                                                                                                                                                                                                                               | ✅   |
| 11  | 首次载入进行中，本机存储写不下（注入：某一页导入时本机写入报存储空间不足）                                               | 等待；之后点「重试」                                                                                                                       | 停在载入页，写明本机存储空间不足与下一步（释放此设备的存储空间后重试），不显示任何记录、不放行到页面，也不自动重试；点「重试」后进度从已载入的数量继续，已载入的版本不再下载，完成后的记录与一次载完相同                                                                                     | ✅   |
| 12  | 此设备已完成工作台的首次载入与缓存。之后发布了新版本的应用，实体页分包的文件名随之改变                                   | 在线进入工作台一次，等 `data-offline-ready` 变为 `true` 后断网，关闭全部标签页，重新打开工作台并进入联网时没有访问过的实体页               | 新版本的资源缓存完成之前 `data-offline-ready` 为 `false`。完成后离线打开的页面都可用，包括联网时没有访问过的实体页，不出现取不到分包的报错                                                                                                                                                   | ✅   |
| 13  | 三端                                                                                                                     | 以 Angular、React、Vue 三个应用为目标运行同一份载入、离线与移除回归用例，界面语言中文与英文各一遍                                          | 结果一致，进度页、需要联网的说明、缓存失败警告与移除回归的文案和 testid 相同                                                                                                                                                                                                                 | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据（三步已全部实现；三端用例已在全栈入口三端运行通过（react/angular/vue，中文与英文各一遍）。复验 `pnpm nx run rx-admin-template-fullstack-e2e:e2e`，单测在 `packages/collaboration` 下 `npx vitest run`）：

- AC#1 ✅：`e2e/shell/first-load.spec.ts`「首次载入的进度（AC#1、AC#3）」逐页断言 `space-loading` 的 `data-loaded`、`data-total` 与「已载入 n / 共 m 个版本」，完成之前没有实体页、同步组与分支芯片。剩余版本数的口径（含旧合并带进来的侧枝，与之后各页实际下发之和一致）由 `src/server/read-projections.integration.spec.ts`「pages exchange records by whole merge groups on a chain mixing upgrade-era merges and squash merges」逐个页大小核对；进度换算与落盘 `src/client/team-tasks.spec.ts`「逐页报告已载入与总数」、`src/client/task-ledger.spec.ts`「首次载入的进度」；进度页 `src/client/space-loading.spec.ts`。
- AC#2 ✅：同文件「载入中断（AC#2）」；续传不重复下载由 `team-tasks.spec.ts`「中途失败之后重新进入（关闭页面再打开）」在持久化的 PGlite 上验证（同一个库重开，已载入的版本不再下载）；暂停、恢复联网不续传、重试才续传 `src/client/controller.spec.ts`「断网：已暂停并写明原因……」。
- AC#3 ✅：同文件「首次载入的进度（AC#1、AC#3）」（主干在载入途中前进、第二个标签页同一进度且不发下发请求）；排队与不自己续传 `team-tasks.spec.ts`「另一个标签页正在载入时排队、不另起下载……」。
- AC#4 ✅：`e2e/shell/offline-browse.spec.ts` 编辑者与只读成员两条，另有「离线浏览的实体页」一条（离线冷启动后逐一打开五个实体页，在分类页新增、排序、筛选并以查看方式打开已有记录的详情，全程没有发往云端的请求），三端中英文都通过；「需要联网」说明 `src/client/mount.spec.ts`「离线冷启动打开依赖云端的页面（%s）」；预取与就绪标记 `mount.spec.ts`「工作台库打开之后先预取懒加载路由再交给离线外壳缓存……」；清单落盘 `controller.spec.ts`「读过的数据模式清单随本机副本落盘……」、`task-ledger.spec.ts`「数据模式清单随本机副本落盘」。
- AC#5、AC#7、AC#8 ✅（D-28 移除回归）：`e2e/shell/local-import-removed.spec.ts`「「从本机数据导入」已移除（D-28）……（ADMIN-US-239 AC#5、AC#7、AC#8）」（本机数据里有记录的设备，编辑者与只读成员各一遍；断网再恢复联网，命令入口没有收到带本机数据的请求）；空态没有导入按钮 `src/client/space-empty-state.spec.ts` 与三端 `apps/<react|angular|vue>/src/app/pages/entity-list-page.spec.*`「编辑者：一条记录都没有时……没有「从本机数据导入…」（D-28 已移除）」；`e2e/shell/first-use.spec.ts`「工作台实体页的空态（AC#2）」同批改为断言没有导入入口。
- AC#6 ✅（D-28 移除回归）：`src/space-features.spec.ts`「D-28：「从本机数据导入」随实体页改版移除……」；会话锁只剩拉取、切换与进入 `src/client/space-lock.ts` 的 `SpaceOperation`；三端 `apps/<react|angular|vue>/src/app/pages/space-page.spec.*`「D-28：不再把本机数据的读取交给协作界面」。`import-anonymous.ts`、`import-plan.ts`、`local-import-entry.ts` 及其单测已删除，排序 `importOrder` 移到 `src/client/write-order.ts`（单测 `write-order.spec.ts`），校验用例读本机库的助手移到 `src/client/local-records.testing.ts`。
- AC#9 ✅：`src/client/team-database.spec.ts`（真实 AiaoRX）没有编辑权的授权快照下 `writeChanges()` 以 `PermissionDeniedError` 拒绝，分支上没有新增修改。
- AC#10 ✅：`read-projections.integration.spec.ts`「answers the read functions for members only」对 `admin_commit_exchange` 断言非成员、别的应用与被撤成员都得到 NULL；「downloads exchange records……for members only」断言读取端对这三者报 `forbidden`。
- AC#11 ✅：`first-load.spec.ts`「本机存储写不下（AC#11）」；注入点 `first-load-page` 抛错时这一页不导入 `team-tasks.spec.ts`「测试注入点 first-load-page……」；失败页文案 `space-loading.spec.ts`。
- AC#12 ✅：`offline-browse.spec.ts`「应用升级之后（AC#12）」；按应用版本分代 `src/client/collaboration-sw.spec.ts`「按应用版本分代」；维护页、普通脚本入口、慢连接、没有答复的字体与存的过程中别的标签页的写入 `src/client/offline-shell.spec.ts`「脚本与页面之间的 cache-shell 约定」；就绪标记 `src/client/offline-shell.spec.ts`「按应用版本记的离线就绪标记」。
- AC#13 ✅：上述三个用例文件都用 `bilingual` 跑中英文两遍，三端由全栈入口一起跑。

与技术笔记的出入：

- 造主干版本不加夹具路由：用例改写下发请求的页大小（`p_limit` 改为 1），几次合并就分几页载入，主干版本数小、断言逐页成立；「每页 100 个、合并带进 150 个分支版本」的形状由集成测试按多种页大小核对。
- 续传的证据放在 `team-tasks.spec.ts`（持久化 PGlite、同一个库重开），不另起 `team-exchange.integration.spec.ts`。
- `import-anonymous.ts`、`import-plan.ts` 随 D-28 删去（原定随 ADMIN-US-267 删去）。
- 应用版本取页面上模块入口脚本地址的摘要（入口带内容哈希），不在构建时注入版本号。
- 导入的分批、续做与注入点（`import-batch-size`、`import-batch`）随 D-28 删去。

## 交付阶段

1. 步骤一，首次载入：下发函数的剩余版本数（迁移）、进度页、载入状态记录、续传、存储写不下时的呈现与跨标签页的同一进度。对应 AC#1～AC#3、AC#10、AC#11。
2. 步骤二，离线浏览：懒加载资源预取、按应用版本记的就绪标记、数据模式清单落盘、依赖云端页面的「需要联网」说明。对应 AC#4、AC#12。
3. 步骤三（D-28 改写）：移除「从本机数据导入…」的入口、预览与批量写入链路，补三端共用的移除回归；权限与不自动导入照旧。对应 AC#5～AC#8，AC#9 改为对本机写入口的绕过调用。

三步可以分开合入，每一步都把对应用例补进 AC#13 的三端用例；全部 AC 通过后故事才标 Done。

## 技术笔记

- 载入途中断网时读取源报的是请求没有送到（`unavailable`），不一定是网络错误：停下时以浏览器此刻的网络状态为准，已离线就按已暂停、写明网络中断（AC#2）。提示条与载入页用同一套判定写同一个原因，本机存储写不下优先于断网。
  本节路径省略前缀 `rx-admin-template/`；`client/` 指 `packages/collaboration/src/client/`。

**服务端：下发函数给出剩余版本数**

- `public.admin_commit_exchange()`（`supabase/migrations/202611180002_exchange_commits.sql`）新增返回字段：从 `p_known` 之后到分支头还要下发多少个版本（含本页），即第一父链上的版本加上合并带进来的侧枝版本。函数里的 `numbered` 已经列出全部待下发的版本，现有的 `more` 就是拿它的行数与本页比，新增字段不增加扫描量。口径与 ↓N 不同：↓N 按第一父链计、一次合并计 1 个；进度按实际下载的版本计，因为下发按页、每页最多 100 个版本，一次合并带进几百个分支版本时，按第一父链计的进度会在这些页里不动，像卡住了。[ADMIN-US-275](ADMIN-US-275-squash-merge-single-parent-main.md) 交付后新的合并版本只有一个父、不再带进分支版本，只有压缩合并之前写入的合并还带；两种形状下 m 都是实际要下载的版本数，口径不用改。
- 用一条新迁移 `CREATE OR REPLACE` 这个函数，签名不变，保留末尾的 `admin_private.can_read()` 判定（不可读返回 NULL）与现有的收回、授予语句：剩余版本数会透露工作台的规模，只对可读成员返回。迁移登记进 `deploy/migrations.json`，按 [ADMIN-US-217](ADMIN-US-217-production-deployment-operations.md) 复验迁移幂等与目录快照。读取函数只读、不加锁，Node 与 Edge 两种命令入口都不涉及。AC#10 的非成员负例对真实库直接调用这个函数。
- 客户端：`reader.ts` 的 `exchange()` 与 `model.ts` 的 `CommitExchangePage` 带上这个字段。m = 已载入的版本数 + 本页返回的剩余数，每页重算，所以载入途中主干前进时 m 会变大（AC#3）。ADMIN-US-248 把下发改成按主干位置增量读取时保留这个字段。

**首次载入**

- 载入状态记在 ADMIN-US-237 的工作台级本机记录里：未开始、进行中（已载入的版本数）、已完成（完成时的主干头）。工作台守卫按它决定显示进度页还是放行；ADMIN-US-237 的「载入中」升级为带数字的进度页，沿用同一个宿主与 `space-unavailable` 的位置。
- 续传不另存游标：`pull()` 以本机主干头作为 `p_known`，重新进入时自然从断点继续。前提是一页导入要么整页生效、要么不生效；这一点在本故事第一条用例里对真实库核对（导入一页的中途关闭连接，重开后本机主干头停在上一页的头）。
- 载入期间库停在主干镜像上，页面不放行，所以没有写入口；顶栏也没有同步组：ADMIN-US-237 让位置信号在「已载入完成」之前带「载入中」状态，同步组宿主不挂同步组，因此 ADMIN-US-227 的停用原因表没有「正在载入」一类原因码，本故事也不新增。完成后由 ADMIN-US-249 的工作分支接手。载入完成的那一刻 ↓N 为 0（[ADMIN-US-230](ADMIN-US-230-explicit-pull-visible.md) 的计数）。
- 首次载入是 C07 允许的「进」。载入完成之后再次进入不下载任何版本，由用户点拉取。
- 载入在 [ADMIN-US-250](ADMIN-US-250-local-consistency-multi-tab-undo-boundary.md) 的独占段里进行：阶段 1 由 ADMIN-US-237 把首次载入放进独占段，本故事在同一段里加进度与续传，不另开锁。同一账号的其他标签页进入工作台时等待这把锁，订阅工作台级记录的变化来显示同一进度，不另起下载（AC#3）；发起载入的标签页被关掉时锁随之释放，等待的标签页显示载入已暂停并给出「重试」，点了才从断点续传。
- 失败分两类呈现：网络中断显示「已暂停」，重新进入或点重试即续传，恢复联网与回到前台都不自动续传（C07 不允许由重连导入版本）；本机存储写入失败（例如空间不足）显示原因与下一步（释放此设备的存储空间后重试），不自动重试，点重试即从断点续传（AC#11）。两类都不放行到页面。浏览器在存储紧张时自动清理站点数据的风险与持久存储的申请不在本故事，归 [ADMIN-US-234](ADMIN-US-234-device-only-content-protection.md)。

**离线浏览**

- 实体页本身不依赖数据模式清单：列表与表单的标签来自应用代码里的实体元数据。离线缺的是资源与清单两样。
- 载入完成后，依次触发工作台路由各懒加载路由的 `import()`（不渲染），再调用 `prepareOfflineShell()` 把它们交给离线外壳。全部缓存完成后工作台布局的 `data-offline-ready` 才为 `true`。界面只在缓存失败时提示离线时可能打不开页面。三端各自列出自己的懒加载路由，清单来自 ADMIN-US-237 的路由清单。
- 离线外壳是网络优先、按请求缓存。发布新版本后带哈希的分包换了文件名，没访问过的新分包不在缓存里。就绪标记记下预取时的应用版本（构建时注入的版本标识），每次在线进入工作台时比对。版本不同则重新预取，完成之前 `data-offline-ready` 为 `false`。离线外壳的资源缓存按应用版本分代，新一代预取完成后删去上一代，缓存不随发布无限增长（AC#12）。本机数据（`/local/…`）的资源随之在下一次在线打开时重新缓存（ADMIN-US-237 的离线外壳）。
- `prepareOfflineShell()` 交给离线外壳的是 `performance.getEntriesByType('resource')` 的条目。浏览器的资源计时缓冲默认只留 250 条，满了之后的请求不再记录，懒加载分包与 sqlite-wasm 资源可能因此漏缓存；`collaboration-sw.js` 也不缓存带查询参数的资源。实现时调大缓冲（`performance.setResourceTimingBufferSize()`）或改为显式列出要缓存的地址，AC#4 的「联网时没打开过的页面」用例覆盖这一点。首版 `collaboration-sw.js` 的缓存名固定、激活时不清理，按请求缓存的带哈希资源随每次发布累积、不淘汰；在显式列出地址或调大缓冲之前，不能按页面交来的资源列表删缓存，列表被缓冲截断时会误删已缓存的懒加载分包，所以清理只按上文的应用版本分代做。清单里任一地址取不到、或答的是页面文档（不少服务器对不存在的文件答 200 和 `index.html`），即整批失败、一个都不写，Service Worker 如实回 `ok: false`；图标与字体例外，文档与脚本存好、应答之后再一个一个补，取不到、没有答复或写不进都不影响结果：浏览器自己会请求 `/favicon.ico`，没有这个文件的应用不能因此一直存不成。消息一条接一条做，连续 25 秒没有新的答复或内容才放弃：一个没有答复的请求不会挡住后面的，连接慢但一直有答复的做得完（页面等到 30 秒先提示失败，存完之后下次打开就能离线）。没存成时只删这条消息新建的那一代；存的过程中，别的标签页按请求取到的资源写进最新的、已经有外壳文档的那一代，不会跟着丢。外壳文档引用的脚本与样式表都在这一代里才存；交来清单的页面有 `<script type="module" src>`、取到的文档却没有时，按另一版的文档或维护页处理，不存，新版本第一次来缓存时也一样；页面自己也没有的，应用的入口就不是这种脚本，版本标识一直是 `app-811c9dc5`，每次都换上新取到的。写在脚本正文里的标签不算引用。失败时按上文「缓存失败时」的提示呈现。不分代之前，累积到站点存储配额后写缓存失败、离线可用的范围缩小（在线请求不受影响）。
- **已知限制（离线外壳）。**
  - 打开协作页面时先交一次已加载的资源，懒加载路由之后才预取。第一次存成就删去上一代：这之后、预取完之前断网，离线打开的是新版本，没预取到的页面打不开。
  - 新一代还在存的时候，页面里的 Worker 按请求取到的文件写进上一代，存成后随它删掉，下一次联网打开时才再缓存。页面自己加载的由第二条消息补上，不受影响。
  - 不带哈希的文件（如 `wa-sqlite-async.wasm`）各版同名：发布之后还开着的旧页面再交一次，旧版的文档会配上新版的文件。
  - 旧一代里可能已有按请求存下的新版入口脚本，这时旧页面再交一次会存下新版的文档，别的分包要等打开一次新版才有。
  - 入口不是 `<script type="module" src>` 的应用只有一代缓存，旧文件不淘汰；发布之后还开着的旧页面也会换上新的文档，按需加载的分包要等打开一次新版才有。入口写在页面里的（内联的模块脚本或 `import()`）更严重：查不出它引用的脚本，旧页面再交一次时应答成功，离线打开却是空白的。包自带的脚本联网打开一次新版即恢复，README 的示例还要再进一次协作页面。没有把内联的引用算进来：页面里只要有一个按条件才执行的 `import()`，就会每次都应答失败。
  - 文档里没有 `<script type="module" src>`、运行时才插入模块脚本的应用（加载器、统计、小组件），版本标识按插入之后的页面算，取到的文档总是配不上，每次都提示缓存失败。要离线可用，就把模块入口直接写进文档。没有改成「普通脚本都在清单里就认作同一版」：维护页也会被存下，盖掉能用的离线页。
- 清单：数据模式清单随本机副本落盘（按版本号存，版本不可变），离线导入的预览与「我的修改」页（[ADMIN-US-231](ADMIN-US-231-sync-center.md)）的字段标签都读它。落盘由本故事交付，ADMIN-US-231 以本故事为前置、只读它；AC#5 的离线冷启动那次验证预览里的字段标签读得到。
- 依赖云端的页面（变更请求、历史与审计、通知、成员）在离线且没有已加载内容时显示一份统一的「需要联网」说明，不发请求。入口的离线停用原因归 [ADMIN-US-232](ADMIN-US-232-needs-attention-divergence-uncertain-session.md)。
- 授权沿用上次在线取到的快照（ADMIN-US-224 AC#4，保留）；会话按 C01 的矩阵判定（ADMIN-US-237）。

**从本机数据导入**

- 读取：沿用 `readAnonymousRecords(工作台库, 实体, 清单)`，只读、不改本机数据。它今天跳过清单里没有的实体而不报告；改为同时返回被跳过的实体与条数，供预览显示。代码标识随界面改名（`importAnonymous`、`import-anonymous.ts` 等改为 local），不留两套说法。ADMIN-US-267 下线本机库时，入口、这个读取函数与预览一并删去，旧本机数据不打开、不迁移、不删除。
- 比对对象：今天在线读主干全部记录（`controller.loadSharedRecords()`）。改为读工作台本机库的当前分支，即用户正在看的数据，含自己未推送的修改；离线可用，记录多时也不用整表下载。完整性检查沿用 `checks.ts` 的 `checkRecords()`。
- 同标识记录：今天一律采用本机数据的内容，只在预览里列出。改为由用户选「覆盖」或「跳过」，可以逐条选，也可以一次对全部同标识记录选同一项；默认不选中，有一条没选就不能确认。内容与当前分支完全相同的记录不算同标识记录，不列出、不写入（续做依赖这一点）。完整性冲突只列出、不拦确认：它们进入分支后由服务端检查拦在合并之前（[ADMIN-US-210](ADMIN-US-210-diff-checks.md)），预览写明这一点。
- （D-28 已删去导入，以下两条仅留档）写入：`controller.importRecords()` 原先先新建一条分支再写。改为写进当前分支（`TeamTasks.write()` → `TeamDatabase.writeRecords()`），不新建、不存版本、不上传；↑N 由内核重算。当前位置显示为「主干」时，按 ADMIN-US-249 的规则得到一条仅在此设备的分支：保存第一条修改一律得到分支（C12），导入也一样，没有主干位置上的导入。
- 独占段：从确认开始，整个导入（逐批写入）在 ADMIN-US-250 的独占段里进行，动作名「从本机数据导入」，登记在 250 的占用表里。共用主工作树的其他标签页按 250 起 `busy` 遮罩（`space-gate`，`data-reason="busy"`），保存与命令都被挡住、不排队，所以它们不能在批次之间拉取或切走位置，导入的写入只落在发起时所在的分支上。另一个标签页同时确认导入时拿不到锁，按 ADMIN-US-227 停用原因表的 `running` 拒绝，写明另一个标签页正在导入。发起导入的标签页被关掉时锁随之释放，已完成的批次保留，按下文「续做」补剩余的部分。预览阶段不持锁，只读本机数据与当前分支。
- （留档）`writeRecords()` 用 `instantiate()` 新建实例后 `saveMany()`。库里已有同标识记录时它是更新还是主键冲突，现有用例只在桩上断言过文案，没有真实库证据。本故事先写这条用例；若报冲突，改为读出已有实体后赋值保存。
- 权限：入口读 `useSpaceAccess()` 的 `edit`。[ADMIN-US-242](ADMIN-US-242-role-based-visibility.md) 交付后，入口改查功能权限表的「从本机数据导入」行（edit，无权时不出现），三端经按功能判定的键取结果，不再直接读 `edit`。写入经 AiaoRX 写入口，没有 `edit` 时抛 `PermissionDeniedError`（ADMIN-US-224 AC#5）。导入不发云端请求，所以服务端一侧的负例在推送上（ADMIN-US-227 AC#8、ADMIN-US-238 AC#3）。

**超限导入**（平台缺口「超限拆分」由推送一侧承担）

- 上限来自协作包自己的两条限制：`records.ts` 的 `maxChanges`（10000 项变更，同一条记录计 1 项）与 `commit.ts` 的 `requestBodyLimit`（单个请求体 4 MiB），与 ADMIN-US-229 的推送分批同源（C02 修订第 ④ 项）。这两条只约束一次上传的版本，不约束工作树：导入不存版本，超限的部分在推送时由 229 的分批处理（预检、导出、放弃、按批重放并逐批上传），导入不另做一套。
- 每批：写入一批记录，不存版本、不上传。批次只为三件事：显示进度、中途失败或关闭页面后续做、让单次本机写入的事务不至过大。批的大小按记录数取一个固定值，切批是纯函数。对用户导入的记录就是「修改（未推送）」，↑N 按记录计。
- 导入的修改与手工修改都在工作树里，「放弃修改」对它们一并有效（ADMIN-US-231 的放弃作用于整棵工作树）；推送前不出现「已存成版本、尚未上传」的内容，版本说明也不会把手工修改记成「从本机数据导入」。预览在超限时写明将分几批写入，以及推送时会分批上传。
- 续做：记录标识稳定。再次导入时，已导入的记录与当前分支内容完全相同，按「从本机数据导入」里同标识记录的规则不列出、不写入，所以预览只列剩余的记录、不出现在要逐条选择的同标识清单里，确认后只补剩余的批次。
- 导入是批量写入，会进入实体页的撤销栈。导入完成后清空撤销栈，做法与 ADMIN-US-250 相同（`versionManager.resetSessionState()`），撤销不能越过一次导入。刷新后清理是否仍生效取决于 ADMIN-US-226 的 V7：V7 通过时清撤销栈即生效，撤销按钮在导入之后不可用；V7 不通过时，三端 `EntityList` 没有撤销开关，平台交付开关之前按 ADMIN-US-250 撤销边界那条 AC 的保留处理，本故事的 AC 不断言导入之后的撤销。

**三端对称**

- 进度页、预览对话框与分批进度是协作包里的一份原生 DOM（预览沿用 `importPreview()` 的 `modal()`）；入口按钮在 ADMIN-US-238 的实体页上下文区；预取懒加载路由的那几行各端原生。浏览器用例一份，放在 ADMIN-US-225 的三端外壳用例目录。
- 标识登记进 ADMIN-US-227 的 testid 契约：进度页 `space-loading`（`data-state` 取 `running`、`paused`、`failed`，`data-loaded`、`data-total`），其上的 `space-loading-retry`；需要联网的说明 `space-online-required`；导入预览 `import-preview`，其中按实体的行 `import-preview-entity`（`data-entity`、`data-count`）、不导入的实体 `import-preview-skipped`、同标识记录 `import-preview-duplicate`（`data-choice` 取 `overwrite`、`skip` 或空）、对全部同标识记录的一次选择 `import-preview-choose-all`、完整性冲突 `import-preview-check`、分批说明 `import-preview-batches`、确认 `import-preview-confirm`；分批进度 `import-progress`（`data-batch`、`data-batches`、`data-imported`）。
- AC#1～AC#3 需要一个主干版本多于两页的工作台：本故事在 ADMIN-US-225 的夹具服务（`scripts/e2e-fixtures.mjs` 的 `fixtureService()`）上加一条造版本路由，在 225 的工作台里（主干保护切到无需审核，省去审批）经现有命令（`task`、`upload`、`pr`、`candidate`、`merge`，命令形态见 `src/model.ts`）写出指定数量的主干版本，不经界面逐个合并，也不新增服务端命令与迁移。AC#1 里带进分支版本的合并版本在 ADMIN-US-275 交付之前用现有合并命令写出；交付之后命令只写单父版本，夹具改为直接写入压缩合并之前的形状。AC#2 的断网用共享助手；关闭页面是在同一个浏览器上下文里关掉再重开。
- AC#6 需要一万条以上的本机记录：由用例直接写进本机数据库，不经界面录入。切批是纯函数，另有单测。中途写入失败在协作包对真实 AiaoRX 的单测里用桩让第 2 批的写入抛错；浏览器用例验证完整导入、续做、放弃与第二个标签页的遮罩。AC#11 的存储写不下同样用桩让某一页导入抛配额错误。AC#12 在同一个源地址上先后托管同一端的两次构建（第二次只改版本标识与一个实体页分包），用同一个浏览器上下文访问。第二个标签页在同一个浏览器上下文里打开，做法同 ADMIN-US-250 的双标签页用例；超限导入耗时最长，遮罩在这里能稳定观察到。

**用例迁移**

- `packages/collaboration/e2e/collaboration.spec.ts` 的导入用例与 `e2e/date-import.spec.ts`（带日期字段的记录）承载 ADMIN-US-204 AC#2，阶段 1 由 ADMIN-US-238 换了入口，本故事改断言：导入到当前分支、可选覆盖或跳过。ADMIN-US-204 AC#1 由 AC#8 接替。阶段 1 的导入入口（ADMIN-US-238 AC#6：新建分支、超限不能确认）由本故事 AC#5、AC#6 接替，交付时在那条 AC 旁写明。

## 实现文件

- `rx-admin-template/supabase/migrations/`（新增一条迁移）—— `admin_commit_exchange()` 返回剩余要下发的版本数。
- `rx-admin-template/deploy/migrations.json` —— 登记新迁移。
- `rx-admin-template/packages/collaboration/src/reader.ts`、`rx-admin-template/packages/collaboration/src/model.ts` —— 下发结果带上剩余版本数。
- `rx-admin-template/packages/collaboration/src/client/team-tasks.ts` —— `pull()` 报告进度；首次载入的状态机与续传。
- `rx-admin-template/packages/collaboration/src/client/task-ledger.ts` —— 工作台级记录增加载入状态。
- `rx-admin-template/packages/collaboration/src/client/controller.ts` —— 数据模式清单落盘；`importRecords()` 改为按批写进当前分支的工作树、不存版本，从确认到最后一批都在 ADMIN-US-250 的独占段里。
- `rx-admin-template/packages/collaboration/src/client/import-anonymous.ts` —— 改名；返回被跳过的实体；切批。
- `rx-admin-template/packages/collaboration/src/client/workspace-view.ts` —— `importPreview()` 重写：实体范围、覆盖或跳过、分批说明与进度。
- `rx-admin-template/packages/collaboration/src/client/team-database.ts` —— `writeRecords()` 对已有同标识记录的写入（随 D-28 与导入一并删去）。
- `rx-admin-template/packages/collaboration/src/client/offline-shell.ts`、`rx-admin-template/packages/collaboration/public/collaboration-sw.js` —— 预取之后的缓存、按应用版本记的就绪标记与缓存分代。
- `rx-admin-template/packages/collaboration/src/client/space-loading.ts`（新增）—— 首次载入的进度页。
- `rx-admin-template/packages/collaboration/src/messages.ts` —— 进度、离线说明与导入的中英文词条。
- `rx-admin-template/apps/react/src/app/shell/`、`rx-admin-template/apps/angular/src/app/shell/`、`rx-admin-template/apps/vue/src/app/shell/` —— 工作台布局里预取懒加载路由；向内核登记读取本机数据的函数（本机库下线时删去）。
- `rx-admin-template/packages/collaboration/src/server/read-projections.integration.spec.ts` —— 剩余版本数的口径（含合并带进来的侧枝版本，与逐页下发的版本数之和一致）与非成员调用返回 NULL。
- `rx-admin-template/packages/collaboration/src/client/team-exchange.integration.spec.ts` —— 载入中断后的续传。
- `rx-admin-template/packages/collaboration/e2e/collaboration.spec.ts`、`rx-admin-template/packages/collaboration/e2e/date-import.spec.ts` —— 导入用例改断言。
- `rx-admin-template/packages/collaboration/scripts/e2e-fixtures.mjs` —— 造主干版本的夹具路由（AC#1～AC#3 的前置）。

## References

- [统一工作台与外壳减负：改动清单](../../plans/unified-workbench-tasks.md)
- [同步、空间与分支体验重做：方案与实施计划](../../plans/sync-workbench-redesign-tasks.md)：平台缺口与替代做法
- [协作共享契约](../../collaboration-contract.md)：C01 修订、C02 修订（单个版本上限）、C07（显式边界）、C08、C12
- [Admin 产品决策](../../decisions.md)：D-15、D-25、D-26
- [ADMIN-EPIC-007](../../epics/ADMIN-EPIC-007.md)
- 前置：[ADMIN-US-238 工作台的实体页](ADMIN-US-238-team-space-entity-pages.md)
- 前置：[ADMIN-US-204 本地数据上下文隔离与显式导入](ADMIN-US-204-local-context-explicit-import.md)
- 前置：[ADMIN-US-229 顶栏显式推送](ADMIN-US-229-explicit-push.md)（超限导入的修改在推送时由它分批上传）
- 前置：[ADMIN-US-230 顶栏显式拉取](ADMIN-US-230-explicit-pull-visible.md)（↓N）
- 前置：[ADMIN-US-249 工作分支：保存即有分支与顶栏分支芯片](ADMIN-US-249-working-branch-and-branch-chip.md)（当前分支）
- 前置：[ADMIN-US-250 本机一致性保护](ADMIN-US-250-local-consistency-multi-tab-undo-boundary.md)（独占段、清撤销栈）
- 前置：[ADMIN-US-237 进入共享工作台、路由与上下文恢复](ADMIN-US-237-space-switcher-routes-restore.md)（首次载入的触发、工作台级本机记录、离线外壳）
- 前置：[ADMIN-US-225 三端全栈验收基座、角色预置账号与冲突基线用例](ADMIN-US-225-fullstack-acceptance-base-evidence-continuity.md)（夹具服务与工作台，本故事在其上加造版本路由）
- 相关：[ADMIN-US-231 「我的修改」页](ADMIN-US-231-sync-center.md)（清单落盘、放弃修改）、[ADMIN-US-275 压缩合并](ADMIN-US-275-squash-merge-single-parent-main.md)（合并版本的形状）、[ADMIN-US-242 按角色显隐：菜单、路由、顶栏与页面入口同一口径](ADMIN-US-242-role-based-visibility.md)（导入入口改查功能权限表）
- 边界相邻：[ADMIN-US-252 离线开工](ADMIN-US-252-offline-start.md)、[ADMIN-US-248 规模、配额与保留](ADMIN-US-248-space-scale-quota-retention.md)、[ADMIN-US-236 本机副本自检与修复](ADMIN-US-236-local-copy-self-check-repair.md)、[ADMIN-US-234 只在此设备的内容：退出拦截、导出与移除](ADMIN-US-234-device-only-content-protection.md)、[ADMIN-US-240 首次使用引导与空态](ADMIN-US-240-first-use-guidance-empty-states.md)、[ADMIN-US-267 本机工作台库下线](ADMIN-US-267-migrate-local-data-into-personal-space.md)（导入入口的删去）、[ADMIN-US-226 阶段 0 技术验证与平台缺口立项](ADMIN-US-226-tech-validation-platform-gap-stories.md)
- 相关旧故事：[ADMIN-US-222 本机库按账号隔离](ADMIN-US-222-identity-bound-local-databases.md)、[ADMIN-US-210 数据差异展示与合并前检查](ADMIN-US-210-diff-checks.md)、[ADMIN-US-217 协作服务生产部署与运维闭环](ADMIN-US-217-production-deployment-operations.md)
- 平台能力：[US-319 导入远端提交：保留提交身份并快进分支头](../../../../requirements/stories/collaboration/US-319-remote-commit-import.md)
- 平台能力：[US-306 工作树与提交操作](../../../../requirements/stories/collaboration/US-306-working-tree-commits.md)
