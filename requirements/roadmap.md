# 路线图（Roadmap）

> 本文回答下一步顺序、前置与当前准入条件，是排期建议，不改变 story 的 YAML 状态。
> 状态见 [status-overview](status-overview.md)，当前能力见 [capability-matrix](capability-matrix.md)，发布执行见 [release-plan](release-plan.md)。

## 现状快照（截至 2026-12-18 核对）

| 状态           | 数量   |
| :------------- | :----- |
| ✅ Done        | 165    |
| 🚧 In Progress | 6      |
| 👀 In Review   | 3      |
| 📝 Backlog     | 28     |
| 🚫 Blocked     | 0      |
| **未完成合计** | **37** |

仓库还剩 **37 条**未关闭故事（6 In Progress + 3 In Review + 28 Backlog + 0 Blocked）。
数字由 story YAML 推导；Backlog 包括已授权任务与价值待证候选，不能把全部未关闭故事当成可开工项。

## 未完成需求全景

| Story                                                                                                                                                                                                                                                                                                                                     | 状态           | 剩什么                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | 排期位置                  |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| [US-249](stories/adapter/US-249-idb-lock-late-grant.md)                                                                                                                                                                                                                                                                                   | 🚧 In Progress | 本仓库两轮 CI 各 32 片仍有 1 例开库撞锁（装触发器的 `COMMIT;` 报 `database is locked`，单页面上下文），待查清撞的是哪一把锁                                                                                                                                                                                                                                                                                                                                                                                             | 批次 23 主线 0（批次 22） |
| [US-913](stories/future/US-913-supabase-jwt-package.md) / [US-916](stories/future/US-916-supabase-dev-package.md)（epic-018）                                                                                                                                                                                                             | 👀 In Review   | 两包已建、协作包与产品脚本已改用；本机验证都已通过（Deno 验签、从零整套与构建产物扫描），剩 Admin 三端全栈 e2e 由 PR #12 的 CI 验证                                                                                                                                                                                                                                                                                                                                                                                     | 批次 23 主线 2            |
| [US-914](stories/future/US-914-error-reporting-package.md)（epic-018）                                                                                                                                                                                                                                                                    | ✅ Done        | 已交付：`@aiao/error-reporting` 脱敏上报，协作包改用、原实现删除，监控演练十三项通过                                                                                                                                                                                                                                                                                                                                                                                                                                    | 批次 23 主线 2            |
| [US-915](stories/future/US-915-supabase-sql-templates-package.md)（epic-018）                                                                                                                                                                                                                                                             | ✅ Done        | 已交付：`@aiao/supabase-sql` 四套模板（授权快照、审计归档与 pg_cron 调度、邀请、配额）在干净库与全部改名的参数下验收通过；Admin 四份迁移改为按参数生成，与手写原文装出来的目录逐项相同，安装集核对与集成用例通过                                                                                                                                                                                                                                                                                                        | 批次 23 主线 2            |
| [US-106](stories/framework/US-106-tri-framework-branch-hooks.md) / [US-330](stories/collaboration/US-330-working-tree-change-stream-branch-summary.md) / [US-332](stories/collaboration/US-332-import-into-inactive-branch-or-branch-write-guard.md) / [US-325](stories/collaboration/US-325-multi-tab-main-checkout-browser-evidence.md) | ✅ Done        | 已交付：三端绑定包装建分支、删分支、对比分支与分支列表；工作树状态流随写入与其他标签页的保存推送，全部分支的汇总一次读出；远端提交导入到非激活分支、拉取全程不切换（1 万条记录落后 100 个版本时省掉两次切换）；多标签页共用主检出位的浏览器级用例（加协调零写错零丢失，不加协调零丢失、不报 database is locked）。Admin 已换：拉取全程不切换（导入非激活的主干镜像，平台补从非激活分支的提交建分支），读镜像与别的分支改读分支汇总，分支列表改读平台；三端薄绑定只剩 ↑N 等产品口径，Admin 全栈 e2e 由 PR #12 的 CI 验证 | 批次 23 主线 3            |
| [US-239](stories/adapter/US-239-supabase-team-membership-realtime.md)（epic-017）                                                                                                                                                                                                                                                         | ✅ Done        | 已交付：新插件包 `rx-plugin-team` 加三端绑定，成员与邀请的参考 SQL（成员表、授权快照与邀请由 US-915 的模板生成）、按团队授权的私有频道、撤权广播与在线成员，一次性 Supabase 栈上 AC#1～#7 全过；演示 `catalog-demo.sql` 的成员表、授权快照与成员命令改为按 `tenant:` 从同一组模板生成（新增成员命令模板 `membersSql`）                                                                                                                                                                                                  | 批次 23 主线 4            |
| [US-321](stories/collaboration/US-321-supabase-commit-exchange.md)（epic-017）                                                                                                                                                                                                                                                            | ✅ Done        | 已交付：提交、提交变更与引用存在服务端、按团队 × 应用隔离，客户端只经只读投影读；上传经命令入口按预期头比较交换、校验父链 / 作者 / 内容指纹、同一操作 ID 幂等，下载按页父先于子、与 `importCommits()` 直接对接；Node 与 Edge Function 两个入口在一次性 Supabase 栈上各跑一遍 AC#1～#6，三端 `useTeamCommitSync`；推送的线性增量导出不再随历史增长                                                                                                                                                                       | 批次 23 主线 4            |
| [epic-017 仅经 PR 的团队数据](epics/epic-017-pr-only-team-data.md)（[US-322](stories/collaboration/US-322-pr-only-write-mode.md)）                                                                                                                                                                                                        | ✅ Done        | 已交付：登记工作台之后清单里的实体只经数据 PR 改变共享数据，推送与直写碰不到；服务端生成不可变候选、三方字段合并、按清单检查、审核聚合（阶段与保留已有批准可配），一个事务原子合并并写审计，合并提交经 US-321 回到各端；两个入口在一次性栈上各跑一遍 AC#1～#7、#9，三端 `useTeamPull`；Admin 迁移是第 5 步                                                                                                                                                                                                              | 批次 23 主线 4            |
| [US-334](stories/collaboration/US-334-team-server-extension-seam.md) / [US-335](stories/collaboration/US-335-team-grants-split-app-owned.md) / [US-341](stories/collaboration/US-341-team-member-rules-invitation-list.md)（epic-017）                                                                                                    | 📝 Backlog     | 迁移的平台缺口第一批：事务内扩展点、授权快照拆开（应用独占 `rx_caller_grants()`）、成员规则可配与邀请列表；解锁 Admin [ADMIN-US-290](../rx-admin-template/requirements/stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md) 阶段 A、M（Admin [D-42](../rx-admin-template/requirements/decisions.md#d-42协作服务端迁到平台的做法)）                                                                                                                                                                     | 批次 23 主线 5            |
| [US-336](stories/collaboration/US-336-team-squash-merge-trunk-paging.md) / [US-337](stories/collaboration/US-337-team-policy-stage-prerequisites.md) / [US-338](stories/collaboration/US-338-team-composite-commands-auto-merge.md)（epic-017）                                                                                           | 📝 Backlog     | 第二批：压缩合并与按主干序号分页、审批阶段前置、组合命令与自动合并；与下一行一起解锁 ADMIN-US-290 阶段 C                                                                                                                                                                                                                                                                                                                                                                                                                | 批次 23 主线 5            |
| [US-339](stories/collaboration/US-339-team-pull-preview-lifecycle.md) / [US-340](stories/collaboration/US-340-team-schema-deploy-registration-checks.md)（epic-017）                                                                                                                                                                      | 📝 Backlog     | 第二批（续）：预览生命周期、schema 部署登记与检查                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | 批次 23 主线 5            |
| [US-342](stories/collaboration/US-342-team-read-receipts-pull-pages-audit.md) / [US-343](stories/collaboration/US-343-team-realtime-upload-broadcast-presence.md)（epic-017）                                                                                                                                                             | 📝 Backlog     | 第三批：只读查询（回执、PR 分页与收件箱、候选结果、审计）与实时补齐（上传后广播、可扩展的在线信息、撤权写明是否失去 read）；解锁 ADMIN-US-290 阶段 E1、E2                                                                                                                                                                                                                                                                                                                                                               | 批次 23 主线 5            |
| [US-226](stories/adapter/US-226-supabase-pull-count-records.md)                                                                                                                                                                                                                                                                           | ✅ Done        | 已交付：日志记下客户端事务、通知带上它、待拉数与重算按记录计；旧服务端按能力位照旧按行计，Admin 安装集核对通过                                                                                                                                                                                                                                                                                                                                                                                                          | 批次 23 副线              |
| [US-041](stories/core/US-041-grant-snapshot-taken-time.md)                                                                                                                                                                                                                                                                                | ✅ Done        | 已交付：改写走同一事务里的删后新建，六个 SQLite 系后端与 PGlite 的契约用例通过（tauri 的 Rust 宿主本机实测）                                                                                                                                                                                                                                                                                                                                                                                                            | 批次 23 副线              |
| [US-042](stories/core/US-042-remove-account-data-from-device.md)                                                                                                                                                                                                                                                                          | ✅ Done        | 已交付：`dropStorage()` / `canDropStorage()` 登记为受支持入口，`removeAiaoRxIdentityData()` 按身份移除（先让各上下文放开连接、有待推送内容带确认才删、不自动清理），六个 SQLite 系后端（Tauri 的 Rust 宿主补了删库文件的 `drop` 请求）与 PGlite 同一组用例通过，Admin 移除工作台副本与 storefront 退出删库改走它                                                                                                                                                                                                        | 批次 23 副线              |
| [US-242](stories/adapter/US-242-per-database-storage-usage.md) / [US-243](stories/adapter/US-243-local-database-exists-without-creating.md)                                                                                                                                                                                               | ✅ Done        | 已交付：`storageUsage()` 按库读占用（没连着也能读、不建库）、`inspectStorage()` 不建库判断不存在 / 空 / 有数据；Admin「此设备上的数据」改显示工作台副本的占用                                                                                                                                                                                                                                                                                                                                                           | 批次 23 副线              |
| US-542 / US-329（平台侧均已交付，见各故事）                                                                                                                                                                                                                                                                                               | 📝 Backlog     | 平台侧：EntityList 外部只读、撤销开关与行装饰位；导入带已知浅边界。Admin：实体页只读已换成平台列表（撤销保留，owner 定）；首次载入下载全部历史，等 ADMIN-US-290 把下发换成平台的 `rx_team_commit_page()`（阶段 C）、客户端改用 `TeamCommitClient.download`（阶段 E2）时一并换成浅边界导入                                                                                                                                                                                                                               | 批次 23 副线              |
| [US-105](stories/framework/US-105-form-field-error-feedback.md)                                                                                                                                                                                                                                                                           | 📝 Backlog     | 字段内联错误、保存失败归因、摘要定位与三端状态一致；方案待评审，AC 待实现与验收                                                                                                                                                                                                                                                                                                                                                                                                                                         | 需求评审                  |
| [US-018](stories/core/US-018-generator-default-serialization.md)                                                                                                                                                                                                                                                                          | ✅ Done        | 已交付：原 PR 描述补注 BREAKING CHANGE 与迁移表，`v0.0.26` Release 文本已有该条                                                                                                                                                                                                                                                                                                                                                                                                                                         | 批次 3                    |
| [US-211](stories/adapter/US-211-multi-miniprogram-platforms.md)                                                                                                                                                                                                                                                                           | 🚧 In Progress | 按平台矩阵核对剩余设备验证、demo 走查与公开支持边界                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | 批次 3                    |
| [US-403](stories/ui/US-403-entity-components-headless.md)                                                                                                                                                                                                                                                                                 | 🚧 In Progress | 默认列表 / 详情已改用列表与详情控制器（列表控制器以活查询取数）；剩 AC#14 的三端生产构建 e2e 复跑，由 PR #12 的 CI 验证                                                                                                                                                                                                                                                                                                                                                                                                 | 批次 3                    |
| [US-219](stories/adapter/US-219-taro-plugin.md)                                                                                                                                                                                                                                                                                           | 👀 In Review   | 当前 Taro 版本的外部安装与开发者工具验收证据                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | 批次 3                    |
| [US-528](stories/domain/US-528-admin-consumer-example.md)                                                                                                                                                                                                                                                                                 | 📝 Backlog     | 由 React Admin 模板承接公开包消费与成本验证；仓外闭环和实际业务增量均待验，本轮仅仓内孵化                                                                                                                                                                                                                                                                                                                                                                                                                               | 批次 5                    |
| [US-537](stories/domain/US-537-board-backup-restore.md)                                                                                                                                                                                                                                                                                   | ✅ Done        | 已交付：配额错误在 VFS 子类映射成 `SQLITE_FULL`，失败清理整库删除；真实配额下的恢复 e2e 通过                                                                                                                                                                                                                                                                                                                                                                                                                            | 批次 6                    |
| [US-540](stories/domain/US-540-board-end-to-end-demo.md)                                                                                                                                                                                                                                                                                  | ✅ Done        | 已交付：开发者专用初态构建 `build-preexisting` 在已有非看板数据的库上装看板与种子，e2e 通过                                                                                                                                                                                                                                                                                                                                                                                                                             | 批次 6                    |
| [US-541](stories/domain/US-541-board-team-sync.md)                                                                                                                                                                                                                                                                                        | 📝 Backlog     | 具名团队触发后冻结身份、成员权限、RLS 与冲突规则                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | 立项池                    |
| [US-240](stories/framework/US-240-swap-rx-instance-on-identity-change.md)                                                                                                                                                                                                                                                                 | 📝 Backlog     | 价值待证：US-237 的换号保持整页重新载入（owner 2026-11-29 定），三端绑定的实例替换等真实需求                                                                                                                                                                                                                                                                                                                                                                                                                            | 立项池                    |
| [US-043](stories/core/US-043-entity-scoped-bucket-pull.md)                                                                                                                                                                                                                                                                                | 📝 Backlog     | 价值待证：购物车路径已由单分区批读做到只拉本人分区（一轮 3 次、条件推送 1 次），剩不走批读的多分区拉取，有实测损失再排                                                                                                                                                                                                                                                                                                                                                                                                  | 立项池                    |
| [US-244](stories/adapter/US-244-supabase-sync-metadata-round-trips.md)                                                                                                                                                                                                                                                                    | 📝 Backlog     | 价值待证：购物车路径已不单独问远端身份，剩不走批读的多分区拉取：A 去掉多余的问询 → B 拉取带回远端标识（候选）                                                                                                                                                                                                                                                                                                                                                                                                           | 立项池                    |
| [US-323](stories/collaboration/US-323-switch-branch-writes-never-lost.md)                                                                                                                                                                                                                                                                 | ✅ Done        | 切换进行中的写入不丢、不串分支（Admin V4）；拉取不切换的另一半是 US-332（批次 23）                                                                                                                                                                                                                                                                                                                                                                                                                                      | 批次 14                   |
| ADMIN-US-226 的平台缺口收尾（US-324 / US-333 / US-546 / US-547）                                                                                                                                                                                                                                                                          | ✅ Done        | 四条均已按批次 15 验收交付；其余缺口里 US-042、US-242、US-243、US-325、US-329、US-330、US-332、US-106、US-542 已排进批次 23，剩下的按立项池的准入条件跟踪                                                                                                                                                                                                                                                                                                                                                               | 批次 15（已交付）         |
| [US-910](stories/future/US-910-data-i18n.md)                                                                                                                                                                                                                                                                                              | 📝 Backlog     | 先证明语言启停入口、删除判据与迟到子行合入；不能只归因于缺夹具                                                                                                                                                                                                                                                                                                                                                                                                                                                          | 立项池                    |
| [US-704](stories/future/US-704-p2p-manifest-discovery.md) / [US-705](stories/future/US-705-p2p-byte-transfer.md)                                                                                                                                                                                                                          | 🚧 In Progress | 浏览器半边已验收（含 256 MiB 大文件，落盘经 storage 插件），TCP 直传与 1 GiB 大文件已在两个 Node 进程间验收；剩桌面 mDNS、presence TTL、离线凭据与桌面宿主（阶段 B）                                                                                                                                                                                                                                                                                                                                                    | 批次 7                    |
| [US-707](stories/future/US-707-p2p-cross-runtime-e2e.md)                                                                                                                                                                                                                                                                                  | 🚧 In Progress | 认证宿主已选定（Supabase + Cloudflare）；本轮做独立 demo 与浏览器半边，Electron 下一轮，Tauri 归阶段 B                                                                                                                                                                                                                                                                                                                                                                                                                  | 批次 7                    |
| [US-713](stories/future/US-713-p2p-admin-console.md)                                                                                                                                                                                                                                                                                      | ✅ Done        | 管理接口、信令踢下线与管理页已在真栈上验收 AC#1～#10；AC#11 由本仓库 main 首轮 CI 的 `e2e-remote` 作业确认                                                                                                                                                                                                                                                                                                                                                                                                              | 批次 7                    |
| [epic-012 P2P 会话与局域网协作](epics/epic-012-p2p-lan-collaboration.md)（US-709 / US-710 / US-711 / US-712）                                                                                                                                                                                                                             | 📝 Backlog     | 价值待证；以 US-708 为前置，owner 已定先做 US-709 整库克隆                                                                                                                                                                                                                                                                                                                                                                                                                                                              | 立项池                    |
| [US-603](stories/tooling/US-603-manual-release-preflight.md)                                                                                                                                                                                                                                                                              | ✅ Done        | 已交付：两个手工发布入口接入共享 preflight，拒绝路径、重建与两条入口对替身 registry 的真实发包（各发 73 个包，核对存储内容）都已验收                                                                                                                                                                                                                                                                                                                                                                                    | 本轮执行                  |

## 即办清单

- 批次 23 主线第 0 步 [US-249](stories/adapter/US-249-idb-lock-late-grant.md) AC#6：从 CI 产物的 `web-locks.json` 查清单页面里 `COMMIT` 撞的是哪一把锁；清掉之后进第 1 步，恢复 Admin 全栈 e2e 的三端放行。

## 排期批次

### 批次 23：Supabase 适配器与 Admin 协作包

owner 2026-12-18 要求下一步重点完成 Admin 协作包（`rx-admin-template/packages/collaboration`）与 `packages/rx-adapter-supabase` 相关的故事：本批排在其余批次之前，开新工作先从本批取，其余批次已在做的收尾照常。同日拍板的事项：

| 事项                                | 决定                                                                                              | 记在                                                                                |
| ----------------------------------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| 协作服务端迁到平台（epic-017 解锁） | 迁；TypeScript 引擎，Edge Function 与 Node 两个命令入口共用                                       | [epic-017 已冻结的决策](epics/epic-017-pr-only-team-data.md#已冻结的决策)第 1 条    |
| epic-017 的包划分                   | 一个新插件包 `rx-plugin-team`（客户端主入口、`./server` 引擎与命令入口、SQL 迁移随包）加三端绑定  | 同上第 2 条（名称在 US-321 开工时定）                                               |
| epic-017 的合并规则                 | 平台给默认（Admin 现行规则），审批阶段、主干保护档位与保留已有批准的开关由应用配；C04～C06 不放宽 | 同上第 3 条                                                                         |
| epic-018 的四个包（US-913～US-916） | 开源发布到 npm `@aiao`；协作包与产品脚本同 PR 改用、删掉原实现                                    | [epic-018 立项](epics/epic-018-server-public-packages.md#立项)                      |
| Admin 的三端放行                    | 恢复：改协作包的 PR 以 Admin 全栈 e2e 的 Angular、React、Vue 分片一起放行                         | [Admin D-40](../rx-admin-template/requirements/decisions.md#d-40恢复三端放行)       |
| US-226 连旧服务端                   | `rx_server_protocol()` 加能力位，没声明照旧按行计                                                 | US-226 技术笔记                                                                     |
| US-041 的做法                       | 改写走同一事务里的删后新建，不改表结构                                                            | US-041 技术笔记                                                                     |
| US-042 的保留策略                   | 照 Admin：不自动清理，保留到用户手动移除；共享设备退出即清由应用决定                              | [epic-015 待冻结的决策](epics/epic-015-identity-scoped-sync.md#待冻结的决策)第 2 条 |
| US-332 的做法                       | 远端提交导入到非激活分支，拉取全程不切换                                                          | US-332 技术笔记                                                                     |
| US-043 / US-244                     | 改基线，留在立项池                                                                                | 两条故事的「基线」                                                                  |
| 第 5 步的做法（owner 2026-12-19）   | 平台补十处缺口，产品功能留作扩展；Admin 独占授权函数；从零重建；不做上传过渡阶段                  | Admin D-42（链接见主线第 5 步）                                                     |

**主线：协作包与平台化。** 顺序列是优先级，前置列只写硬依赖；人手够时第 2、3 步可以并行。

| 顺序 | 范围                                                                                                      | 前置                                                                                                                                       | 关闭条件                                                                                                                                                                                    |
| ---- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0    | US-249（批次 22）                                                                                         | 无                                                                                                                                         | AC#6：本仓库 CI 的 Admin 全栈 e2e 不再因开库撞锁超时。撞锁的假红多出在 Angular / Vue 分片，恢复三端放行之前先清掉                                                                           |
| 1    | Admin 三端补验（[Admin D-40](../rx-admin-template/requirements/decisions.md#d-40恢复三端放行)，不成故事） | 0                                                                                                                                          | D-30 期间 `Done` 的 Admin 故事里写「三端」的 AC，在 Angular 与 Vue（含 `-en`）上补跑同一份全栈用例并恢复三端比对（ADMIN-US-225 AC#7），失败按缺陷修；之后改协作包的 PR 三端分片都是放行条件 |
| 2    | epic-018：US-913、US-914 → US-916 → US-915                                                                | 1（同 PR 改用协作包，要在三端放行恢复之后合入）                                                                                            | 四个包各自的 AC；协作包与产品脚本里不留原实现；按[发布计划](release-plan.md)发 npm                                                                                                          |
| 3    | 工作树地基：US-106、US-330、US-332、US-325                                                                | 无                                                                                                                                         | 各故事 AC；US-332 按导入到非激活分支实现，三端对称；Admin 自带的三端薄绑定与拉取时的两次切换在同一个 PR 里换成平台能力                                                                      |
| 4    | epic-017：US-239 → US-321 → US-322（✅ 三条都已交付）                                                     | 第 2 步的 US-913、US-914（服务端的验签与错误上报）与 US-915（成员、授权与邀请的 SQL 模板）；第 3 步的 US-106、US-330、US-332（客户端地基） | 各故事 AC；Admin 的单测、PostgreSQL 集成用例与全栈 e2e 作回归基线；开工时按下文「working-tree 交换与重放路径评审顺延的项」复核增量导出水位与合并图分页                                      |
| 5    | Admin 改用平台的协作能力：平台 US-334～US-343 加 Admin ADMIN-US-290                                       | 4                                                                                                                                          | 分阶段见下表；ADMIN-US-290 阶段 F 通过：协作包删掉上移的引擎、命令入口与迁移，改用平台包，预演栈从零重建与三端全栈 e2e（含 `-en`）通过                                                      |

**第 5 步分阶段。** 做法按 owner 2026-12-19 的决定（[Admin D-42](../rx-admin-template/requirements/decisions.md#d-42协作服务端迁到平台的做法)），Admin 一侧由 [ADMIN-US-290](../rx-admin-template/requirements/stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md) 承接。平台先行，Admin 按阶段跟进；每一阶段单独合入，平台故事以 `rx-plugin-team` 的单测、两个入口与真栈用例（及三端绑定用例）关闭，Admin 阶段以协作包单测、PostgreSQL 集成、Deno 入口与三端全栈 e2e 关闭。

| 顺序 | 范围                                                                                                             | 前置                            | 关闭条件                                                                                             |
| ---- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 5.0a | 平台第一批：US-334（事务内扩展点）、US-335（授权快照拆开）、US-341（成员规则与邀请列表）                         | 4                               | 各故事 AC；不给扩展、不改配置时 US-239、US-321、US-322 的用例不改断言通过                            |
| 5.A  | ADMIN-US-290 阶段 A：团队 SQL 并装，Admin 独占 `rx_caller_grants()`，行为不变                                    | US-335                          | ADMIN-US-290 AC#1、AC#2：两次安装字节一致，订单 RLS 在升级过程中没有拒绝窗口                         |
| 5.M  | ADMIN-US-290 阶段 M：成员与邀请改走平台 SQL                                                                      | 5.A、US-341                     | ADMIN-US-290 AC#3、AC#4                                                                              |
| 5.0b | 平台第二批：US-336（压缩合并）、US-337（阶段前置）、US-338（组合命令）、US-339（预览生命周期）、US-340（schema） | 4（US-339 另需 US-334、US-338） | 各故事 AC；新选项不设时行为不变                                                                      |
| 5.C  | ADMIN-US-290 阶段 C：存储切到 `rx_team`，上移命令经平台引擎，命令入口与读取视图形状不变；从零重建                | 5.M、5.0b                       | ADMIN-US-290 AC#5～AC#12：三端全栈 e2e 不改断言通过；`admin_private` 没有上移的表                    |
| 5.0c | 平台第三批：US-342（只读查询）、US-343（实时）                                                                   | 4                               | 各故事 AC，三端绑定对称                                                                              |
| 5.E1 | ADMIN-US-290 阶段 E1：实时改用 `TeamChannel`                                                                     | 5.C、US-343                     | ADMIN-US-290 AC#13                                                                                   |
| 5.E2 | ADMIN-US-290 阶段 E2：客户端改用平台客户端，删上移的命令入口与读取视图                                           | 5.E1、US-338 的客户端、US-342   | ADMIN-US-290 AC#14、AC#15；副线 US-329 的 Admin 替代做法（首次载入下载全部历史）在这里换成浅边界导入 |
| 5.F  | ADMIN-US-290 阶段 F：收尾                                                                                        | 5.E2                            | ADMIN-US-290 AC#16：预演栈从零重建全部演练通过，CI 三端分片与比对放行；本表第 5 步关闭               |

平台三批只有 US-339 依赖第一批的 US-334；人手够时 5.0b、5.0c 可以与 Admin 的 5.A、5.M 并行，排序按 Admin 解锁的先后。

**副线：Supabase 同步与本机数据，与主线并行。**

| 范围                                     | 前置                        | 关闭条件                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---------------------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| US-226                                   | 无                          | AC#1～#11：对端批量 10 条显示 1 条待拉；旧服务端照旧按行计；Admin 的库升级之后三个覆盖函数仍是 Admin 的版本                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| US-041                                   | 无                          | AC#1～#7：六个 SQLite 系后端与 PGlite 一致                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| US-042、US-242、US-243                   | 无                          | 各故事 AC；Admin「此设备上的数据」、本机副本修复与旧工作台库清除的替代做法同 PR 换成平台入口                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| US-542、US-329                           | 无                          | 各故事 AC，三端对称；Admin 的替代做法里遮罩写闸门、清撤销栈同 PR 换成平台能力；首次载入下载全部历史随 ADMIN-US-290 阶段 C（下发改走 `rx_team_commit_page()`）与阶段 E2（客户端改用 `TeamCommitClient.download`）换成浅边界导入                                                                                                                                                                                                                                                                                                                               |
| 全库咨询锁的并发基准（验证项，不成故事） | ADMIN-US-281～286（已交付） | 已测（[基准记录](../rx-admin-template/requirements/plans/append-lock-benchmark-verification.md)，复验 `pnpm nx run admin-collaboration:benchmark-append-lock`）：一个不停写入的客户端就让锁约三成的时间被占；购物车、结算、订单写入与发布合并混合时 3～4 个同时在途的写事务就饱和（本机 560～660 次写入/秒，再加并发吞吐不再增长、只是排队变长），相当于几千个同时在改购物车的用户，Admin 的现实负载到不了，不在根需求立项；立项条件见 Admin [后续验证与优化：日志游标与全库锁](../rx-admin-template/requirements/roadmap.md#后续验证与优化日志游标与全库锁) |

凡是同 PR 改了 Admin 协作包的（第 2、3、5 步与副线里 Admin 的改用），合入要等第 1 步恢复三端放行。

与这两个包相关、不进本批的：US-043 / US-244（购物车路径已由单分区批读消掉，剩不走批读的多分区拉取）；US-240（换号保持整页重新载入）；US-326 / US-327 / US-328 / US-331（价值待证：Admin 已有实测或不再需要）与 US-543 / US-544（Admin 已不需要）；US-912（信令）；US-541（看板团队版）；下文 epic-006 评审顺延的「supabase 只把 main 的变更落实体表」（先定服务端按什么判定激活）。理由与准入条件见立项池与各自条目。

### 批次 3：能力补齐（可并行开 PR）

| 顺序     | 范围            | 关闭条件                                                        |
| -------- | --------------- | --------------------------------------------------------------- |
| 并行收尾 | US-018          | 已交付：原 PR 补注与 Release 文本均就位                         |
| 并行收尾 | US-211 / US-219 | 当前构建/工具/设备矩阵可复验，未验证的设备与平台不扩大支持声明  |
| 并行收尾 | US-403          | 默认组件已改用控制器；AC#14 的三端 e2e 复跑经 PR #12 的 CI 通过 |

US-211/219 有人工宿主验收，不用单元测试通过替代。

### 批次 5：模型驱动后台首版（epic-010 已解锁）

当前由 `rx-admin-template` 统一管理三端产品需求，应用配置与扩展仍在对应框架项目中孵化，范围见 [ADMIN 产品路线图](../rx-admin-template/requirements/roadmap.md)。
US-528 保留 Backlog；待明确发布产物、具体业务任务与试用者后，再验证仓外安装、样式 / WASM、CRUD 和重开闭环及真实接入增量。
本轮不实施独立复制，workspace 模板代码量不能推导独立接入收益。

已交付：后台外壳扩展 US-530 / US-531 / US-532 / US-533（偏好中心、布局与页签、快捷键与命令面板、顶栏部件与通用设置）。三框架公共包的组件单测与 `rx-admin-template` 三个工作台的完整栈 e2e、axe 走查同批验收，各故事 AC 全部通过后关闭。

### 批次 6：看板首轮切片（epic-011 已解锁）

owner 已批准以完整单人演示应用驱动 US-534～US-540，范围与默认决策见
[epic-011](epics/epic-011-task-board-domain-model.md#首轮可开工切片)。
当前收尾按 US-537、US-540 的保留 AC 推进，组合验收由 `apps/dev-rx-board` 承接。
US-541 团队版没有随首轮解锁，仍按具名团队症状和身份/冲突合同准入。

| 范围   | 关闭条件                                                                               |
| ------ | -------------------------------------------------------------------------------------- |
| US-537 | 已交付：真实 idb 栈上配额不足提示释放空间、只整库删除本次目标（owner 定 VFS 子类映射） |
| US-540 | 已交付：AC#7 由开发者专用初态构建承接（owner 定），正式构建仍只把演示数据装进新库      |

### 批次 7：局域网 P2P 大文件共享（P2P epic 已解锁）

owner 已决定推进 US-704～US-707，US-713 管理后台随独立 demo 交付，记录见 [epic-013 P2P](epics/epic-013-p2p-file-share.md#价值待证)。
框架无关的协议层 `@aiao/rx-plugin-p2p` 先行；它的内存协议测试不充当任何 AC 的验收证据。

| 范围   | 关闭条件                                                                                                                                                                                                                                                                                                                                        |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| US-704 | 认证宿主已定为 Supabase Auth + Cloudflare Worker，用户/设备标识与服务端授权合同已明确；桌面离线凭据有效期在 US-707 阶段 B 冻结。完成服务器信令、桌面 mDNS 与会话握手，持有断言按 US-708 在请求时做并按 AC 验收                                                                                                                                  |
| US-705 | 浏览器两上下文与桌面双进程的直传、续传与多源按 AC 验收；桌面 TCP 以链路加密为前置。浏览器半边的直传、坏块重拉、续传、多源、落盘经 storage 插件（AC#5，旧目录 p2p-files 一次性迁入）、进度不进同步与 256 MiB 大文件已验收，两个 Node 进程经 TLS TCP 的同一套块协议与 1 GiB 大文件已验收；剩桌面宿主上的落盘与进度不进同步（AC#7）与 Tauri 侧接入 |
| US-706 | 已交付：服务器回退、未认证拒绝、坏 peer 退避、回退字节与清单不符时报错不落盘、伪造 `holderId` 被拒与桌面链路加密均已验收，AC 全部通过后关闭                                                                                                                                                                                                     |
| US-707 | 阶段 A 浏览器双 context、Electron 双进程与服务器回退进 CI；阶段 B Tauri 双进程、离线局域网与大文件自动化                                                                                                                                                                                                                                        |
| US-713 | Worker 管理接口、信令踢下线与管理后台页面；AC 在真实 Supabase 栈与本地 Worker 上验收，处置结果以数据库与 R2 的实际状态为准；AC#11 已由本仓库 main 首轮 CI 确认，已关闭                                                                                                                                                                          |

### 批次 8：按授权分区同步（epic-015 已立项）

owner 明确了目标：不同用户同步到自己有权限的数据，没登录的用户能看到全部公开数据。本批的 US-033、US-035、US-036 已全部完成，
`dev-rx-supabase` 的 `/catalog` 在同一个后端上完整演示（见 [epic-015](epics/epic-015-identity-scoped-sync.md#演示)）；写入与实时刷新随后。

2026-11-25 owner 授权写入与变更历史两条后续（不分先后，可并行开 PR）：

| 范围   | 关闭条件                                                                                       |
| ------ | ---------------------------------------------------------------------------------------------- |
| US-034 | 商品在本地增删改可撤销/重做，推送后锁定；被拒按 US-218 对齐；Supabase 真栈与 demo 组件测试通过 |
| US-229 | 三个写入点都记历史、读取 RPC 只对能编辑的成员开放并按列脱敏；SQL 回归与生产升级通过            |

同步日志不带正文的规则不变，完整前后快照只进 US-229 的历史表。实时刷新仍在后续。

### 批次 9：关系数据同步

2026-11-25 owner 授权，按顺序推进，每个 PR 先写红测试：

| 顺序 | 范围                   | 关闭条件                                                                                        |
| ---- | ---------------------- | ----------------------------------------------------------------------------------------------- |
| 1    | US-037                 | 子实体先声明时 `push()` 不再被拒、不再删本地行；汇总与失败计全；PGlite 与 Supabase 真栈用例通过 |
| 2    | US-227 阶段 A          | demo 自有表与订单页；一对多、多对一、级联删除、外键被拒的两身份远端 e2e 通过                    |
| 3    | US-228 + US-227 阶段 B | 关联行 id 确定性派生、中间表同步类型跟随两端、DDL 契约；并发关联同一对只落一行                  |
| 4    | US-038 + US-227 阶段 C | 依赖图按可空外键断环、`rx_mutations` 延迟列、拉取补齐；shop 夹具全量注册后推拉正常              |

US-038 改 `rx_mutations` 的签名，随 PR 附迁移文档与 `production/rx-change-grants.sql` 的签名清单；US-229 若先合入，US-038 的重构要保留它加的历史写入。

### 批次 10：本机修改工作台（epic-016）

2026-11-26 owner 授权实现全部 7 条故事，在 `supabase-log-access-baseline` 上推进：先修核心缺口，再统一 `dev-rx-supabase` 三页的界面。
故事间的依赖见 [epic-016 交付顺序](epics/epic-016-local-change-workbench.md#交付顺序)，执行顺序如下：

| 顺序 | 范围                                                                 | 现状   | 关闭条件                                                                                                                            |
| ---- | -------------------------------------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| 1    | US-318 级联删除记进同一个事务                                        | 已交付 | 删带证件的客户后一次撤销整组恢复，互相引用的也撤得回来                                                                              |
| 2    | US-316 多仓库撤销作用域                                              | 已交付 | 几个实体合起来撤，跨它们的事务整条撤，不撤到别的页面                                                                                |
| 3    | US-317 待推送清单                                                    | 已交付 | 清单与待推数同一口径                                                                                                                |
| 4    | US-233 待拉数准确                                                    | 已交付 | 推完一刷新不再虚高；分区按真实条数计                                                                                                |
| 5    | 应用地基                                                             | 已交付 | 三者单测通过，顶栏与面板能按页面登记渲染                                                                                            |
| 6    | 顶栏、同步中心、操作历史面板（US-230 阶段 A → B → C、US-231 阶段 A） | 已交付 | 顶栏编辑组与同步组、面板开关与快捷键；待拉数接 US-233；同步中心列出待推送清单与字段级改前改后，接 US-317                            |
| 7    | 三页接入（US-232、US-231 阶段 B）                                    | 已交付 | Todo、商品、订单登记按钮，移除页面内的推拉与撤销；商品「模拟服务端变更」收进右侧抽屉；订单页整条撤销跨实体的事务，接 US-316、US-318 |
| 8    | 收尾                                                                 | 已交付 | 远端 e2e 改锚点并补新用例、本地 e2e；README、各故事 AC 与状态；`pnpm audit:requirements` 与 lint / typecheck / test / build         |
| 9    | 订单页一个窗口就能测（US-235）                                       | 已交付 | 页面上的「怎么测」、远端数据面板与模拟别人改远端、未推送标记、生成示例数据、嵌套布局；远端 e2e 单窗口用例                           |
| 10   | 同步状态一轮问完（US-236）                                           | 已交付 | 打开页面状态统计只问几次远端、不随仓库数增加；频道订阅上只重算一次；系统表不进拉取；待拉数与逐仓同口径                              |

e2e 锚点与界面改动在同一步迁移，场景一条不删。

2026-11-27 owner 追加 US-235：订单页交互太差、看不出怎么测，要优化交互。只动订单页与它的测试，不新增 SQL。

### 批次 11：租户内成员权限（epic-015 续）

2026-11-26 owner 授权：按 epic-015 的成员权限区分管理员与员工，不做全局角色；服务端、本地判定与三端界面都做，`dev-rx-supabase` 完整演示。
员工看不到远端变更历史，能看成本价（列权限按数据库角色授予，分不出人）。

| 顺序 | 范围                   | 现状   | 前置                                                                          | 关闭条件                                                                                                                                                                                           |
| ---- | ---------------------- | ------ | ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | US-234 阶段 A          | 已交付 | 服务端部分无新前置；演示部分要批次 10 的 US-230 阶段 A、US-231 阶段 A、US-232 | 参考 SQL：成员权限、`rx_caller_grants()`、写策略与历史可见性同口径、防自我提权、最后一个管理员；真栈普通身份用例；商品页的身份与权限、员工只读、成员与权限面板、降权后推送被拒；远端 e2e 与 README |
| 2    | US-029 阶段 A → B      | 已交付 | US-027（Done）、US-035（Done）                                                | 作用域声明与校验；授权快照与本地判定，本地后端结果一致                                                                                                                                             |
| 3    | US-029 阶段 C ∥ 阶段 D | 已交付 | 阶段 B；C 还要 US-234 阶段 A                                                  | C：Supabase 授权来源与真栈用例；D：rx-model 行级能力，Angular / React / Vue 同一组 e2e                                                                                                             |
| 4    | US-234 阶段 B          | 已交付 | US-029 阶段 C                                                                 | `CatalogItem` 声明作用域，商品页改读引擎能力，员工本机写当场被拒，离线沿用授权快照                                                                                                                 |

本地判定只是快速失败，安全边界只在 RLS；每个阶段一个 PR，先写红测试。

### 批次 12：提交图远端交换（服务 ADMIN-US-221）

[epic-014](epics/epic-014-commit-graph-remote-exchange.md) 的 US-319（导入远端提交）与 US-320（discard / restore 回写业务表）已交付。
它们跨过 epic-006 v1「纯本地、discard 不回写业务表」的边界；剩下的是随下一次发布单列这次语义变化，见[发布计划](release-plan.md#④-discard--restore-改写业务表签名不变语义变了)。

### 批次 13：Supabase 标准接入（epic-015 续，Admin 是首个三端业务验收）

2026-11-28 owner 定方向：应用连 Supabase 要有一套标准逻辑，`rx-adapter-supabase` 能解决的由它解决；Admin 里有而平台没有的场景，列故事补齐成可复用能力。
评估结论与 Admin 侧的接入顺序见 [Admin 的 Supabase 接入标准化计划](../rx-admin-template/requirements/plans/supabase-standardization-tasks.md)。

| 顺序 | 范围   | 前置                   | 关闭条件                                                                                          |
| ---- | ------ | ---------------------- | ------------------------------------------------------------------------------------------------- |
| 0    | US-040 | US-035、US-527（Done） | 已交付：恢复时核对身份绑定，SQLite 一族、PGlite 与桌面 host 同一口径；ADMIN-US-222 AC#7 验收      |
| 1    | US-237 | US-035（Done）         | 已交付：会话层与 dev-rx-supabase 改用，远端 e2e 通过；Admin 接入由 ADMIN-US-223 验收              |
| 2    | US-039 | US-029（Done）         | 已交付：库级作用域的写判定与三端 `EntityList` 显隐；PGlite 与六个 SQLite 系后端同一组契约用例一致 |
| 2    | US-238 | US-029、US-035（Done） | 已交付：不走日志同步的库只调授权函数、不订阅变更频道；只部署最小安装集的一次性栈上真栈用例通过    |

US-040 是 ADMIN-US-222 验收时发现的平台缺口，已先行交付。US-237 已交付，Admin 的 ADMIN-US-223 可以开工；换号保持整页重新载入（owner 2026-11-29 定），热切换登记为 US-240、在立项池。US-238（最小安装集 `docker/sql/production/rx-identity-grants-only.sql`）与 US-039（`AiaoRxOptions.access` + `access: { scope: 'database' }`）都已交付，Admin 的 ADMIN-US-224 可以开工。仅经 PR 的可复用化（epic-017）不在本批，排在批次 23。

### 批次 14：切换分支期间的写入（Admin ADMIN-US-226 平台缺口 1）

Admin 阶段 0 的 V4 实测：拉取窗口内整段落在 `switchBranch()` 进行中的保存，平台报成功却不在任何分支上。产品负责人定由平台本轮修复，Admin 的 ADMIN-US-230、ADMIN-US-250 在它交付前保持 Blocked；缺口 1 的另一半（拉取不切换）是 US-332，在立项池。

| 顺序 | 范围   | 前置                   | 关闭条件                                                                                                                          |
| ---- | ------ | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| 1    | US-323 | US-306、US-308（Done） | 切换进行中的写入整笔落在确定的分支上，不丢、不串；六个 SQLite 系后端、PGlite 与 sqlite-wasm 浏览器层一致；Admin V4 以意外通过报红 |

ADMIN-US-226 尚未排期的平台缺口按下方立项池的准入条件跟踪；各自的 Admin 侧做法已写明，不阻塞本轮交付。

### 批次 15：Admin 收口的平台前置（已交付）

owner 2026-12-06 要求 Admin 本轮范围内的故事全部收口（[Admin 收口计划](../rx-admin-template/requirements/roadmap.md#收口计划)），把挡着 Admin 验收的四条从立项池挪进本批。US-333、US-547、US-546、US-324 均已验收交付；三端对称与六个后端的证据按各故事 AC 收集。

| 顺序 | 范围   | 前置                               | 关闭条件                                                                                                                                 |
| ---- | ------ | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | US-333 | US-306、US-308、US-323（Done）     | 普通写入口带预期分支（含激活次数）与记录基线，落库同一事务核对；六个后端确定时序一致；三端类型对称；Admin ADMIN-US-250 AC#8、AC#9 转通过 |
| 2    | US-547 | US-333                             | 实体表单区分同字段冲突、预期分支不符与其他写入错误，保留输入、按字段选定后再保存；三端同名同断言；Admin ADMIN-US-250 AC#16 转通过        |
| 3    | US-546 | 无（与 1、2 并行）                 | EntityList 只用键盘定位行、打开详情、删除，焦点回到原行，读屏可读、axe 零违规；三端对称；Admin ADMIN-US-238 AC#3 转通过                  |
| 4    | US-324 | 无（开工前先补超限分批的对照测试） | 工作树超过单个提交上限时按序拆成连续提交，只接受上限、不挑子集；六个后端与三端一致；Admin ADMIN-US-229 AC#7 转通过                       |

### 批次 16：模型输入控件换成 ui-sdk

owner 定下四点：表格单元格编辑器一起换、视觉按 daisyUI、日期时间用日期选择器与时间输入并排、修正纯日期的时区语义。阶段与日期值约定见故事正文。

| 顺序 | 范围   | 前置 | 关闭条件                                                                                                                                       |
| ---- | ------ | ---- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | US-548 | 无   | 表单、查询构造器与表格编辑器的日期 / 时间 / 数字 / 颜色改用 ui-sdk；纯日期任意时区不错日、纯时间能存；三端同名同断言；e2e 读回一致、axe 零违规 |

### 批次 17：Admin 外壳换成 ui-sdk

延续批次 16 的决定（视觉按 daisyUI、不引入 `web.css`）。语言、时区与页签右键菜单、锁屏、命令面板、偏好抽屉与设置控件三端同步换成 ui-sdk；侧栏菜单树保持原生折叠。

| 顺序 | 范围   | 前置 | 关闭条件                                                                                                                        |
| ---- | ------ | ---- | ------------------------------------------------------------------------------------------------------------------------------- |
| 1    | US-549 | 无   | 已交付：三端同名同断言的组件用例、lint、类型检查与构建通过；完整栈上复跑外壳 e2e 与 axe，锁屏、命令面板、抽屉与打开的菜单零违规 |
| 2    | US-550 | 无   | 三端 EntityList 接入独立数据库的模型数据源，管理端订单与资产共用实体列表交互                                                    |

### 批次 18：Supabase 远端身份核对并进请求

owner 定在 Admin 用户端同步优化里实现，取代暂缓的 P6（写入回执带回对账增量）。#306 合入之后接着做，与批次 19 同一个 PR 评审合入；公共包与 Admin 请求预算用例同一 PR。

| 顺序 | 范围   | 前置                    | 关闭条件                                                                                                                                         |
| ---- | ------ | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1    | US-245 | US-236（Done）、P5 批读 | 已交付：写入在事务里核对远端身份、对不上整批回滚；三个入口推迟核对；Admin 只改购物车的一轮 3 次、结算 3 次；SQL 回归、全栈用例与独立安全评审通过 |

### 批次 19：订阅之后的待拉校验由批读结清

owner 2026-12-16 选定「拉取等订阅就绪」：批读等实时订阅有了结局再发，覆盖了就不再统计，不改协议与核心包。与批次 18 同一个 PR。

| 顺序 | 范围   | 前置                      | 关闭条件                                                                                                                                     |
| ---- | ------ | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | US-246 | US-245（同一 PR）、US-236 | 已交付：批读等订阅这一批有了结局（最多 2 秒），订阅之后的整库批读完整结束时不再统计；Storefront 登录后重载 7 次、回访 5 次，访客 3 次与 2 次 |

### 批次 20：写入带回读取、条件写入与公开目录共享快照

owner 2026-12-16 定下 Storefront 计划的 P6～P8 一起实现，推到批次 18、19 的同一个 PR（#307）；清单在共享缓存里最多陈旧 30 秒。公共包与 Admin 请求预算用例同一 PR。

| 顺序 | 范围   | 前置                    | 关闭条件                                                                                                                         |
| ---- | ------ | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| 1    | US-044 | US-245、P5 批读         | 已交付：`rx_mutations_reconcile` 写完在同一个事务里带回推后对账的那一段，推后拉取用它落库；游标不越过并发变更由真实 SQL 用例验证 |
| 2    | US-247 | US-044（同一个函数）    | 已交付：条件写入代替推前读取，结算取同一把分区锁；双连接交错与两台设备收敛用例通过，Storefront 加购 1 次                         |
| 3    | US-248 | P5 批读、Admin 协作服务 | 已交付：访客库先看版本清单、第一次打开取按版本共享的快照；访客重载与登录用户的每一轮不再批读公开目录                             |

### 批次 21：站点全文按包分片

owner 2026-12-17 选定按模块分片、不调高上限：PR #307 加的文档让 `llms-full.txt` 超出 12 MiB，website-build 失败。随 #307 同一个 PR。

| 顺序 | 范围   | 前置     | 关闭条件                                                                                                                                           |
| ---- | ------ | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | US-604 | US-602 B | 已交付：API 页按包拆进 `llms-api/`，全文只收手册；PR #307 的 website-build 通过（全文 1.3 MB，64 个分片，最大 1.9 MB），预览站的分片地址返回纯文本 |

### 批次 22：主线程 IndexedDB 的锁超时缺陷

owner 2026-12-17 选定修掉：Admin 全栈 e2e 开库时撞锁，同一提交 4 轮挂 3 轮。原定随 #307，#307 先行合入，改由 aiao-io/rxdb#308 交付；仓库迁到 aiao-io/aiao 后，改动连同评审修正迁入本仓库交付。

| 顺序 | 范围   | 前置   | 关闭条件                                                                                                                                                                 |
| ---- | ------ | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1    | US-249 | US-241 | 适配器接管 `idb` VFS 的跨连接锁：超时之后迟到的锁当场放开，没拿到访问锁按忙处理（已交付）；本仓库 CI 的 Admin 全栈 e2e 不再因开库撞锁超时（2 轮 64 片仍有 1 例，未通过） |

批次 23 把 US-249 排在主线第 0 步：撞锁的假红多出在 Angular / Vue 分片，恢复三端放行之前要先清掉。

### 线 A：桥接版本发布（owner 门控）

`v0.0.30` 已按迁移发布（9 → 10，桥接 `v0.0.29`）；下一次迁移的桥接锚点是当前系统 schema 10 的最近一次发布，现为 `v0.0.30`。此处仅保留引用入口，不重跑 v0.0.26 的历史操作；执行以 [发布计划](release-plan.md)为准。

### 立项池（待 owner 决策，未进任何批次）

| 故事                              | 准入条件                                                                                                                                                                                                                                                          |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| US-910                            | 先完成故事中的能力/持久化合同验证；locale/fallback 复用 US-911 的同一份定义，不预先承诺无需同步改动                                                                                                                                                               |
| US-541                            | 具名团队离线协作症状出现后，先冻结身份、成员权限、RLS 与冲突合同                                                                                                                                                                                                  |
| US-709 / US-710 / US-711 / US-712 | 以 US-708 为前置；各故事「解锁条件」出现后由 owner 解锁，排序上 US-709 整库克隆在先                                                                                                                                                                               |
| US-240                            | 换号的整页重新载入在某个应用里造成可描述的损失；先定实例替换时订阅与在途请求的收尾                                                                                                                                                                                |
| US-043 / US-244                   | 价值待证：购物车路径的空查与元数据往返已由单分区批读（Storefront 计划 P5）与 US-245、US-247 消掉（见两条的「基线」），剩不走批读的多分区拉取；在那条路径上实测出用户可见损失（同步耗时、配额）再排。US-043 先定登记形状，US-244 阶段 B 另需合约版本协商与安全评审 |
| US-543 / US-544                   | epic-010 已批准的外壳扩展之外的新范围，owner 决定排期；Admin 的 D-25、D-26 之后不再被 Admin 需要（US-542 已排进批次 23）                                                                                                                                          |
| US-326 / US-327                   | 价值待证：ADMIN-US-247 / ADMIN-US-268 解锁，或出现第二个使用方；Admin 的 D-29 之后 ADMIN-US-268 不做文件恢复，US-327 不再被 Admin 需要                                                                                                                            |
| US-328 / US-331                   | 价值待证：出现需要它们的新产品场景，且该场景通过 epic-006 的准入评审；Admin 的 ADMIN-US-260 已撤回，不再作解锁依据（[Admin D-38](../rx-admin-template/requirements/decisions.md#d-38撤回受阻的五条故事并归档)）                                                   |
| US-912                            | 服务端公共包（epic-018）里的信令抽包：owner 拍板开源化与发布决策后开工（同 epic 的 US-913～US-916 已排进批次 23）                                                                                                                                                 |

### epic-006 评审顺延的架构项

epic-006 两份评审报告（`next-0912` 与 `review` 分支复核）收口时顺延的架构项，不挡 epic-006 任何故事关闭。
**每一项的判据、修法与「不做的理由」都写在对应代码的 TSDoc 里**，这里只登记「它挡着什么」和「谁来定」。
两份报告都已删除，代码注释是唯一副本。

| 项                                                                                | 挡着                                                                                                                                                                           | 前置决策 / 判据位置                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 提交图校验的「最后已验证 HEAD」水位（BFS 剪枝）＋ `list-commits` 的按分支派生结构 | 每次 commit / discard / restore / 切分支都全量重哈希整张可达图，O(N)；增量导出同样按整段历史付费，见下节「增量导出的按分支水位」                                               | **这是一次规格变更，不是性能重构**：剪枝直接违反 [US-305](stories/collaboration/US-305-commit-graph-head.md) FR-051「MUST 遍历**完整**可达父链」与原规格 SC-013「可达祖先损坏时三条入口各自报 `commit_graph_corrupted`」（`git show f9528e8f:specs/001-working-tree-commits/spec.md`），要先改 US-305 的 FR-051 与 epic-006 的验收。两条共用同一份 ref 状态，必须一起做。判据见 `packages/rx-plugin-working-tree/src/commit/commit-graph-guard.ts` 与 `commit/list-commits.ts` 的 `@remarks` |
| `IRepository` 要不要长出聚合能力（`GROUP BY` / `COUNT`）                          | `working-tree/status.ts` 的两次顺序 `COUNT(*)`                                                                                                                                 | core ↔ plugin 公开面决策。另一条路（插件走 `executor.query()` 裸 SQL）会是本插件第一处生产裸读，方言返回类型与列名大小写不一致、测试替身只认结构化查询。判据见 `status.ts` 的 `readOriginBreakdown` `@remarks`                                                                                                                                                                                                                                                                               |
| 跨后端公共层落在哪个包 ＋ 语句收集协议统一（数组 vs `---STATEMENT_SEPARATOR---`） | 两个 `version/switch-result.utils.ts`、两个 `version/switch_branch.ts`、两处 `ensureBranchActiveKey`                                                                           | 两个适配器互不依赖，公共层放任一端都新增跨适配器边；核心拥有方言 SQL 等于让核心知道方言。**抽完只剩骨架**（类型口径、绑定与批量、值编解码、客户端协议四处都是方言原语），判据逐条写在这四个文件的 `@fileoverview` / `@remarks` 里。合一之前**任何改动必须两端同改**                                                                                                                                                                                                                          |
| `activated` 改由 schema 从 `activeKey` 推出（生成列）                             | 17 处生产写点手工维护 `activated` 与哨兵同进同出（口径 `activated ⇔ activeKey = '*active*'`）                                                                                  | 要动 6 个适配器的 system schema 迁移并给既有库写迁移步骤；只改写点不改 schema 等于把手写换成同样多的调用。US-314 B1.2 起 `activeKey` 多了可写检出位的持有键、不再能由 `activated` 推出，原先的两种方向（`activeKey` 改生成列、`WHERE activated` 部分唯一索引）都装不下持有键，方向反过来。判据见 `packages/rx/src/system/branch.ts` 的 `AiaoRxBranch` `@remarks`                                                                                                                             |
| 适配器长出「批量取现存表名」的公开能力                                            | `AiaoRx.ts` 每次 `connect()` 十几次顺序 `isTableExisted` 探测                                                                                                                  | 一次适配器公开面扩张（6 个后端两种方言各一遍），且落在全仓都走的连接路径上。判据见 `#ensureSystemTables` 的 `@remarks`                                                                                                                                                                                                                                                                                                                                                                       |
| 物化 staging 页 payload 的加密信封校验                                            | 来源方把加密列交成明文时，明文照样落进 `rx_working_tree_materialization_page.payload`；失败 / 中断的 attempt 刻意不删，残留到调用方 `discardMaterializationAttempt` 为止       | 本模块不认识业务实体、分不出哪一格该是加密包，校验只能落在来源方的 `projectPage` 一侧或快照来源的登记处；今天来源是同步插件自动登记的那一个，页里是远端变更记录的原样 patch。判据见 `packages/rx-plugin-working-tree/src/working-tree/working-tree-materialization-page.entity.ts` 的 `payload` `@remarks`，门禁边界见 `git show f9528e8f:specs/001-working-tree-commits/threat-model.md` §7                                                                                                 |
| `WorkingTreeEntry.fingerprint` 要不要从 FNV-1a/32 换成 SHA-256                    | 今天不挡——没有生产代码比较这一列（US-308 交付的冲突检测也不读它）；有消费者按身份逐对比较之后才生效，误判相等约 2⁻³² / 对                                                      | 由首个比较这一列的消费者定。代价是捕获热路径上每次写多算一遍纯 JS 摘要、列宽 8 → 64 位；同步的 `sha256Hex` 现成，不需要异步也不需要新依赖。判据见 `packages/rx-plugin-working-tree/src/working-tree/capture-runtime.ts` 的 `fingerprintOf` `@remarks`                                                                                                                                                                                                                                        |
| 活 count 查询的刷新成本                                                           | 热表上每一条命中 where 的 CREATE / REMOVE 与跨 where 边界的 UPDATE 都打一次整表 `COUNT`；`refresh$` 走 `switchMap`，只丢弃过时那一轮、不合并刷新                               | count 结果没有 id 级基线，本地 ± 调整不安全；要降成本得先给 count 结果配一个能与事件对齐的水位，或者给刷新加合并窗口。判据见 `packages/rx/src/query/merge_create.ts` 的 count 分支注释                                                                                                                                                                                                                                                                                                       |
| 同步跳过的远端分支没有持久标记                                                    | 远端不修，`invalid-id` 的分支连同它的子孙每轮重拉、重跳，一直占位                                                                                                              | 要不要记「已知坏行」、记在本地还是只上报，由同步层定；调用方今天已能用 `SyncBranchesResult.skipReasons` 区分会自愈的跳过与永久跳过。判据见 `packages/rx-plugin-sync/src/sync-branches.ts` 的 `skipped` TSDoc                                                                                                                                                                                                                                                                                 |
| supabase 只把 main 的变更落实体表                                                 | 在 feature 分支上激活时的编辑推上去只留 `AiaoRxChange` 记录、不进实体表，与本地「任意分支可激活」的语义不一致                                                                  | 先定服务端按什么判定「激活」（按连接、按用户还是全局）。判据见 `packages/rx-adapter-supabase/src/supabase.merge-changes.ts` 的 `isMainBranch` 注释                                                                                                                                                                                                                                                                                                                                           |
| UPDATE 门控在实体缓存未命中时判不出 where 跨界                                    | 他 tab 转来的增量 UPDATE 落到没缓存该实体的 tab（只挂 count 的 tab 最典型）时，复合 where 的其余字段两侧同为缺失：count 跨界与 find 系的「新匹配」都判不出来，结果静默停在旧值 | 修法二选一：门控改判「where 用到的字段是否齐全」，或跨 tab 事件改带整行。「缓存命中与否」当不了判据——未命中时 `serialize` 会把残缺实体写进缓存。判据见 `packages/rx/src/query/need_refresh_update.ts` 的 `count_boundary_crossed` 注释                                                                                                                                                                                                                                                       |

### working-tree 交换与重放路径评审顺延的项

rx-admin-template 分支深度评审中确认成立、但修法要先定设计或代价远超当前收益的 `@aiao/rx-plugin-working-tree` 项，不挡任何故事关闭（US-319、US-320 已 Done）。与上表第一行共用按分支派生结构的条目必须与它一起做。路径相对 `packages/rx-plugin-working-tree/src/`。

| 项                                       | 现状与代价                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | 不做的原因 / 先定什么                                                                                                                                                                                                                                                                                                                                                                     | 何时必须处理                                                                                                                                                                                                                                           |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 增量导出的按分支水位                     | US-321 复核之后：`commit/commit-exchange.ts` 的 `readCommitExportPage()` 在 `afterCommitId` 位于 HEAD 的第一父链上、中间没有合并提交时只读这一段（`readLinearIncrement()`，推送的常见形状）；中间有合并提交或 `afterCommitId` 不在这条第一父链上时仍先从 HEAD 走完整张可达图、再把 `afterCommitId` 的祖先整段走一遍。导出之前的损坏守卫（`assertCommitGraphIntact()`）仍逐层读完整条历史：PGlite 内存库上 1000 个提交时导出最后 1 个约 290 毫秒（快路之前约 740 毫秒），在受管写事务里 | 要一份按分支存的水位结构，它与上表第一行的「最后已验证 HEAD」水位＋`list-commits` 按分支派生结构是同一份 ref 状态，而那一项是规格变更（US-305 FR-051），三者一起做。先定：水位存在 ref 行还是独立表，提交图损坏或历史改写时怎么失效                                                                                                                                                       | 平台的 `TeamCommitSync.push()`（US-321）与 Admin 协作包每次推送都调 `exportCommits({ afterCommitId })`；本机历史到几千个提交、守卫那一段的推送延迟可感知时                                                                                             |
| 合并图上的 `listCommits({ limit })` 分页 | `commit/list-commits.ts` 的 `traverseFromHead()` 见过合并提交后忽略 `budget`、走完全图再排，`limit` 在合并过的分支上不再限成本；BFS 每层一次 `loadCommitsByIds()`，5000 个提交带一个合并时每次翻页约 5000 次往返                                                                                                                                                                                                                                                                       | 为保排序正确而做的取舍，写在 `traverseFromHead()` 的 `@remarks`；[US-319](stories/collaboration/US-319-remote-commit-import.md)「已知边界与遗留风险」登记了同一成本。先定：给提交加 generation number（要改提交表与导入、本地两条写路径），还是做增量拓扑排序（边遍历边产出、凑满一页即停）                                                                                               | 导入过合并提交的分支（US-319 AC#6 的路径）打开提交历史；Admin 协作包 `client/team-tasks.ts` 的 `headOf()` 用 `listCommits({ limit: 1 })` 读头，分支历史里有合并提交后每次读头都走全图（平台客户端不经它读头，US-321 复核；Admin 改用平台之后随之退役） |
| 导入批次的量级上限                       | `working-tree/import-batch.ts` 的 `checkCommitExchangeBatch()` 只判形状，不限批次长度、父数、单元数与补丁大小；`working-tree/import-command.ts` 的导入整批在一个写事务里逐提交串行往返                                                                                                                                                                                                                                                                                                 | 平台层加上限会破坏「首次导出的整条历史可原样导入」的契约（`exportCommits()` 不给 `afterCommitId` 时一次交回整条历史）。今天唯一的服务端使用方 Admin 协作包自己设了上限（`src/commit.ts`：每批 100 个提交、请求体 4 MiB、单提交 10000 项变更）。先定：平台是否设独立上限、设哪几项与取值——只限单提交量级时本地写路径要同口径，否则本地能写出导不进的提交；连批次长度一起限，导出须同时分页 | 出现第二个服务端使用方且它不自设上限时；或插件 README 的服务端示例被照搬到不设限的部署                                                                                                                                                                 |
| 首次全量导出的流式化                     | `readCommitExportPage()` 不给 `afterCommitId` 时，`readStoredUnitsOf()` 已按每批 500 个 id 分段 `in` 查询，但仍把整条历史的变更集行一次物化进内存、整页交回                                                                                                                                                                                                                                                                                                                            | 「一次导出交整页」是公开 API 的形状（`CommitExportPage`），改流式或分页是一次公开 API 变更。先定：在 `CommitExportOptions` 上加 `limit` 与游标、改异步迭代，还是保持整页并在文档写明规模                                                                                                                                                                                                  | 首次上传一条长历史（数千个提交或变更总量数十 MB）时，内存或写事务时长不可接受                                                                                                                                                                          |
| 提交视图的重放路径读两遍                 | `checkout/worktree-commit-view.ts` 的 `planCommitView()` 经 `findFirstReplayIncompatibility()` 读过路径上全部 ChangeSet，`commitViewActions()` 再按提交逐个 `readChangeSetsOf()` 读一遍，N 步之前的提交要 2N 次顺序查询；`working-tree/restore-command.ts` 的同类问题已改为复用预检读到的行（`readReplayPathChangeSets()`）                                                                                                                                                            | 评审未覆盖，没有用例钉住查询次数。先定：`WorktreeCommitViewPlan` 是否带上预检读到的行（两步在同一事务里重算），与 restore 同一做法                                                                                                                                                                                                                                                        | 查看数百步之前的提交，在网络后端上延迟可感知时                                                                                                                                                                                                         |

## 零散收尾项（不成故事，随手可带）

仅登记仍有动作或决策的条目，完成的执行记录由 Git 历史回答。

1. `ci / benchmarks` 缺少 Xeon 8370C 参考档：同一机型再次出现时按既有基准冻结规则处理。
2. 23505 / 23502 / 23514 仍整批失败，不作为逐实体 rejected；只有真实部署反馈出现后才评估改判。
3. `@aiao/rxdb-model@0.0.26`（改名前的包名）坏产物的处置与 GitHub Release 正文同步，见 [发布计划](release-plan.md#开项版本漂移)。
4. working-tree 的分支清理：`removeBranch` 不能删除当前分支与有子分支的分支，另存、快进之后的旧任务分支会一直留在库里。待出现长期使用的真实团队库后评估。`listCommits` / `exportCommits` 的读取成本随历史增长，见「working-tree 交换与重放路径评审顺延的项」。

US-603 已有独立故事，不在这里另建一份待办。

## 排期约束

1. US-012 DTO 不得重新定义 bigint/binary 的 wire codec。
2. 桌面宿主必须保证真实单连接事务；无法保证时 fail-fast，不降级为伪事务。
3. Electron PGlite 使用 IPC 事务 ID 协议；Tauri 使用 Rust command 持有 rusqlite Connection，不用跨调用连接池伪装事务。
4. 权限链：US-027 是 US-029 的声明/写入口/UI 前置，US-218 是其日志与逐实体回执前置，US-234 阶段 A 是其 Supabase 授权来源前置。排序 API 在开事务前显式判 update 权限；rx-model UI 一律 Angular/React/Vue 对称；本地判定只做快速失败，安全边界只在 RLS。
5. 提交竞争只使用 headRevision CAS，不引入 writer lease/迁移 epoch。当前已发布 schema 10（`v0.0.30`）、源码 10；下一次迁移以 `v0.0.30` 为锚点。
6. 搜索复用现有 API 与 parity fixture，不借另一后端专属 fallback。
7. 小程序能力上限仍为实验性、单连接，不扩大 WAL/多页面并发/崩溃恢复保证；支持平台与设备证据按 US-211 的可行性矩阵核对，未关闭验收不扩大公开声明。
8. 生命周期 Epic 的追加故事须有今天可复现的资源获取/释放症状，IAiaoRxPlugin 签名由类型契约守住。
9. 状态变量复位不算生命周期病灶；新增抽象不能仅凭 Epic 惯性排期。
10. HTTP 本体按 stable 交付，changeFeed 仍实验性；v1 changelog 方法不支持就明确抛错，不假空。
11. HTTP 不得内部拥有本地 adapter，不实现 upsertMany/deleteByIds/getMetadataByIds；本地行缓存独立注册。
12. 破坏性变更如实声明并附迁移页；桥接不得抬系统版本。当前区间从 `v0.0.30` 起，见 [发布计划](release-plan.md#约束-12-修订破坏性改动如实声明)。
13. US-213 暴露的协议缺陷另开故事，不改 src 或参考后端迁就客户端；回归中明确记录缺口。
14. US-214 的 CORS 文档补全不改变协议；`__control/*` 演示开关不得进入 HTTP 协议文档。
15. Electron 构建中 external 的运行时包必须声明在应用 dependencies，并与搬运清单和打包回归保持一致。
16. Supabase UPDATE 与回执共用实际生效判定原语：UPDATE 被拒仍抛 42501、行不存在使用 RX001，日志只来自真实生效写入。
17. 改平台 SQL 02 / 04 的故事（US-226、US-043、US-244 等）连同 Admin 的安装步骤一起交付：Admin 覆盖的 `rx_caller_buckets()`、`rx_caller_grants()`、`rx_caller_can_edit()` 不得被换回平台默认，安装集基线同 PR 同步。
18. 批次 23 起改 Admin 协作包的 PR，以 Admin 全栈 e2e 的三端分片放行（Admin D-40）；平台包的三框架对称铁律不变。

## 明确不排期

| 项                               | 条件或边界                                                                 |
| -------------------------------- | -------------------------------------------------------------------------- |
| US-016（无故事文件）             | 原症状由 US-015 覆盖，不再独立解锁                                         |
| US-017（无故事文件）             | 三框架各有原生清理作用域，出现可复现泄漏才立项                             |
| US-212 行缓存 eviction           | 具体实体/量级出现缓存膨胀后再立项；HTTP 包不拥有本地执行面                 |
| `rxdb-adapter-desktop` deprecate | 当前不做，迁移文档提供拆包路径                                             |
| Tauri Rust crate 发布            | 当前不发 crates.io，维持 path/git 消费边界                                 |
| 桌面 installer 自动验收          | 当前人工验收；编译与 smoke 不冒充装包后启动验证                            |
| 漂移门禁改 AST                   | 出现现有词法判据漏掉、AST 能拦的实例再评估，不为空泛稳健性增加全仓 Program |

## 建议补充的验收维度

- 故障恢复：迁移/宿主/索引初始化中断后可预测，不留下半成功状态。
- 能力组合：框架对称与适配器/宿主支持范围分开记录，不从一种对称推导另一种支持。
- 证据层级：源码、构建产物、独立安装、真实设备各自验收，不互相冒充。
- 诊断：使用稳定错误码和上下文，不静默切换存储后端。
