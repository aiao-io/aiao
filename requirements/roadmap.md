# 路线图（Roadmap）

> 本文回答下一步顺序、前置与当前准入条件，是排期建议，不改变 story 的 YAML 状态。
> 状态见 [status-overview](status-overview.md)，当前能力见 [capability-matrix](capability-matrix.md)，发布执行见 [release-plan](release-plan.md)。
>
> 只排还没做完的工作：每条未完成的故事在「未完成需求全景」里只占一行，已交付的故事不占行（排期约束与架构债里会把它们当前置引用）。做了什么看故事文件与 Git 历史。

## 现状快照

| 状态           | 数量   |
| :------------- | :----- |
| ✅ Done        | 186    |
| 🚧 In Progress | 5      |
| 👀 In Review   | 3      |
| 📝 Backlog     | 28     |
| 🚫 Blocked     | 0      |
| **未完成合计** | **36** |

仓库还剩 **36 条**未关闭故事（5 In Progress + 3 In Review + 28 Backlog + 0 Blocked）。
数字由 story YAML 推导；Backlog 包括已授权任务与价值待证候选，不能把全部未关闭故事当成可开工项。

## 未完成需求全景

### 在做

没有单列的事项：在办的故事都在下一步表里，发布状态见[发布计划](release-plan.md#现在的处境一屏)。

### 下一步（已准入，按顺序）

前七行在 0.1.0 发布前后收口，其余在 0.1.0 之后。

| 顺序 | Story                                                                                                                              | 状态           | 还差什么                                                                                                                                       | 前置                                                                                                     |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------- | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| 1    | [US-345](stories/collaboration/US-345-collaboration-package-test-and-deploy-delivery.md)                                           | 🚧 In Progress | 测试入口已随包交付。只差在仓库外的应用里跑一遍带服务的全栈命令（AC#5）。                                                                       | 按[拆分计划](../rx-admin-template/requirements/plans/standalone-repository-tasks.md)的顺序，先于模板搬走 |
| 2    | [US-605](stories/tooling/US-605-monorepo-after-admin-template-split.md)                                                            | 🚧 In Progress | 模板搬走之前要补的检查已有四项（AC#1～#4）；打包整个平台的命令还没有在 CI 上整条跑过（AC#5），搬走之后再收口规则文档、清理与改规则（AC#6～#8） | AC#5 随拆分计划的 T26；AC#6～#8 等新仓库全绿                                                             |
| 3    | [US-251](stories/adapter/US-251-miniprogram-wechat-only.md)                                                                        | 📝 Backlog     | 小程序只留微信：移除抖音、支付宝的宿主、构建分支、三个专用应用与文档口径。全部未开工                                                           | 无。破坏性改动，随 0.1.0；赶不上就放下一个次版本                                                         |
| 4    | [US-252](stories/adapter/US-252-default-adapter-sqlite-wasm.md)                                                                    | 📝 Backlog     | 默认推荐换成 sqlite-wasm。先量体积与打开时间，再改文档、随包 Skill 与包组合登记                                                                | 无。只改文档与登记，不弃用任何适配器，`@aiao/rx-adapter-sqlite` 保留（owner 2026-12-31 定）              |
| 5    | [US-606](stories/tooling/US-606-downstream-verified-before-release.md)                                                             | 🚧 In Progress | 脚本、清单与发布入口的核对已完成，三个 todo 示例也有了浏览器用例（AC#1～#8）；差各使用方的准备，与 0.1.0 的真实发布（AC#9）                    | 0.1.0 的发布前置；aiao-media 的数据库升级可以先开工                                                      |
| 6    | [US-607](stories/tooling/US-607-publish-from-github-actions.md)                                                                    | 🚧 In Progress | 流水线、登记脚本与文档已写好；差 GitHub 上的一次演练（AC#8）与第一次真实发布（AC#9）                                                           | `npm` 环境已设好；owner 在第一次正式发布的前一刻登记；没做完时 0.1.0 仍可手工发布                        |
| 7    | [US-551](stories/domain/US-551-entity-list-remote-source.md) / [US-552](stories/domain/US-552-entity-list-row-format.md)           | 👀 In Review   | US-551 AC#8、US-552 AC#6：aiao-enterprise 后台目前以 `file:` 安装本仓库构建的包，发版后换成正式版本再走一遍浏览器测试                          | 0.1.0 正式版发布之后                                                                                     |
| 8    | [US-250](stories/adapter/US-250-server-written-change-log.md)                                                                      | 🚧 In Progress | 服务端脚本、升级与退回、Admin 已写好；差真客户端的几种情形、已发布的客户端各跑一遍，以及阶段 D 的客户端（AC#20、#32、#33、#35）                | 服务端改动已合入 `main`，随 0.1.0 发；阶段 D 不挡 0.1.0，放在之后的版本，哪一版还没定                    |
| 9    | [US-346](stories/collaboration/US-346-pending-conflicts-manual-resolution.md)                                                      | 📝 Backlog     | 冲突存进本地库，拉取照常完成，用户逐条裁决；三端绑定与示例。全部未开工                                                                         | 0.1.0 之后；加系统表，按迁移发布走                                                                       |
| 10   | [US-347](stories/collaboration/US-347-change-log-and-history-cleanup.md)                                                           | 📝 Backlog     | 先量日志增长的代价，再做本地日志清理与 Supabase 历史的保留期限。全部未开工                                                                     | 本地清理（阶段 B）由 owner 看过数字再定；服务端部分等 0.1.0 的脚本发布                                   |
| 11   | [US-348](stories/collaboration/US-348-commit-graph-verified-watermark.md)                                                          | 📝 Backlog     | 提交、恢复、切换分支与增量导出的时间不随历史变长。全部未开工                                                                                   | owner 先确认放宽 US-305 的 FR-051 与 epic-006 发布门禁 12；表结构改动与 US-346 赶同一次迁移              |
| 12   | [US-608](stories/tooling/US-608-commit-release-gates-evidence.md) / [US-253](stories/adapter/US-253-shared-branch-switch-suite.md) | 📝 Backlog     | US-608 补加密扫描、改对门禁 8 的条文、处理门禁 7；US-253 让分支、合并、撤销在 PGlite 与 SQLite 上跑同一套用例                                  | 无，可以与上面几条穿插；门禁 7、8 见[待 owner 定](#epic-006-发布门禁还缺的证据)                          |
| 13   | [US-349](stories/collaboration/US-349-collaboration-package-boundaries.md)                                                         | 📝 Backlog     | 协作包分清服务端、客户端数据与界面，由规则守住。全部未开工                                                                                     | 模板搬走（US-605）之后                                                                                   |
| 14   | [US-254](stories/adapter/US-254-sync-protocol-spec-and-conformance.md)                                                             | 📝 Backlog     | 同步协议写成规范，Supabase 与测试替身跑同一套用例。全部未开工                                                                                  | US-346 与 US-250 阶段 D 之后；要不要做第二个支持完整同步的后端，等它做完再定                             |
| 15   | [US-714](stories/future/US-714-p2p-desktop-hosts.md)                                                                               | 📝 Backlog     | Electron 与 Tauri 宿主接入 P2P：局域网发现、TLS TCP 互传、离线凭据、1 GiB 大文件，用例进 CI。全部未开工                                        | 跟 Aiao Pool 的里程碑 M2（排在 M1 之后）                                                                 |
| 16   | [US-219](stories/adapter/US-219-taro-plugin.md)                                                                                    | 👀 In Review   | 实现已完，差微信开发者工具的人工走查（AC#9、#17）与经本地 registry 的仓外安装（AC#10）                                                         | 人工走查；owner 已定暂不安排                                                                             |

### 立项池（待 owner 决策，未进任何批次）

这些故事的 frontmatter 带 `admission: pending`：还没有获准，不占排期，也不把所属 Epic 钉在进行中。准入时删掉这个字段，移到上面的表里。

| Story                                                                                                                                                                                                                 | 状态       | 解锁条件                                                                                                                                                                                  |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [US-543](stories/domain/US-543-admin-layout-header-leading-slot.md) / [US-544](stories/domain/US-544-admin-shell-right-panel-slot.md)                                                                                 | 📝 Backlog | owner 排期。各 4 条 AC 的外壳扩展位；Admin 的相关故事已用 `headerStart` 等替代做法交付，不阻塞                                                                                            |
| [US-326](stories/collaboration/US-326-working-tree-search-index-acceptance.md)                                                                                                                                        | 📝 Backlog | 这个组合出现一次平台套件拦不住的回归，或出现第二个使用方、PGlite 上的使用方；Admin 已在用，由它自己的浏览器用例守着                                                                       |
| [US-240](stories/framework/US-240-swap-rx-instance-on-identity-change.md)                                                                                                                                             | 📝 Backlog | 整页重新载入在某个应用里造成可描述的损失（换号频繁、页面状态重建代价高）                                                                                                                  |
| [US-043](stories/core/US-043-entity-scoped-bucket-pull.md) / [US-244](stories/adapter/US-244-supabase-sync-metadata-round-trips.md)                                                                                   | 📝 Backlog | 先在不走单分区批读、逐个分区拉取的路径上测出请求预算基线；购物车这条路径上的空查已由单分区批读消掉                                                                                        |
| [US-541](stories/domain/US-541-board-team-sync.md)                                                                                                                                                                    | 📝 Backlog | 具名团队出现「离线拖拽任务、回网后互相覆盖」的症状，或 owner 决定做团队演示                                                                                                               |
| [US-709](stories/future/US-709-p2p-database-clone.md) / [US-710](stories/future/US-710-p2p-live-signals.md) / [US-711](stories/future/US-711-p2p-remote-devtools.md) / [US-712](stories/future/US-712-p2p-lan-hub.md) | 📝 Backlog | [epic-012](epics/epic-012-p2p-lan-collaboration.md) 立项。owner 已定先做 US-709，信号是具名使用方的首次同步耗时或流量超出可接受范围（附实测），或离线环境有设备迁移需求；其余三条见各故事 |
| [US-910](stories/future/US-910-data-i18n.md)                                                                                                                                                                          | 📝 Backlog | 立项授权阶段 0：先验证同步启停、删除证据与合并扩展点（S1～S3），再谈试点                                                                                                                  |
| [US-912](stories/future/US-912-rx-signaling-package.md)                                                                                                                                                               | 📝 Backlog | owner 对信令服务开源化与发布的拍板                                                                                                                                                        |
| [US-046](stories/core/US-046-app-write-rules.md)                                                                                                                                                                      | 📝 Backlog | 某个产品因为规则被批量写入绕过、或派生写入只成功一半而留下错误数据，或第二个应用需要跨记录的写入规则                                                                                      |
| [US-917](stories/future/US-917-row-write-policy-template.md)                                                                                                                                                          | 📝 Backlog | 第二个产品使用规则形式的权限，或出现一次本机与服务端判定不一致造成的推送被拒或越权                                                                                                        |
| [US-918](stories/future/US-918-field-encryption-with-sync.md)                                                                                                                                                         | 📝 Backlog | 有应用要把加密字段同步到远端，并说清谁能解开、忘记密码怎么办                                                                                                                              |
| [US-047](stories/core/US-047-business-value-types.md)                                                                                                                                                                 | 📝 Backlog | 有应用要同步金额或只有年月日的值，或因自己转换出过错；十进制小数、只有年月日的类型、`bigint` / `binary` 同步可以分开立项                                                                  |
| [US-255](stories/adapter/US-255-desktop-full-text-search.md)                                                                                                                                                          | 📝 Backlog | 有用 Electron 或 Tauri 适配器的应用要做全文搜索，或 owner 决定补齐桌面能力                                                                                                                |

已撤回并归档的故事不在立项池，见 [epic-004](epics/epic-004-future-features.md#撤回的故事)、[epic-006](epics/epic-006-working-tree-commits.md#撤回的故事)与 [epic-014](epics/epic-014-commit-graph-remote-exchange.md#撤回的故事)。

### 没有故事认领的缺口

不计入统计，立故事之前不排期：

- **按身份授权的同步（epic-015）记录了五处缺口，留待以后解决**：两处是读边界上的信息泄露（同一个分区里按行细分可读时，分区日志会露出读不到的行的 id 与变更时间；推送回执区分「被拒绝」与「已不存在」，可用来探测某个 id 是否存在），三处是立项设想与实现的差异（读取隔离由实体声明、失权按授权代次原子替换、一个实体既同步又在线浏览）。owner 已定（2026-12-21）先记录、不立故事、不排期；判据、触发条件与去向见 [epic-015 未认领的缺口](epics/epic-015-identity-scoped-sync.md#未认领的缺口)。

- **Admin 模板的仓外安装与独立重搭（epic-010）**：[US-528](stories/domain/US-528-admin-consumer-example.md) 的候选 AC#1 / #3，不随故事 Done 算完成。
  业务任务已定，`@aiao/rx-admin-angular`、`@aiao/rx-model-angular` 等包在 npm 上有 0.0.32；还缺协作包 `@aiao/rx-collaboration` 的公开安装方式、
  独立试用者与隔离环境，等 owner 定。

- **1.0 之前要有一个外部团队真正用过一次**：目前的使用方都在 aiao-io 里，公开的 npm 包、文档与迁移说明还没有被外面的团队从头到尾走过一遍。
  做法是找一个团队只凭公开材料做出能上线的应用，把卡住的地方逐条立故事。找谁、什么时候开始由 owner 定，定下之前不立故事。

## 架构债（不成故事，有触发条件）

评审中确认成立、但要先定设计或代价远超当前收益的项。它们没有编号、不进统计，**判据与修法的唯一副本在对应代码的 TSDoc**；这里只登记它挡着什么、何时必须处理。代码里的问题修掉之后，同一个 PR 删掉这里的那一行。

### epic-006 评审顺延的架构项

epic-006 两份评审报告（`next-0912` 与 `review` 分支复核）收口时顺延的架构项，不挡 epic-006 任何故事关闭。
**每一项的判据、修法与「不做的理由」都写在对应代码的 TSDoc 里**，这里只登记「它挡着什么」和「谁来定」。
两份报告都已删除，代码注释是唯一副本。

| 项                                                                                                                                                                                     | 挡着                                                                                                                                                                     | 前置决策 / 判据位置                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 提交图校验的「最后已验证 HEAD」水位（BFS 剪枝）＋ `list-commits` 的按分支派生结构（已由 [US-348](stories/collaboration/US-348-commit-graph-verified-watermark.md) 认领，做完删掉本行） | 每次 commit / discard / restore / 切分支都全量重哈希整张可达图，O(N)；增量导出同样按整段历史付费，见下节「增量导出的按分支水位」                                         | **这是一次规格变更，不是性能重构**：剪枝直接违反 [US-305](stories/collaboration/US-305-commit-graph-head.md) FR-051「MUST 遍历**完整**可达父链」与原规格 SC-013「可达祖先损坏时三条入口各自报 `commit_graph_corrupted`」（`git show f9528e8f:specs/001-working-tree-commits/spec.md`），要先改 US-305 的 FR-051 与 epic-006 的验收。两条共用同一份 ref 状态，必须一起做。判据见 `packages/rx-plugin-working-tree/src/commit/commit-graph-guard.ts` 与 `commit/list-commits.ts` 的 `@remarks` |
| `IRepository` 要不要长出聚合能力（`GROUP BY` / `COUNT`）                                                                                                                               | `working-tree/status.ts` 的两次顺序 `COUNT(*)`                                                                                                                           | core ↔ plugin 公开面决策。另一条路（插件走 `executor.query()` 裸 SQL）会是本插件第一处生产裸读，方言返回类型与列名大小写不一致、测试替身只认结构化查询。判据见 `status.ts` 的 `readOriginBreakdown` `@remarks`                                                                                                                                                                                                                                                                               |
| 跨后端公共层落在哪个包 ＋ 语句收集协议统一（数组 vs `---STATEMENT_SEPARATOR---`）                                                                                                      | 两个 `version/switch-result.utils.ts`、两个 `version/switch_branch.ts`、两处 `ensureBranchActiveKey`                                                                     | 两个适配器互不依赖，公共层放任一端都新增跨适配器边；核心拥有方言 SQL 等于让核心知道方言。**抽完只剩骨架**（类型口径、绑定与批量、值编解码、客户端协议四处都是方言原语），判据逐条写在这四个文件的 `@fileoverview` / `@remarks` 里。合一之前**任何改动必须两端同改**                                                                                                                                                                                                                          |
| `activated` 改由 schema 从 `activeKey` 推出（生成列）                                                                                                                                  | 17 处生产写点手工维护 `activated` 与哨兵同进同出（口径 `activated ⇔ activeKey = '*active*'`）                                                                            | 要动 6 个适配器的 system schema 迁移并给既有库写迁移步骤；只改写点不改 schema 等于把手写换成同样多的调用。US-314 B1.2 起 `activeKey` 多了可写检出位的持有键、不再能由 `activated` 推出，原先的两种方向（`activeKey` 改生成列、`WHERE activated` 部分唯一索引）都装不下持有键，方向反过来。判据见 `packages/rx/src/system/branch.ts` 的 `AiaoRxBranch` `@remarks`                                                                                                                             |
| 适配器长出「批量取现存表名」的公开能力                                                                                                                                                 | `AiaoRx.ts` 每次 `connect()` 十几次顺序 `isTableExisted` 探测                                                                                                            | 一次适配器公开面扩张（6 个后端两种方言各一遍），且落在全仓都走的连接路径上。判据见 `#ensureSystemTables` 的 `@remarks`                                                                                                                                                                                                                                                                                                                                                                       |
| 物化 staging 页 payload 的加密信封校验                                                                                                                                                 | 来源方把加密列交成明文时，明文照样落进 `rx_working_tree_materialization_page.payload`；失败 / 中断的 attempt 刻意不删，残留到调用方 `discardMaterializationAttempt` 为止 | 本模块不认识业务实体、分不出哪一格该是加密包，校验只能落在来源方的 `projectPage` 一侧或快照来源的登记处；今天来源是同步插件自动登记的那一个，页里是远端变更记录的原样 patch。判据见 `packages/rx-plugin-working-tree/src/working-tree/working-tree-materialization-page.entity.ts` 的 `payload` `@remarks`，门禁边界见 `git show f9528e8f:specs/001-working-tree-commits/threat-model.md` §7                                                                                                 |
| `WorkingTreeEntry.fingerprint` 要不要从 FNV-1a/32 换成 SHA-256                                                                                                                         | 今天不挡——没有生产代码比较这一列（US-308 交付的冲突检测也不读它）；有消费者按身份逐对比较之后才生效，误判相等约 2⁻³² / 对                                                | 由首个比较这一列的消费者定。代价是捕获热路径上每次写多算一遍纯 JS 摘要、列宽 8 → 64 位；同步的 `sha256Hex` 现成，不需要异步也不需要新依赖。判据见 `packages/rx-plugin-working-tree/src/working-tree/capture-runtime.ts` 的 `fingerprintOf` `@remarks`                                                                                                                                                                                                                                        |
| 活 count 查询的刷新成本                                                                                                                                                                | 热表上每一条命中 where 的 CREATE / REMOVE 与跨 where 边界的 UPDATE 都打一次整表 `COUNT`；`refresh$` 走 `switchMap`，只丢弃过时那一轮、不合并刷新                         | count 结果没有 id 级基线，本地 ± 调整不安全；要降成本得先给 count 结果配一个能与事件对齐的水位，或者给刷新加合并窗口。判据见 `packages/rx/src/query/merge_create.ts` 的 count 分支注释                                                                                                                                                                                                                                                                                                       |
| 同步跳过的远端分支没有持久标记                                                                                                                                                         | 远端不修，`invalid-id` 的分支连同它的子孙每轮重拉、重跳，一直占位                                                                                                        | 要不要记「已知坏行」、记在本地还是只上报，由同步层定；调用方今天已能用 `SyncBranchesResult.skipReasons` 区分会自愈的跳过与永久跳过。判据见 `packages/rx-plugin-sync/src/sync-branches.ts` 的 `skipped` TSDoc                                                                                                                                                                                                                                                                                 |
| supabase 只把 main 的变更落实体表                                                                                                                                                      | 在 feature 分支上激活时的编辑推上去只留 `AiaoRxChange` 记录、不进实体表，与本地「任意分支可激活」的语义不一致                                                            | 先定服务端按什么判定「激活」（按连接、按用户还是全局）。判据见 `packages/rx-adapter-supabase/src/supabase.merge-changes.ts` 的 `isMainBranch` 注释                                                                                                                                                                                                                                                                                                                                           |

### working-tree 交换与重放路径评审顺延的项

rx-admin-template 分支深度评审中确认成立、但修法要先定设计或代价远超当前收益的 `@aiao/rx-plugin-working-tree` 项，不挡任何故事关闭。与上表第一行共用按分支派生结构的条目必须与它一起做。路径相对 `packages/rx-plugin-working-tree/src/`。

| 项                                                                                                                            | 现状与代价                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | 不做的原因 / 先定什么                                                                                                                                                                                                                                                                                                                                                                     | 何时必须处理                                                                                                                                                                                                                                           |
| ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 增量导出的按分支水位（由 [US-348](stories/collaboration/US-348-commit-graph-verified-watermark.md) 认领）                     | US-321 复核之后：`commit/commit-exchange.ts` 的 `readCommitExportPage()` 在 `afterCommitId` 位于 HEAD 的第一父链上、中间没有合并提交时只读这一段（`readLinearIncrement()`，推送的常见形状）；中间有合并提交或 `afterCommitId` 不在这条第一父链上时仍先从 HEAD 走完整张可达图、再把 `afterCommitId` 的祖先整段走一遍。导出之前的损坏守卫（`assertCommitGraphIntact()`）仍逐层读完整条历史：PGlite 内存库上 1000 个提交时导出最后 1 个约 290 毫秒（快路之前约 740 毫秒），在受管写事务里 | 要一份按分支存的水位结构，它与上表第一行的「最后已验证 HEAD」水位＋`list-commits` 按分支派生结构是同一份 ref 状态，而那一项是规格变更（US-305 FR-051），三者一起做。先定：水位存在 ref 行还是独立表，提交图损坏或历史改写时怎么失效                                                                                                                                                       | 平台的 `TeamCommitSync.push()`（US-321）与 Admin 协作包每次推送都调 `exportCommits({ afterCommitId })`；本机历史到几千个提交、守卫那一段的推送延迟可感知时                                                                                             |
| 合并图上的 `listCommits({ limit })` 分页（由 [US-348](stories/collaboration/US-348-commit-graph-verified-watermark.md) 认领） | `commit/list-commits.ts` 的 `traverseFromHead()` 见过合并提交后忽略 `budget`、走完全图再排，`limit` 在合并过的分支上不再限成本；BFS 每层一次 `loadCommitsByIds()`，5000 个提交带一个合并时每次翻页约 5000 次往返                                                                                                                                                                                                                                                                       | 为保排序正确而做的取舍，写在 `traverseFromHead()` 的 `@remarks`；[US-319](stories/collaboration/US-319-remote-commit-import.md)「已知边界与遗留风险」登记了同一成本。先定：给提交加 generation number（要改提交表与导入、本地两条写路径），还是做增量拓扑排序（边遍历边产出、凑满一页即停）                                                                                               | 导入过合并提交的分支（US-319 AC#6 的路径）打开提交历史；Admin 协作包 `client/team-tasks.ts` 的 `headOf()` 用 `listCommits({ limit: 1 })` 读头，分支历史里有合并提交后每次读头都走全图（平台客户端不经它读头，US-321 复核；Admin 改用平台之后随之退役） |
| 导入批次的量级上限                                                                                                            | `working-tree/import-batch.ts` 的 `checkCommitExchangeBatch()` 只判形状，不限批次长度、父数、单元数与补丁大小；`working-tree/import-command.ts` 的导入整批在一个写事务里逐提交串行往返                                                                                                                                                                                                                                                                                                 | 平台层加上限会破坏「首次导出的整条历史可原样导入」的契约（`exportCommits()` 不给 `afterCommitId` 时一次交回整条历史）。今天唯一的服务端使用方 Admin 协作包自己设了上限（`src/commit.ts`：每批 100 个提交、请求体 4 MiB、单提交 10000 项变更）。先定：平台是否设独立上限、设哪几项与取值——只限单提交量级时本地写路径要同口径，否则本地能写出导不进的提交；连批次长度一起限，导出须同时分页 | 出现第二个服务端使用方且它不自设上限时；或插件 README 的服务端示例被照搬到不设限的部署                                                                                                                                                                 |
| 首次全量导出的流式化                                                                                                          | `readCommitExportPage()` 不给 `afterCommitId` 时，`readStoredUnitsOf()` 已按每批 500 个 id 分段 `in` 查询，但仍把整条历史的变更集行一次物化进内存、整页交回                                                                                                                                                                                                                                                                                                                            | 「一次导出交整页」是公开 API 的形状（`CommitExportPage`），改流式或分页是一次公开 API 变更。先定：在 `CommitExportOptions` 上加 `limit` 与游标、改异步迭代，还是保持整页并在文档写明规模                                                                                                                                                                                                  | 首次上传一条长历史（数千个提交或变更总量数十 MB）时，内存或写事务时长不可接受                                                                                                                                                                          |
| 提交视图的重放路径读两遍                                                                                                      | `checkout/worktree-commit-view.ts` 的 `planCommitView()` 经 `findFirstReplayIncompatibility()` 读过路径上全部 ChangeSet，`commitViewActions()` 再按提交逐个 `readChangeSetsOf()` 读一遍，N 步之前的提交要 2N 次顺序查询；`working-tree/restore-command.ts` 的同类问题已改为复用预检读到的行（`readReplayPathChangeSets()`）                                                                                                                                                            | 评审未覆盖，没有用例钉住查询次数。先定：`WorktreeCommitViewPlan` 是否带上预检读到的行（两步在同一事务里重算），与 restore 同一做法                                                                                                                                                                                                                                                        | 查看数百步之前的提交，在网络后端上延迟可感知时                                                                                                                                                                                                         |

### epic-006 发布门禁还缺的证据

逐条结论见[门禁现状](epics/epic-006-working-tree-commits.md#门禁现状)。没有发现已经发生的泄漏或数据损坏。门禁 6、7、8 由 [US-608](stories/tooling/US-608-commit-release-gates-evidence.md) 补齐；真实同步链路、键盘与读屏播报的用例已经有了，剩下的是：

- **迁移发布的记录（门禁 1）**：等下一次迁移发布，见[零散收尾项](#零散收尾项不成故事随手可带)第 1 条。
- **真人听读屏与右键菜单（门禁 2）**：要人工听一遍；分支行右键菜单里的删除分支与复制分支名，在 macOS 上没有键盘入口。没有故事认领。

待 owner 定：

- **门禁 8 的命名规则**：条文要求插件包的导出也用 `Commit*` / `WorkingTree*` 前缀，而 237 个里有 136 个不符，都已随 0.0.31 发布。推荐改条文：正向前缀只管核心，允许逐名登记例外，再把核心漏登记的几个名字补进例外名单；另一条路是改名，属于破坏性改动。
- **门禁 7 的固定性能机**：用哪一台。不指定的话，推荐把绝对性能移出关闭条件，改成发布前可选的一次测量。
- **拉来的内容切分支后带过去（门禁 2、10）**：改不改，做法与影响见 [epic-006](epics/epic-006-working-tree-commits.md#拉来的内容切分支后带过去)。

## 零散收尾项（不成故事，随手可带）

仅登记仍有动作或决策的条目，完成的执行记录由 Git 历史回答。

1. 迁移发布的两行验收没有记录：旧 bundle 策略是否执行、真实旧库升级与旧客户端拒绝（[关闭条件](release-plan.md#迁移发布的关闭条件)），0.0.30 的 9→10 同样没有。下一次迁移发布前补一次对真实 tag 的复验。
2. 23505 / 23502 / 23514 仍整批失败，不作为逐实体 rejected；只有真实部署反馈出现后才评估改判。
3. `@aiao/rxdb-model@0.0.26`（改名前的包名）坏产物的处置与 GitHub Release 正文同步，见 [发布计划](release-plan.md#开项版本漂移)。
4. working-tree 的分支清理：`removeBranch` 不能删除当前分支与有子分支的分支，另存、快进之后的旧任务分支会一直留在库里。待出现长期使用的真实团队库后评估。`listCommits` / `exportCommits` 的读取成本随历史增长，见「working-tree 交换与重放路径评审顺延的项」。
5. epic-006 不能关：十二条发布门禁里 6 条满足、3 条部分满足、3 条不满足，见[门禁现状](epics/epic-006-working-tree-commits.md#门禁现状)与下文[还缺的证据](#epic-006-发布门禁还缺的证据)。
6. Admin 的合并预览命令有过一次原因不明的内部错误：只在 PR #12 评审的并发测试里出现过一次，十五万多次回答里没有再现，当时没有留下错误内容。错误报告现在带操作 ID 与原错误，再出现时按报告查。
7. PGlite 用 IndexedDB 存储、写不进去（例如配额用满）时抛 `DURABILITY_LOST`，这时事务已经提交。历史插件与同步插件都按已提交处理；写不进去期间读照常、写入报 `STORAGE_NOT_WRITABLE`。还剩三处，都只在存储写满时出现，都是读代码所得、没有实测：存储插件上传文件时，元数据已提交却抛 `DURABILITY_LOST`，它会删掉或还原文件，元数据就指向不存在的或旧的文件；推送在路上时另一笔写入先把存储写满，回执就写不进本地，再同步会把这一批重新发一遍；加密库在写满期间首次解锁要建密钥表，会被拒绝。
8. QueryCache 重放离线编辑时，拿远端的写入时刻当编辑时刻比先后，更晚的编辑可能被判负、丢掉，报成冲突（[评审记录](reviews/rx-plugin-sync/RV-01a2a71c54e7743db7e0cbe2a3e03c6f-querycache-lww-server-time.md)，P2，未修）。只影响远端有写动词的自定义适配器，仓库里的 Supabase 适配器走不到。先做不改协议的一步：比对编辑所基于的远端版本，去掉没有真冲突却判负的情况；要不要给远端另加编辑时刻，做完再定。
9. QueryCache 重放完，推水位线与修判负行的本地缓存是两笔事务，待给事务执行器加一个 QueryCache 写入口，合成一笔。现有的入口都不合适：`executor.mergeChanges()` 关触发器时关的是本实例那套表，挂在可写检出位上时主表集的触发器还开着，修缓存会记成本地改动再推回远端；适配器的 `upsertMany()` / `deleteByIds()` 各自开事务，套在事务里会自锁。现在先推水位线、再修缓存，缓存没有提交就把水位线退回。还剩三种情况水位线过去了、缓存却是旧的：进程在两笔之间退出，或者退回那一笔没落盘就退出（没有实测），这次判负也不会报给用户；水位线那一笔没落盘、修缓存随后被拒，之后腾出空间、没有刷新页面（真 PGlite 上测过）；水位线落盘之后另一笔写入先把存储写满，修缓存与退回都被拒（真 PGlite 上测过）。后两种照样报出冲突与错误。远端 `updatedAt` 较新的行下一次读会补回来（测过）；自定义解决器判远端胜、本地却较新的行会停在判负的内容上（读代码所得，没有实测），合成一笔之后才能解决。

## 排期约束

1. US-012 DTO 不得重新定义 bigint/binary 的 wire codec。
2. 桌面宿主必须保证真实单连接事务；无法保证时 fail-fast，不降级为伪事务。
3. Electron PGlite 使用 IPC 事务 ID 协议；Tauri 使用 Rust command 持有 rusqlite Connection，不用跨调用连接池伪装事务。
4. 权限链：US-027 是 US-029 的声明/写入口/UI 前置，US-218 是其日志与逐实体回执前置，US-234 阶段 A 是其 Supabase 授权来源前置。排序 API 在开事务前显式判 update 权限；rx-model UI 一律 Angular/React/Vue 对称；本地判定只做快速失败，安全边界只在 RLS。
5. 提交竞争只使用 headRevision CAS，不引入 writer lease/迁移 epoch。当前已发布 schema 10（`v0.0.33`，与 `v0.0.30` 相同）、源码 10；下一次迁移仍以 `v0.0.30` 为锚点，`v0.0.31` 至 `v0.0.33` 是 `normal` 发布、不进桥接链，见 [发布计划](release-plan.md#桥接锚点定案)。
6. 搜索复用现有 API 与 parity fixture，不借另一后端专属 fallback。
7. 小程序能力上限仍为实验性、单连接，不扩大 WAL/多页面并发/崩溃恢复保证；只支持微信（owner 2026-12-31 定），抖音与支付宝由 US-251 移除，不再为它们补设备证据，未关闭验收不扩大公开声明。
8. 生命周期 Epic 的追加故事须有今天可复现的资源获取/释放症状，IAiaoRxPlugin 签名由类型契约守住。
9. 状态变量复位不算生命周期病灶；新增抽象不能仅凭 Epic 惯性排期。
10. HTTP 本体按 stable 交付，changeFeed 仍实验性；v1 changelog 方法不支持就明确抛错，不假空。
11. HTTP 不得内部拥有本地 adapter，不实现 upsertMany/deleteByIds/getMetadataByIds；本地行缓存独立注册。
12. 破坏性变更如实声明并附迁移页；桥接不得抬系统版本。`v0.0.33` 及之前的已在 CHANGELOG 声明，当前区间从 `v0.0.33` 起，见 [发布计划](release-plan.md#约束-12-修订破坏性改动如实声明)。
13. US-213 暴露的协议缺陷另开故事，不改 src 或参考后端迁就客户端；回归中明确记录缺口。
14. US-214 的 CORS 文档补全不改变协议；`__control/*` 演示开关不得进入 HTTP 协议文档。
15. Electron 构建中 external 的运行时包必须声明在应用 dependencies，并与搬运清单和打包回归保持一致。
16. Supabase UPDATE 与回执共用实际生效判定原语：UPDATE 被拒仍抛 42501、行不存在使用 RX001，日志只来自真实生效写入。
17. 改平台 SQL 02 / 04 的故事（US-043、US-244 等）连同 Admin 的安装步骤一起交付：Admin 覆盖的 `rx_caller_buckets()`、`rx_caller_grants()`、`rx_caller_can_edit()` 不得被换回平台默认，安装集基线同 PR 同步。
18. 改 Admin 协作包的 PR，以 Admin 全栈 e2e 的三端分片放行（Admin D-40）；平台包的三框架对称铁律不变。

## 明确不排期

| 项                               | 条件或边界                                                                                                                                                                     |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| US-016（无故事文件）             | 原症状由 US-015 覆盖，不再独立解锁                                                                                                                                             |
| US-017（无故事文件）             | 三框架各有原生清理作用域，出现可复现泄漏才立项                                                                                                                                 |
| US-212 行缓存 eviction           | 具体实体/量级出现缓存膨胀后再立项；HTTP 包不拥有本地执行面                                                                                                                     |
| `rxdb-adapter-desktop` deprecate | 当前不做，迁移文档提供拆包路径                                                                                                                                                 |
| Tauri Rust crate 发布            | 当前不发 crates.io，维持 path/git 消费边界                                                                                                                                     |
| 桌面 installer 自动验收          | 当前人工验收；编译与 smoke 不冒充装包后启动验证                                                                                                                                |
| 漂移门禁改 AST                   | 出现现有词法判据漏掉、AST 能拦的实例再评估，不为空泛稳健性增加全仓 Program                                                                                                     |
| wa-sqlite 适配器的等锁误判       | 主线程卡过 5 秒时，正在进行的写入可能以 `disk I/O error` 失败，只在测试里造出来过；要修得接管上游三个 VFS 类的私有锁代码。owner 已定（2026-12-23）先不做，真实使用中出现再评估 |

## 建议补充的验收维度

- 故障恢复：迁移/宿主/索引初始化中断后可预测，不留下半成功状态。
- 能力组合：框架对称与适配器/宿主支持范围分开记录，不从一种对称推导另一种支持。
- 证据层级：源码、构建产物、独立安装、真实设备各自验收，不互相冒充。
- 诊断：使用稳定错误码和上下文，不静默切换存储后端。
