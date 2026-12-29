# 发布计划

> 本文只维护当前发布基线、下一次发布的前置与操作顺序。版本规则见 [versioning-policy](versioning-policy.md)，开发排期见 [roadmap](roadmap.md)。

## 现在的处境（一屏）

- 发布由 owner 手工执行，发布时间由 owner 决定；没有自动发布 workflow。
- 本仓库（aiao-io/aiao）的提交历史从 `v0.0.30` 的根提交开始：仓库改名时把此前的提交压成了一个，旧提交与 `v0.0.24`～`v0.0.29` 标签只保留在改名前的旧仓库 [aiao-io/rxdb](https://github.com/aiao-io/rxdb)，CHANGELOG 也从 0.0.30 重新起头。
- `0.0.30` 是改名首发：全部 65 个包以现名发布，是系统 schema **9→10** 的迁移发布，codec 仍为 **1**。桥接锚点是以旧包名发布的 `@aiao/rxdb*@0.0.29`（schema 9 / codec 1），旧 bundle 策略 `force-update`，最低版本 `0.0.30`。
- `0.0.32` 是当前已发布基线：`v0.0.32` 打在 `main` 的 `dc68e614c` 上，2026-12-27 发布，`packages/*` 的 73 个公开包在 npm 上都有这一版。它是 `normal` 发布，系统 schema 10、codec 1，与 `v0.0.30`、`v0.0.31` 相同，没有首发包；改动与已知问题见 [CHANGELOG](../CHANGELOG.md)。npm 上的 `@aiao/rx-plugin-history` 比标签多一处修复：同步期间迟到的本地写入通知仍可撤销。代码在 [#71](https://github.com/aiao-io/aiao/pull/71)，已合进 `main`，随 0.0.33 发布。
- `0.0.31` 也是 `normal` 发布，其中 8 个包首发，见[已发布：0.0.31](#已发布0031-新包首发)。
- `migration-release.json` 是待发布的 0.0.33 的声明，再下一次发布时整份改写：不抬系统常量即为 `normal`，`bridge` 置 `null`；抬了就按 `migration` 声明，锚点见[桥接锚点定案](#桥接锚点定案)。
- 下一版是 `0.0.33`，定于 2026-12-29 发布，见[下一次发布](#下一次发布)。
- 当前清单检查通过只说明声明可读取，不说明下一次发布已就绪。开发、测试、合入不受发布时点阻塞。
- 发布前必须跑绿 `pnpm run release:preflight`；该入口会禁用 Nx 构建缓存重建全部发布包，并把全包校验结果绑定到待发布提交和产物，`pnpm run publish` 会先跑它；在替身 registry 上验收过拒绝路径、重建与真实发包（[US-603](stories/tooling/US-603-manual-release-preflight.md) AC#5）。

0.0.29 的常量用 `npm pack @aiao/rxdb@0.0.29` 解包后的改名前常量 `RXDB_SYSTEM_SCHEMA_VERSION` / `RXDB_CHANGE_CODEC_VERSION` 复核，或在旧仓库执行 `git show v0.0.29:packages/rxdb/src/system/migration.ts`。0.0.30 起以本仓库的 tag、当前 `RX_SYSTEM_SCHEMA_VERSION` / `RX_CHANGE_CODEC_VERSION` 与 registry 为准。

## 开项：版本漂移

| 开项                                      | 当前事实与后续动作                                                                                        |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `@aiao/rxdb-model@0.0.26`（改名前的包名） | 该产物引用了其钉死依赖的 core 0.0.26 不具备的导出。owner 后续决定是否 deprecate；后续版本不修复旧版本本身 |
| 旧仓库 GitHub Release `v0.0.26` 正文      | 旧仓库 CHANGELOG 已补录 US-018 首发的 default factory 破坏性语义，Release 正文仍需同步                    |

旧产物无法靠修改源码修复。不要重打历史 tag，也不要把“新版本覆盖”写成原坏版本已经修复。

## 开项：迁移发布须承接的发布说明

①～④ 已随 `v0.0.29` 的 CHANGELOG 发布（改名前的旧仓库 aiao-io/rxdb）；③ 对 0.0.30 改名发布同样适用（9→10），已写进本仓库 CHANGELOG 的 0.0.30 一节。

### ① 有一类库「未认领能力守卫」接不住

抽包前在开发机创建过 epic-006 系统表、却没有能力水位行的库，无法由能力守卫识别。该开发态数据库要求删库重建，已有发布说明仍须保留；不为未发布开发态表形态单开迁移。

### ② 三个框架绑定包的破坏性变更

`useWorkingTree` / `WorkingTreeResource` 从 `@aiao/rx-plugin-working-tree-{angular,react,vue}` 导入。它们在旧框架根包中从未正式发布，仍需为跟随 main 的消费者提供 import 迁移说明。

### ③ 已知影响：系统 schema 号抬升之后，旧客户端打不开升级过的库

`assertSupportedAiaoRxSystemVersions()` 在 `stored > supported` 时抛 `UnsupportedAiaoRxSystemVersionError`（0.0.29 及更早的旧名是 `UnsupportedRxDBSystemVersionError`），早于迁移执行。
0.0.29 的说明写的是 **7→9**；0.0.30 改名发布的说明写 **9→10**：新客户端可以升级旧库，0.0.28、0.0.29 客户端都不能重新打开已升到 10 的库，用户须升级客户端。
迁移说明还要覆盖 table-set 参数等公开 API 变化，清单以 `requirements/api-baseline/` 对 `v0.0.28` 的差异为准。

### ④ discard / restore 改写业务表：签名不变、语义变了

`workingTree.discard()` / `restore()` 从这一版起连业务表一起改，api-baseline 看不出这次变化（名字与形状都没动），发布说明要单列。
0.0.28 留下的进行中恢复会话必须在升级前用旧版本 `discard()` 掉：它们的条目不是相对 HEAD 的差异，新版本照着回写会退到别处。
说明与迁移步骤见旧仓库 0.0.29 的 CHANGELOG 与 [working-tree-discard-restore](../website/docs/migration/working-tree-discard-restore.md)。

## 已发布：0.0.30 改名发布（schema 9→10）

| 字段                                          | 取值                                                                                         |
| --------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `release.kind`                                | `migration`                                                                                  |
| `release.version`                             | `0.0.30`，与新包版本和 `v0.0.30` tag 一致。先 dry-run 并核对 registry                        |
| `release.systemSchemaUpgrade`                 | `true`（9→10）                                                                               |
| `release.changeCodecUpgrade`                  | `false`（codec 仍为 1）                                                                      |
| `bridge.tag` / `bridge.version`               | `v0.0.29` / `0.0.29`；该 tag 不在本仓库，门禁按冻结常量认定，见[桥接锚点定案](#桥接锚点定案) |
| `oldBundlePolicy.strategy`                    | `force-update`（owner 定案）                                                                 |
| `oldBundlePolicy.minimumVersion` / `enforced` | `0.0.30`；`true`                                                                             |
| `release.protocolVersion`                     | `1`                                                                                          |

版本以 `pnpm nx release version --dry-run` 的实际输出和已发布库存核对，不能复制旧发布的计算结果。
`preVersionCommand` 会先构建；没有输出版本号时，不能把构建失败误判为没有可发布变更。

CHANGELOG 从 0.0.30 重新起头，0.0.30 一节由 owner 手写定稿（改名与 schema 9→10 的破坏性变更）。之后自动生成的结果须人工复核：规范提交标题不保证所有破坏性 API 变化都已被正确分类。

## 已发布：0.0.31 新包首发

这一版不抬系统常量，是 `normal` 发布。

| 字段                                                 | 取值                                                                    |
| ---------------------------------------------------- | ----------------------------------------------------------------------- |
| `release.kind`                                       | `normal`                                                                |
| `release.version`                                    | `0.0.31`，与包版本和 `v0.0.31` tag 一致                                 |
| `release.systemSchemaUpgrade` / `changeCodecUpgrade` | `false` / `false`（schema 10、codec 1，与 `v0.0.30` 相同）              |
| `bridge.tag` / `bridge.version`                      | `null` / `null`（门禁要求 `bridge` 仍是对象，两个字段置空）             |
| `oldBundlePolicy`                                    | 沿用 0.0.30 的 `force-update` / `0.0.30` / `true`，这一版不新增隔离要求 |

首发 8 个包，其余 65 个包随版本号一起发：

| 包                                                                 | 来源故事                                         |
| ------------------------------------------------------------------ | ------------------------------------------------ |
| `@aiao/rx-plugin-team`、`@aiao/rx-plugin-team-{angular,react,vue}` | epic-017：US-239、US-321、US-322、US-334～US-343 |
| `@aiao/supabase-jwt`                                               | US-913                                           |
| `@aiao/error-reporting`                                            | US-914                                           |
| `@aiao/supabase-sql`                                               | US-915                                           |
| `@aiao/supabase-dev`                                               | US-916                                           |

这些故事的 AC 验的是工作区源码与仓内消费，没有一条承诺发布动作；包已上 npm 由逐包核对 registry 作证，缺版本的包会打出空行或 404：

```bash
for manifest in packages/*/package.json; do
  name=$(node -p "require('./$manifest').name")
  echo "$name $(npm view "$name@0.0.31" version)"
done
```

这一版没有移除任何导出，类型与事件的变化列在 CHANGELOG 0.0.31 一节的「Breaking Changes」，改法见[迁移指南](../website/docs/migration/v1.md)。

**浅导入与旧客户端**：用过浅导入（US-329，可选）的库，0.0.30 的客户端打开后做提交、丢弃、恢复或切分支时，会把「父提交没有下载」判成损坏，并把那条分支持久标成只读。工作树的能力版本没有因此抬升，同一个库的客户端要一起升级。

**PGlite 的已知限制**：IndexedDB 存储上 `save()` 返回得比落盘早，0.0.30 与 0.0.31 都如此，列在 CHANGELOG 的「Known Issues」。`0.0.32` 已修复；写不进去时插件的收尾还有欠缺，见[路线图的零散收尾项](roadmap.md#零散收尾项不成故事随手可带)。

## 下一次发布

版本与范围：下一版是 `0.0.33`，计划承接 [#54](https://github.com/aiao-io/aiao/pull/54)、[#52](https://github.com/aiao-io/aiao/pull/52)、[#55](https://github.com/aiao-io/aiao/pull/55)、[#62](https://github.com/aiao-io/aiao/pull/62)、[#63](https://github.com/aiao-io/aiao/pull/63)、[#64](https://github.com/aiao-io/aiao/pull/64)、[#80](https://github.com/aiao-io/aiao/pull/80)，以及冲突按字段合并（[#82](https://github.com/aiao-io/aiao/pull/82)）。定于 2026-12-29 发布，由 owner 执行，按[执行顺序](#执行顺序)走。[#65](https://github.com/aiao-io/aiao/pull/65) 随 `0.1.0`，这一版发布之后再合。

- **发布种类**：`normal`。系统 schema 仍为 10、codec 仍为 1，没有首发包。复核办法：用 `git show v0.0.32:packages/rx/src/system/migration.ts` 与 `git show v0.0.32:packages/rx/src/system/change-codec.ts` 比对当前的 `RX_SYSTEM_SCHEMA_VERSION` / `RX_CHANGE_CODEC_VERSION`。两个都没抬是 `normal`，抬过任何一个就按 `migration` 声明。
- **来源**：待发布内容先合入 `main`。发布只从 `main` 上的提交打 tag，不从功能分支借构建产物。

### 发布说明的起点

`v0.0.32` 及之前的破坏性变化已在 CHANGELOG 对应版本声明，下一版从 `v0.0.32` 起算。

`0.0.32` 的发布说明以 [CHANGELOG](../CHANGELOG.md) 为准；当时登记的素材用 `git show v0.0.32:requirements/release-plan.md` 查。

`requirements/api-baseline/` 只记录导出名的增删，看不出签名与行为变化，要按区间内的改动逐包复核。

要写进下一版发布说明的行为变化，随改动登记在这里：

- `@aiao/rx-plugin-sync`、`@aiao/rx-plugin-working-tree`（修复丢数据）：调用 `rebindRemoteBackend()` 之后从头重拉，不再把本机早就有的记录记成「新增」，`discard()` 不会再把它们从本机删掉。升级之前就改绑过的，仍要先拉完、提交一次，再用 `discard()`；之后也不要用 `restore()` 整个恢复到改绑之前的提交，见[远端迁移页](../website/docs/migration/supabase-remote-backend.md)。
- `@aiao/rx-plugin-working-tree`：启用提交能力的库里，`bigint` 与 `binary` 字段存得进、`discard()` 退得回、提交导得出。旧值在读的时候自动还原，不用迁移；以前已经提交的，`0.0.32` 及更早的设备仍然导不进，要先升级，见[工作树插件](../website/docs/plugins/rx-plugin-working-tree/README.md)。
- `@aiao/rx-adapter-wa-sqlite`、`@aiao/rx-adapter-sqlite-wasm`、小程序适配器：空的 `Uint8Array` 存成零长度的字节，不再变成 `null`。以前已经存成 `null` 的认不回来，需要时重新赋值保存。
- `@aiao/rx`：一个标签页保存完马上关掉、刷新或崩溃，别的标签页里的活查询、工作树的待推数、重做栈与搜索都会补上那一行（[#62](https://github.com/aiao-io/aiao/pull/62)），见[实时查询](../website/docs/model-query/query-realtime.md)。每有标签页离开，留着的标签页都把正在订阅的查询重读一遍。自定义适配器读得到别的标签页提交内容的，要覆写 `seesPeerCommits` 返回 `true` 才会重读，默认是 `false`。新增事件 `PEER_LEFT_EVENT` / `PeerLeftEvent`；`createSearchHandle` 新增可选参数 `subscribeRereads`。
- `@aiao/rx`、`@aiao/rx-plugin-history`、`@aiao/rx-plugin-working-tree` 与各本机适配器（[#63](https://github.com/aiao-io/aiao/pull/63)）：几条记录互换或轮换同一个唯一值，那条索引又被复合外键引用着，或者用表达式、生成列、`method`、`dialects` 声明时，切换分支、合并、撤销重做、导入、恢复与放弃写得进去，不再抛 `AiaoRxUniqueHandoverError`。同一批里又有下级挂到换了手的编号上，而拉取过、撤销过，或合并时当前分支也改过，看不出它该跟着谁的，仍整批拒绝；别的写不进去的情形写在这个错误的说明里。上级换了被引用的编号，看得出下级该跟着谁的，下级不再挂到别的上级下面，也不再跟着被删的上级一起删掉；接力改名时看不出的，与 0.0.32 一样跟着原来的上级走。在分支上互换、合并回来再推送，服务端仍报 `23505`，要先推送一次临时值。
- `@aiao/rx-plugin-working-tree`（修复提交内容不对）：撤销、重做、合并分支改了父记录被引用的值，数据库照外键连带改写了子记录，提交时照业务表写下它真正的值；以前写的还是旧值，别的设备导入后可能挂错。提交里混着拉取来的改动时不改。换了手的编号上又挂了子记录的提交，变更单元的次序会变，让出编号的排在前面（或后面），导入时靠它判断子记录写的值能不能照用。以前已经提交的不会自动改正，导入它们与 0.0.32 的结果相同。
- `@aiao/rx-plugin-history`（[#71](https://github.com/aiao-io/aiao/pull/71)）：同步期间才收到通知的本地写入仍可撤销；一批通知跨过清空时，只恢复清空之后写入的变更。npm 上的 `0.0.32` 已经带着这处修复，`v0.0.32` 标签里没有。
- `@aiao/rx-plugin-sync`（[#82](https://github.com/aiao-io/aiao/pull/82)）：没传 `conflictResolver` 时，拉取的冲突改为按字段合并，不再整行取舍，见[冲突解决](../website/docs/collaboration/sync.md#冲突解决)。跟着变的有：
  - 一边删、一边改的，后做的算数；一边删父行、一边往它下面放行的，父行留下，远端没有它的重新建回去。父行的唯一值已经给了别的行时算删掉，下面的行按外键的 `onDelete` 处理。
  - 重新建回去的行，`createdBy`、`updatedBy` 换成建它的登录用户。
  - 自定义 `conflictResolver` 仍整行取舍；`KEEP_LOCAL` 现在也写进只有别人改过的字段。显式传 `LWWConflictResolver` 不等于不传。
  - `CONFLICT_DETECTED` 与 `conflictsResolved` 只算改了同一个字段、或者一边删一边改的。
  - 补记的新建在本机日志里的 `createdAt` 是 1970 年 1 月 1 日；有外键指着的表，远端 `rx_change.createdAt` 加上 5000 年。
  - 没升级的设备仍整行取舍；系统表结构与服务端 SQL 都不变。
  - 已知不足：只写在服务端的检查约束，合出来的行违反它时每次推送都报 `23514`。
- `@aiao/rx`（[#82](https://github.com/aiao-io/aiao/pull/82)）：新增导出 `breaksExclusion()`、`matchCheckRuleGroup()`、`uniqueKeyOf()`，以及标了 `@internal` 的 `changePositionOf()`、`RESTATED_LOCAL_ID`，供同步插件使用。
- `@aiao/rx`：新增导出 `recordRemoteRebind()`、`hasRemoteRebind()`、`RX_REMOTE_REBIND_NAME`，供同步与工作树插件使用。

比对基线时逐入口比导出名，不按 `git diff --numstat` 的行数判断：同一条导出在文件里换了位置也会报删除行，会误报破坏性变更。

## 包组合知识随发布更新（US-602）

投递范围由 `requirements/package-graph.json` 的 `release` 显式登记；当前为 **v0.0.32**，投递 73 个包。`SKILL.md` 的上限是 10240 字节（`SKILL_MAX_BYTES`），这一版用掉 9939 字节，再首发几个新包就会超出，要先压缩说明或调上限。工作区新增能力只属于 development，不能自动当作已发布能力。

1. bump 包版本后运行 `pnpm nx run @aiao/source:audit-package-graph --args=--update`，把生成物与 bump 一起提交。
2. 推 tag、完成 npm 发布并核对产物后，再把 `release` 切到新 tag、重新生成，单独评审该登记变更。生成检查不自动判断是否选了最新发布。
3. 删除仍在登记发布中的包时，先标 `retired: true` 保留投递边界；新登记已不含该包时，再删事实源条目。

生成物包括 `requirements/generated/package-knowledge.*` 与 `packages/rx/skills/aiao-rx/SKILL.md`；站点只读取提交的生成物。

## 桥接锚点定案

0.0.30 改名发布的锚点是 **v0.0.29**（schema 9 / codec 1）；已发布的 0.0.29 迁移以 v0.0.28 为锚点。
v0.0.29 及更早的 tag 只在改名前的旧仓库 aiao-io/rxdb，门禁对它们按 `scripts/check-migration-release-gate.mjs` 的 `PRE_HISTORY_RELEASES` 作答：
表里只有 v0.0.29，常量取自 npm 上的 0.0.29 产物，条目不再修改。0.0.30 之后的锚点一律是本仓库里迁移发布提交祖先链上的 tag，不得移动或重打。
桥接版本不得抬系统 schema 或 change codec，且必须是迁移发布提交的祖先（历史根之前的冻结锚点除外）。

下一次迁移发布仍以 **v0.0.30**（schema 10 / codec 1）为锚点。`v0.0.31` 与 `v0.0.32` 是 `normal` 发布，不进入桥接链，不能充当 `bridge.tag`（同一脚本 `RELEASE_KINDS` 的注释）。
这一条靠清单的填写者遵守：这几个 tag 上的常量相同，桥接钩子不看 tag 当时的发布种类；`normal` 候选抬了常量时，门禁报错里建议的 `bridge.tag` 取的是上一个已发布 tag，也不区分种类。

### 约束 12 修订：破坏性改动如实声明

桥接区间可以包含此前已合入的破坏性 API 变化，但 CHANGELOG 必须逐条声明并链接迁移页；“只用于桥接”不是省略 breaking 说明的理由。
硬不变量仍是桥接不抬系统版本常量。已发布条目留在 CHANGELOG（0.0.29 及更早留在旧仓库），当前执行清单只覆盖下一次发布。

## 执行顺序

1. owner 核对本次发布的版本与库存；迁移发布还要确定旧 bundle 策略与最低版本并验证隔离措施。
2. 更新包版本、`RX_VERSION`、lockfile、迁移清单和 CHANGELOG；重新生成包组合知识并提交最终待发布内容。
3. 在最终待发布提交上跑绿 `pnpm test-all`，完成受支持入口的消费者检查。之后源码、清单或产物变化都使旧证据失效，需要相应复验。
4. 对最终待发布提交运行下方门禁。核对 tag、包版本、系统常量、发布清单和 tarball 的一致性，确认工作区干净。
5. 按 owner 选择的分支/tag 操作发布经核对的产物；从发布 tag 的干净检出完成发布，不从其他分支借构建产物。
6. registry 可读后逐包核对版本与产物，再按上一节切换发布登记。npm 网页验证和传播延迟属于发布操作，不通过试探性 tag 解决。

```bash
pnpm nx run @aiao/source:migration-release-gate-test
pnpm nx run @aiao/source:migration-release-gate --args="--release-tag=v<版本>"
pnpm nx run @aiao/source:audit-package-graph
```

### 门禁 tag 钩子的状态

PR CI 对 `migration` 清单执行 `bridgeTagExists` / `bridgeTagIsInHistory` / `bridgeTagSupportsProtocol` / `bridgeTagVersionConstants`；
checkout 必须取 tag。`bridgeTagSupportsProtocol` 只检查必要文件存在，不独立证明迁移语义正确。
候选 normal/bridge 也会对比上一发布与源码常量，阻止把系统升级声明成普通发布。

当前清单是 0.0.33 的 `normal`，不走桥接钩子。`v0.0.33` 还没打，门禁拿源码常量与 `v0.0.32` 比对；打了 tag 并进入 `main` 的历史之后，门禁把这份清单当历史记录，不再比对。
0.0.30 的 migration（9→10）以不在本仓库的 v0.0.29 为桥接：前三条钩子对它恒真，版本常量取冻结的 9 / 1，
单根历史上的这一组合由 `check-migration-release-gate.spec.mjs`「只有一个根提交的仓库里…」用例覆盖。

### 迁移发布的关闭条件

本节承接 US-305 的实际发布验收，对应已发布的 0.0.29 迁移发布（7→9，在改名前的旧仓库 aiao-io/rxdb 完成，表中 git 命令须在旧仓库执行）；标 ⬜ 的两行没有找到正式发布时的验收记录。
代码 AC 关闭不等于发布动作已经发生。0.0.30 改名发布（9→10）按同样的条件另行验收，桥接锚点换成 v0.0.29。

| 条件                                                               | 状态                                                                                                                                                   |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| v0.0.28 为当前提交祖先、schema 7 / codec 1                         | ✅ 可用 git tag 树与 `git merge-base --is-ancestor v0.0.28 HEAD` 复核                                                                                  |
| 新清单为 migration，桥接字段指向 v0.0.28，在最终发布提交上门禁通过 | ✅ 旧仓库运行 49292828620（提交 `3e75ddd3`）打印「Migration release gate passed for migration 0.0.29.」；该运行整体被取消，这一步所在的 setup 任务成功 |
| 旧 bundle 策略实际执行，minimumVersion≥0.0.28、enforced=true       | ⬜ 待 owner 定案及验证                                                                                                                                 |
| 从 schema 7 的真实旧库升级到 9，失败恢复及旧客户端拒绝符合契约     | ⬜ 待实际迁移发布验收                                                                                                                                  |

2026-12-12 本地预演使用 npm 的 `@aiao/rxdb`、`@aiao/rxdb-adapter-pglite` 和 `@aiao/rxdb-plugin-history` 的 `0.0.28` 产物创建 PGlite 磁盘库，
用改名候选提交 `72731310a` 的构建产物重开。升级前水位为 `__rx_system_schema__:7`，升级后为 `__rx_system_schema__:9`。
旧数据可读，新记录可写并在重开后保留。`0.0.28` 重开升级库时抛出 `UnsupportedRxDBSystemVersionError`，报告 `stored=9, supported=7`。
另在写入 schema 9 水位时注入失败，确认水位仍为 7、新列未写入、旧数据仍可读。移除故障后重试升级通过。
用真实 `v0.0.28` Git 标签和临时候选清单校验改名发布的桥接也通过，旧 bundle 策略值仅作门禁测试夹具（预演时改名发布仍按 0.0.29 计划；
0.0.29 已按旧名发布，改名发布改为 0.0.30，桥接锚点随之换成 `v0.0.29`，须对真实 `v0.0.29` 标签重新预演）。
正式发布时复验 tag 对应产物和故障恢复。

证据应记录实际 tag、提交、命令与结果。

### 线 A 执行记录（v0.0.26）

本标题仅保留历史引用入口。当前发布不重跑线 A；其分支/tag/产物记录见改名前的旧仓库 aiao-io/rxdb 的 `git show 7bb16a90:requirements/release-plan.md`，当前锚点与操作以本文上方为准。
