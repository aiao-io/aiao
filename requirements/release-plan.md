# 发布计划

> 本文只维护当前发布基线、下一次发布的前置与操作顺序。版本规则见 [versioning-policy](versioning-policy.md)，开发排期见 [roadmap](roadmap.md)。

## 现在的处境（一屏）

- 发布由 owner 手工执行，发布时间由 owner 决定；没有自动发布 workflow。
- 本仓库（aiao-io/aiao）的提交历史从 `v0.0.30` 的根提交开始：仓库改名时把此前的提交压成了一个，旧提交与 `v0.0.24`～`v0.0.29` 标签只保留在改名前的旧仓库 [aiao-io/rxdb](https://github.com/aiao-io/rxdb)，CHANGELOG 也从 0.0.30 重新起头。
- `0.0.30` 是改名首发：全部 65 个包以现名发布，是系统 schema **9→10** 的迁移发布，codec 仍为 **1**。桥接锚点是以旧包名发布的 `@aiao/rxdb*@0.0.29`（schema 9 / codec 1），旧 bundle 策略 `force-update`，最低版本 `0.0.30`。
- `0.0.31` 是当前已发布基线：`v0.0.31` 打在 `main` 的提交上，`packages/*` 的 73 个包在 npm 上都有这一版。它是 `normal` 发布，系统 schema 10、codec 1，与 `v0.0.30` 相同；其中 8 个包首发，见[已发布：0.0.31](#已发布0031-新包首发)。
- `migration-release.json` 是 0.0.31 的声明，下一次发布时整份改写：不抬系统常量即为 `normal`，`bridge` 置 `null`；抬了就按 `migration` 声明，锚点见[桥接锚点定案](#桥接锚点定案)。
- 下一次发布的版本、范围与时点还没有登记，由 owner 决定，见[下一次发布](#下一次发布)。
- 当前清单检查通过只说明声明可读取，不说明下一次发布已就绪。开发、测试、合入不受发布时点阻塞。
- 发布前必须跑绿 `pnpm run release:preflight`；该入口会禁用 Nx 构建缓存重建全部发布包，并把全包校验结果绑定到待发布提交和产物，当前已接入两个手工入口；两条入口在替身 registry 上都验收过拒绝路径、重建与真实发包（[US-603](stories/tooling/US-603-manual-release-preflight.md) AC#5）。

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

**PGlite 的已知限制**：IndexedDB 存储上 `save()` 返回得比落盘早，0.0.30 与 0.0.31 都如此，列在 CHANGELOG 的「Known Issues」。0.0.31 之后已修复，随下一版发布；写不进去时插件的收尾还有欠缺，见[路线图的零散收尾项](roadmap.md#零散收尾项不成故事随手可带)。

## 下一次发布

版本与范围：下一版是 `0.0.32`，包含 `main` 上 `v0.0.31` 之后的全部改动，以及 [#39](https://github.com/aiao-io/aiao/pull/39)（[US-105](stories/framework/US-105-form-field-error-feedback.md) 等）；owner 于 2026-12-24 确认带上 #39。时点由 owner 另定，发布由 owner 执行。登记时点时在本节写明 `release.kind` 与前置，再按[执行顺序](#执行顺序)走。

- **发布种类**：用 `git show v0.0.31:packages/rx/src/system/migration.ts` 与 `git show v0.0.31:packages/rx/src/system/change-codec.ts` 比对当前的 `RX_SYSTEM_SCHEMA_VERSION` / `RX_CHANGE_CODEC_VERSION`。两个都没抬是 `normal`，抬过任何一个就按 `migration` 声明。
- **来源**：待发布内容先合入 `main`。发布只从 `main` 上的提交打 tag，不从功能分支借构建产物。

### 发布说明的起点

`v0.0.31` 及之前的破坏性变化已在 CHANGELOG 对应版本声明，下一版从 `v0.0.31` 起算。

`0.0.32` 的发布说明已经写进 [CHANGELOG](../CHANGELOG.md)，两边说法不一致时以它为准；下面是当时登记的素材。

`requirements/api-baseline/` 只记录导出名的增删，看不出签名与行为变化，要按区间内的改动逐包复核。

已经知道要写进下一版发布说明的行为变化（2026-12-24 对照 `v0.0.31` 之后的包源码逐包核对过，之后的改动继续随手登记）：

- `@aiao/rx` 与 PGlite、SQLite 系适配器：实体写入撞上唯一约束时，单条与批量（`saveMany()`、一次保存多个关联实体）都抛 `AiaoRxUniqueViolationError`。以前只有单条保存撞上 `unique: true` 的属性才是它（`@aiao/rx-adapter-sqliteai` 与 `@aiao/rx-adapter-sqlite` 连这种也不是）；联合唯一、条件唯一、`normalized` 唯一索引、一对一或唯一外键的冲突，以及所有批量写入，抛的是适配器的原始错误。新增 `fields` 列出约束涉及的全部字段（外键写作 `${关系名}Id`），`field` 只是第一个：联合唯一时重复的是组合，提示前先看 `fields.length`。原始错误在 `cause` 里，消息文字不变，但新错误没有 `code`：PGlite 上按 `error.code === '23505'` 判断的代码，改成 `error instanceof AiaoRxUniqueViolationError`。主键冲突，用 `method`、表达式、生成列或 `dialects` 声明的唯一索引，以及直接执行的 SQL，仍抛原始错误。
- SQLite 系适配器（sqlite-wasm、wa-sqlite、electron、tauri、小程序）：单条保存只撞上已有的主键时，改为抛适配器的原始错误（消息以 `UNIQUE constraint failed: 表.id` 结尾），不再是 `field` 为 `id` 的 `AiaoRxUniqueViolationError`，与 PGlite 和批量写入一致。靠它判断「这条已经存在」的代码，改为保存前先按 id 查。同一条记录还撞上别的唯一约束时，SQLite 报的是那条约束，不是主键。
- `@aiao/rx-adapter-pglite`：适配器自己的 `saveMany()` 改为与 SQLite 适配器、`entityManager.saveMany()` 一致，后者不受影响（[US-105](stories/framework/US-105-form-field-error-feedback.md)）。新记录的主键与已有的行重复，或同一批里 id 重复时，抛主键冲突、整批回滚；以前会改写已有的行，同一批里以最后一条为准。已保存过的实体只写改过的字段，没有改动的不写；以前整行写回，会盖掉别处改过的字段，库里那一行已经不在时还会重新插入，现在什么都不写，也不报错。
- PGlite 使用 IndexedDB 存储时，`save()` 与事务等写进持久存储才返回，每次写入因此多等一次落盘，读取不受影响。更看重写入速度、能接受刷新时丢掉最后几次写入的，传 `relaxedDurability: true`：写入在后台落盘，断开连接也不等，落盘失败不报；已经打开它的应用行为不变。没有打开时，空间不足写不进去会抛错误码 `DURABILITY_LOST`，这时写入已经提交，不要重做。切换分支、合并、撤销与重做遇到它也按已提交处理，错误照抛；合并时遇到它，不接着删源分支。用 `@aiao/rx` 新增的 `isDurabilityLostError(error)` 判断。空间腾出来之前读照常，写入不执行、抛 `STORAGE_NOT_WRITABLE`，腾出空间后重做（[写入何时落盘](../website/docs/adapters/pglite.md#写入何时落盘)）。
- `@aiao/rx-adapter-pglite`：删除过的记录重新保存、撤回删除或切换分支后又出现时，实体的 `removed` 标记清掉，与 SQLite 适配器一致；以前一直是 `true`，按它显示的界面会把记录当成已删除。
- `@aiao/rx-adapter-pglite`：安装版的 OPFS 模式（`opfs-ahp://`）能用了。Worker 由使用方的打包工具带进产物，不用再手工复制到 `/assets/`；新增子路径 `./worker` 与选项 `worker`，Angular CLI 要由应用自己创建 Worker。Worker 起不来或打不开库时 `connect()` 抛错误码 `WORKER_START_FAILED`，以前一直等待。同一个库只在一个标签页里打开，原因见 [OPFS 模式](../website/docs/adapters/pglite.md#opfs-模式实验性)。包里不再带约 51 MB 的 Worker 文件。
- `@aiao/rx-adapter-pglite` 配 Vite 6：要写 `worker: { format: 'es' }`，只用 IndexedDB 或内存模式也一样，否则生产构建报 `Invalid value "iife" for option "worker.format"`。Vite 8 不用写；Vite 7 没有测过。
- SQLite 系适配器：写锁被另一个进程或窗口长时间占着时，撞锁重试从头到尾最多 8 秒。桌面端（Electron、Tauri）约 5 秒就报 `database_busy`，以前几次等待叠加，最坏要四十多秒；浏览器端照旧。等更久才放开的锁，以前可能等得到，现在会报忙，应用要自己重试。
- `@aiao/rx-adapter-tauri` 的 Rust 宿主（修复）：启动时把改名前的 `rxdb-data`、`rxdb-files` 目录改成现名，旧名处若是普通文件，现在不动它、照常启动。以前现名目录已在时启动报 `open_failed`，不在时会把这个文件改名成现名，之后建目录失败。旧名处是目录或符号链接时照旧。Electron 演示应用的 `desktop-legacy-directories.ts` 同样改了，照抄过它的应用要自己跟着改。
- `@aiao/rx`（只影响自己写本地适配器的）：`transaction()` 与 `switchBranch()` 抛出 `code` 为 `DURABILITY_LOST` 的错误时，核心与插件一律当作已经提交；已经回滚的失败不要用这个码。新增常量 `DURABILITY_LOST_ERROR_CODE`；新增 `uniqueConstraintsOf()` 与 `toEntityUniqueViolationError()`，用来把数据库的唯一冲突换成 `AiaoRxUniqueViolationError`。
- `@aiao/rx-plugin-storage` 配 PGlite 的 IndexedDB 存储：元数据已提交、没写进持久存储时，操作照样走完（新内容保留，重命名走完，删除的文件照常删掉），最后抛 `DURABILITY_LOST`，不要重做，`watch()` 也会收到这次改动。`0.0.31` 这时不报错，刷新后元数据可能退回旧状态。没有生效的操作不带这个错误码：提交之前连接、查库或开事务报了没落盘时，操作整个撤回，抛不带错误码的错误，原错误在 `cause` 里。`clear()` 遇到它会接着删其余文件，删完再抛出；存储一直写不进去时，停在第一个没删掉的文件上，抛 `STORAGE_NOT_WRITABLE`，腾出空间后要再清一次。
- `@aiao/rx-plugin-storage`（各后端）：一次重命名涉及的元数据改为在一笔事务里写。文件重命名已经生效、只剩旧目标的备份删不掉时，不再撤回重命名，错误照抛，存储根里会留下 `.rx-storage-rollback-*` 文件。撤回做不成时保留备份，错误消息写明内容现在在哪：旧内容写不回去（覆盖上传、远程拉取、重命名）时是目标与备份的路径，复制式目录重命名以前会把备份一起删掉；移动式重命名的源移不回去，或复制式重命名的源补不齐、元数据改不回去时，是源的内容与旧目标备份的路径。`fetch()` 失败、临时文件又删不掉时，抛的仍是原来的错误。
- `@aiao/rx-plugin-sync` 配 PGlite 的 IndexedDB 存储：拉取或推送的一批已提交、只是没写进持久存储时，计数、游标与撤销边界按已提交结算，错误抛出（拉取抛带进度的 `AiaoRxPartialSyncError`）或列在结果的 `failures` 里。已知存储写不进去时，推送、首次推分支与 QueryCache 重放在发往远端之前就停下，报 `STORAGE_NOT_WRITABLE`。
- `@aiao/rx-plugin-sync`：QueryCache 重放离线编辑时，改为先推水位线、再修判负行的本地缓存；缓存没有提交就退回水位线，错误照抛，与以前一样下一轮重判。配 PGlite 的 IndexedDB 存储、这两笔里有一笔没写进持久存储时，`flushQueryCacheOutbox()` 不再抛出，计数与冲突照样交回，`failures` 里多一条 `entityId` 为 `null` 的 `DURABILITY_LOST`。缓存没有提交、水位线也退不回去时同样不抛出，那一条是带着两个错误的 `AggregateError`，本地缓存可能还是旧的。这两种情况水位线都已经推进，已经推上去的不要再推。
- `@aiao/rx-plugin-sync`：带条件的 `pushRepository()` 途中拉取改写了本地数据、随后又失败时，撤销历史照样清空，不会再撤销到合并之前。各后端都一样。
- `@aiao/rx-plugin-history` 配 PGlite 的 IndexedDB 存储：撤销之后再保存、这次保存没写进持久存储时，重做栈照样清空；库里的作废标记等能写入之后再补。
- `@aiao/rx-plugin-history` 配 PGlite 的 IndexedDB 存储：`mergeBranch({ deleteSource: true })` 已经删掉源分支、只是没写进持久存储时，结果是 `sourceDeleted: true` 并带着 `sourceDeleteError`。以前有 `sourceDeleteError` 就表示没删成；现在删没删成只看 `sourceDeleted`。
- `@aiao/rx-plugin-history`：合并成功之后，`MergeBranchCommitEvent` 的监听器抛错时，不再补派 `MergeBranchFailedEvent`。错误仍从 `mergeBranch()` 抛出，但合并已经生效，不要再合一次。各后端都一样。
- `@aiao/rx-plugin-history`：推送刚完成就又改一条时，待推数 `pushableCount$` 与待推清单 `pushableHistories$` 会及时刷新；以前会停在旧值，靠它们启用的推送按钮一直禁用，修改本身没有丢。
- `@aiao/rx-plugin-sync`：在分支上拉取时，两次读取之间提交的祖先分支变更不再漏掉。`0.0.30`、`0.0.31` 有这个问题，已经漏掉的变更升级后不会自动补回。请求数的变化只涉及逐分支读取的拉取：`pullRepository()`、按条件同步的实体、按分区增量拉取、装了工作树插件时第一次切到只拉过元数据的远端分支，以及没有实现 `pullChangesBatch()` 的自定义适配器。它们在分支上拉到新变更时，每个仓库（或分区）每取一页至多发 `2 × 分支数 - 1` 个请求，以前是分支数，分支数含当前分支与它的各级上级分支；在 `main` 上，或没有新变更时不变。用 Supabase 适配器整库 `pull()` 时，其余实体仍合在批量请求里，不受影响。自定义远端适配器的 `pullChangesBatch` 如果按分支拆成几次请求，要自己补上几次读取之间的提交；同步的读请求要走主库（[评审记录](reviews/rx-plugin-sync/RV-01a2a71c4c817766920574732d952511-ancestor-pull-snapshot.md)）。
- `@aiao/rx-plugin-sync`（修复本地数据出错）：在新建的分支上第一次拉取，接着父分支当时的进度拉，不再把全部变更从头重拉。以前重拉会造成三种错，`0.0.30`、`0.0.31` 都有，没启用工作树的项目也会遇到前两种：本机改过、已经推送的值，被别人更早的值盖回去；远端已经删掉的记录留在本地；启用了工作树的，已提交的记录又记成新增，之后 `discard()`、或提交后再 `restore()` 到更早的提交，会把这条记录删掉并推送出去，都不报错。没有这样放弃或恢复过的，错的只是这台设备的数据，不会推送到远端。
- 同上，升级之后：旧版本建好、还没拉取过的分支，下一次拉取时自动接上进度，在上面推送过的也一样。已经在新分支上拉取过、数据已经错了的，不会自动恢复，在那条分支上也不要提交或放弃那些多出来的「新增」：放弃会删掉本来就有的记录。先推送没推的改动，再换一个新库重新拉取；本地的提交历史不会带过去。
- 同上：建分支时会为每个可拉取的实体写一条同步记录，新分支的待拉数从父分支的进度算起，不再显示全部历史。新分支第一次拉取前多一次远端请求，核对别的设备有没有更早往这条分支推过；有就从那条变更起拉，自己推过的不算。按分区同步的实体不在这次修复里，新分支第一次拉取仍从快照开始。
- `@aiao/rx-plugin-sync`（修复本地数据出错）：先 `push()` 再拉取时，本机刚推送的值不再被别人更早的值盖回去。以前别的设备先改了同一行、本机还没拉到就推送了自己的修改，下一次拉取会把别人的旧值写进来：远端是本机的值，本机却显示别人的，之后再拉也不会改回来；本机推送的是删除时，启用了工作树的，工作树条目与数据对不上。`0.0.30`、`0.0.31` 都有，与有没有分支无关；`sync()` 先拉后推，不走这个顺序。现在拉到别人更早的变更时，本机后来推送的字段不动，别人改的其他字段照常落下来；本机后来删掉或重建的行，更早的变更不落。当前分支上还没推送的改动照旧按冲突规则裁决，自定义的冲突裁决看到的仍是别人那条变更本身。
- 同上，升级之后：已经显示错的值不会自动改回来，错的只是这台设备的数据，没有推送到远端。要全部恢复，先推送没推的改动，再换一个新库重新拉取。本机推过同一行、而那条不在正拉的这一页里时（落在后面几页，或按条件同步时不满足条件），会多发请求去核对，同一次拉取里读过的不再重读，平时不多发。只读字段照样跟着远端：别的设备删掉又用同一个 id 重建、本机没看到就改了推送的，重建时换掉的只读字段也会换过来。按分区同步的实体不在这次修复里：在 `main` 上本来没有这个问题，分区日志交回的就是整行现在的样子；在其他分支上，交回的是 `main` 现在的那一行，仍会盖掉在这条分支上推送过的值。
- 同上，在子分支上：分出来之前在上级分支改了、还没推送的值，拉取时留着，不被别人更早的值盖掉；在上级分支新建又删掉、从没推送过的不算，别人用同一个 id 建的行照样落下来，抵消之后同一个 id 又改过的，只留后来那次改的字段。分出来之后本机在上级分支推送的修改仍不会带进子分支，与以前一样；只有按分区同步的实体例外，在 `main` 上推送的会带进来，因为交回的是 `main` 现在的那一行。
- 同上，仍然管不到的：同一个库开着两个标签页，一个读完远端还没落库时另一个恰好推送，这一次仍可能盖掉刚推送的值；推送成功但回执没收到、而那条变更又落在后面几页时，认不出是自己推的，照旧按冲突规则裁决。按分区同步的实体，自定义冲突裁决看到的 `remote.patch` 是整行，不是别人改的那几个字段，按字段判断的裁决会把每一次都当成撞上。
- `@aiao/rx-plugin-sync`（修复拉取卡死）：父记录在远端删掉、外键是可空的（删除动作 `SET NULL`，可空关系的默认值）时，拉取不再因外键检查失败而一直停在原地。以前一个设备把子记录挪到某个父记录下面、另一个设备没看到就删了那个父记录，第三个设备一起拉到这两条就会报外键错误，之后每次拉取都一样；远端把子记录的外键置空了，日志里却没有这一笔。一个设备在父记录下面新建子记录、又删掉父记录，再一起推送的，也是这样。现在拉取时照着置空。父记录早已不在本地的，会多读一次远端的子记录来确认；读不到子记录时，再往后翻远端日志，看得到它自己的删除才置空。父记录在远端还在、只是本地没有的，以及子记录读不到也看不到删除的（可能是没有读权限），照旧报错。
- 同上，仍然管不到的：外键是 `SET DEFAULT` 的；复合外键（哪几列该置空判断不了，整组置空会把租户那样的列也带空）；变更发生在 `main` 以外的分支上、而父记录早先已经删掉的；本机删了父记录还没推送、别的设备又往它下面加了子记录的，这种先单独 `push()` 再拉取。
- `@aiao/rx-plugin-sync` 配 PGlite（修复推送卡死）：在 `main` 上改了一行、没推送就分出子分支，子分支又拉到别人对这一行的删除，之后推送不再每次都失败。以前被远端拒绝的那条修改，要到本机删掉已经不在的行，PGlite 报 `Missing DELETE inverse patch`，回执存不下，这台设备从此推不上去。SQLite 系适配器不报错，不受影响。升级后再推送一次就好。
- `@aiao/rx-adapter-pglite`（修复拉取卡死）：拉到的删除对应的行本机早已没有，或者刚被同一批里父记录的删除级联带走时，拉取照常往前走。最常见的一种：别的设备删了父记录，却不知道下面还有子记录，服务端把子记录级联带走，再补一条不带旧值的删除日志；有这条子记录的设备先删父记录、本地级联带走子记录，轮到那条日志时读不到行，就报 `Missing DELETE inverse patch`，之后每次拉取都一样。服务器不许删子记录、却许删它的父记录时，推送删除的那台设备也会这样。`0.0.30`、`0.0.31` 都有这个问题，SQLite 系适配器不会卡住。已经卡住的设备，升级后再拉取一次就好。
- PGlite 与 SQLite 系适配器（行为变化）：拉取、切换分支等重放一批改动时，库里本来就没有的行不再发删除事件，也不动实体缓存；以前 SQLite 系会照变更清单发一条，带的是历史里的旧值或空对象。同一批里先被父记录级联带走的子记录确实删掉了，照样发事件，带着删之前的样子。
- `@aiao/rx-plugin-sync`（修复本地数据出错）：在 `main` 上改了一行、没推送就分出子分支，又在子分支上写了同一行，一起推送时 `main` 那条被远端拒绝，不再动子分支上的这一行。以前会照远端把它删掉或整行盖掉，而子分支那条已经推送成功：这台设备上少了这一行或显示旧值，别的设备是对的。
- `@aiao/rx-plugin-sync`（修复丢数据）：把记录挪到别的父记录下面、又删掉旧父记录，再一起推送时，挪走的记录不再丢。以前先推删除，外键是 `CASCADE` 的，远端把还没挪走的子记录一起删掉，之后每台设备都没有了；外键是 `RESTRICT` 的，远端拦下这条删除，推送停住或旧父记录又回来，看远端 PostgreSQL 的版本。现在旧父记录等子记录挪走之后才删。
- 同上：先建的记录挪进后建的记录（文件夹 A 挪进后来新建的文件夹 B），以及两张表互相引用、先写了引用方的，不再被远端以外键不存在拒绝，本机也不再因此删掉这些记录和它们下面的内容。
- 同上：在 `main` 上新建了一条记录、没推送就分出子分支，又在子分支上删掉它，再一起推送，远端日志里现在先记新建、后记删除，别的设备打开这条子分支不再多出这条记录。已经推上去的日志不会改。
- 同上（修复丢数据）：推送分成几次请求、中途断掉时，已经收到的回执照样记下，再推只发剩下的。以前同一个仓库的回执整批作废，接着在本机改了再推，会认不出哪些记录已经在远端：先删掉它们的父记录、连带删掉它们，或者把远端退回旧值。
- 同上，行为变化：挪动被远端拒绝时，旧父记录的删除也不发，两条都算被拒，本机一起恢复。旧父记录的 `rejections` 里 `code` 是 `23503`、`reason` 是 `dependency`，`dependsOn` 指向没挪走的那条，这一条由客户端判定，不来自远端。被拒的是还没推过的新记录、或旧父记录只在本机中途经过的，也照样留下：远端的答复分不清记录现在挂在哪里。多留的再删一次即可。
- 同上（修复丢数据）：推送途中又改了被拒的那一条时，后来的改动不再丢。这次照样报被拒，本机先不动；下一次推送连同后来的改动一起再推，仍被拒才对齐成远端的样子，后来对别的字段的改动也一起退回，所以同一条可能报两次被拒。因为引用它而被拒的新记录跟它一起留到下一次。
- 同上（修复丢数据）：把记录挪进别人已经删掉的文件夹，先拉取、后推送，本机不再丢掉它。以前拉取时它随那个文件夹从本机消失，推送被拒之后也补不回来；接着删掉它原来的文件夹，别的设备上也没有了。现在被拒之后补回原来的位置。
- 同上（修复推送卡死）：父分支上的改动被拒、那一条在远端的父记录又已被子分支删掉时，推送不再每次都失败。
- 同上（修复本地数据出错）：在子分支上推送、父分支的改动被拒时，子分支没改过的字段现在对齐成远端的样子，改过的不动。
- `@aiao/rx-plugin-history`、`@aiao/rx`（行为变化）：被远端拒绝的变更不能再撤销，「从此设备移除此账户数据」统计待推数时也不再算它。以前推送推到一半停下时，它仍可撤销、仍算待推。
- 同上，行为变化：推到一半停下的仓库，`PushRepositoryResult.success` 仍是 `false`、`failed` 是剩下的条数，但 `pushed` 里的那些已经记为推送过：从待推清单里去掉，也不能再用撤销收回。以前它们照旧待推，下次整批重发。要删的下级没删成时，与它无关的上级照样推送，`failed` 与 `failures` 只含没推成的。
- 同上，行为变化：同一次推送里请求的先后与条数会变：有旧父记录要最后才删时多一次请求；外键与唯一值要求的先后冲突时以外键为准；唯一值换手排不出先后时按写入的先后分段，每多一段，涉及的仓库各多一到三次请求；几条分支的改动先推完祖先分支再推子分支；同一次请求里被引用的记录排在前面，几条删除的先后也会变。没有这些情况的推送请求条数不变。按分区同步与按条件同步的实体用同一个次序；带条件的推送，条件只在第一次请求上，不管最后那次删除。自己实现远端适配器、按 `mergeChanges` 的调用次序写断言的，要跟着改。
- 同上，行为变化：关联的仓库推送失败、连带被挡下的仓库，`failed` 与 `originalCount` 现在是它自己待推的条数，以前是 0，`push()` 汇总的 `failed` 随之变大；没有待推变更的仓库不再算失败，也不再挡住排在它后面的仓库。
- 同上，行为变化：查出待推变更之后才写下的改动，统一留到下一次推送；以前各仓库分别查询，同一次推送里可能只带上其中一部分。
- 同上，仍有限制：子表被单独关掉了同步，或用 `includeRelated: false` 只推父表的，看不到子表还没推的挪动，挪走的记录仍会跟着旧父记录删掉。HTTP 接口缓存（`SyncType.QueryCache`）恢复联网后的重放不在这次修复里，仍是先删后写。
- 同上：唯一值换手推得完了：删掉旧记录后用它的名字新建、几条接力改名、两条经过临时名互换、旧记录的名字被新的父记录接手而子记录又要挪过去，以前有几种会停在 `23505`。
- 同上，仍有限制：唯一值的让出、用上与它们之间的牵连全在同一个本地事务里、又排不出先后的，远端报 `23505`，这次推送停下，不丢数据。两张表互相引用、一次推送超过一批的，以及新建写进远端但响应没收到、接着改名并把旧名字给了新父记录的，也可能这样：前一种把 `batchSize` 调大，后一种先拉取一次。看得出是哪一条占着时，报错写明是哪一条、哪个字段，先给其中一条换个值再推送即可；`code` 仍是 `23505`。
- 同上，仍有限制：新建已经写进远端、响应却没收到，接着在本机删掉它再推送，远端那条会留下，别的设备上多出来，`0.0.31` 也一样。
- 同上，仍有限制：同一张表里两条新记录互相引用时两条都被拒，本机都删掉；同一条记录别人也挪过，不论本机有没有拉取到，本机又挪了它并删掉它在远端所在的父记录，以及挪动写进远端但响应没收到、又撤销这次挪动并删掉目标父记录，这条记录仍会跟着没有。`0.0.31` 也一样。
- 同上，仍有限制：把一整个文件夹挪进别人已经删掉的文件夹，先拉取、后推送时，本机只补回这个文件夹，里面没改过的记录仍在远端、本机却没有。不要当成空文件夹删掉，换一个新库重新拉取就能看到。
- 同上，仍有限制：按分区同步的表，两台设备都删了同一条记录时，后推的那台这张表一直推不上去，本机的改动都留着；撤销这次删除就能继续推。远端是 PostgreSQL 18、外键是 `RESTRICT` 时，删掉下面还有子记录的父记录，推送每次都失败，17 及以下不会。`0.0.31` 也一样。
- `@aiao/rx-plugin-history`，仍有限制：一次推送里没有一条被接受时，重做历史不清空，接着重做的改动可能不再推送，或把远端拒绝过的值写回本机；再改一次那一条就恢复。`0.0.31` 也一样。
- `@aiao/rx-plugin-sync`，仍有限制：有表达式唯一索引或排他约束的表算不出一条记录占着什么值，旧父记录要最后才删时会多分几段，请求比需要的多。
- 同上，仍有限制：别的设备拉取按分区同步的记录换区、又删掉旧父记录时仍可能丢子记录，这次只修了推送这一侧。
- 同上，仍有限制：同一个库开着两个标签页、都在推送，其中一个分成几次请求、推到一半停下时，可能把另一个已经推好的几行退回中间的样子；本机以为都推完了，不会再推，要重新改一次这几行。
- 同上，升级之后：以前已经丢了的记录不会自动补回；内容多半还在本机的变更日志与远端的 `rx_change` 里。
- `@aiao/rx-plugin-sync`（修复本地数据出错）：主键是整数的实体，本机还没推送的改动现在照样参加冲突裁决。以前认不出来，拉到别人的变更时直接被盖掉，冲突数是 0；按分区同步时，行离开分区还可能连同没推送的改动一起删掉。后面这一种只修了一部分：收回分区或更换过滤条件而整批清理时，同一行既从快照、又从分区日志拉到过的，仍可能连同没推送的改动一起删掉。
- `@aiao/rx-plugin-sync`：销毁实例或断连时，还没结束的拉取与推送一律以 `AiaoRxError` 结束。以前响应回来后先碰到已断开的本机库，抛的是适配器自己的错误（例如 SQLite 的 `adapter_disconnected`）；它现在在 `cause` 里，靠它判断的代码要改读 `error.cause`。
- `@aiao/rx`、`@aiao/rx-plugin-sync`：认得 0.0.29 写下的身份摘要，原主人重新打得开自己的旧库；`0.0.30`、`0.0.31` 会拒绝原主人，要升级到下一版才解除。按身份算库名的应用还要自己改：先用新增的 `getLegacyAiaoRxIdentityDatabaseName` 找旧库，两个库都在时先推完新库再切回旧名字；「从此设备移除此账户数据」要把旧名字的库也列进去（[迁移文档](../website/docs/migration/persisted-identifiers.md)、[评审记录](reviews/rx/RV-01a2a75076f57e09bb6029db9d3f0db7-identity-digest-domain-renamed.md)）。
- `@aiao/rx`：恢复备份也认得 0.0.29 的身份摘要。声明了 `identity` 的应用，`0.0.30`、`0.0.31` 会以 `incompatible_archive`（`details.field` 为 `identity`）拒绝自己在 0.0.29 导出的归档；升级后原主人可以恢复，别的身份仍被拒。
- `@aiao/rx`、`@aiao/rx-plugin-sync`：自动生成的 `rx.context.clientId` 每次重新连接本地库都会换新，要用时现读，不要存下来；同一页面里清库后再连接，不用再刷新页面。应用自己指定的不会被改动，删库后要在重新连接之前换一个没用过的。重新连接（或刷新页面）之后，已经推上去但没收到回执的那一批会再推一次：重新连接后用 `sync()` 先拉后推，不要直接 `push()`。
- `@aiao/rx-plugin-sync`：推送进行中本地库重新连接过、自动生成的 `clientId` 已换新的，还没发出的部分停下，这次推送报错，消息含 `Push stopped: the client id changed after the local changes were read; push again.`。库还在时，没推完的变更留着，重新连接后用 `sync()` 接着推。应用自己指定 `clientId` 的不受影响。
- `@aiao/supabase-jwt`（只影响 JWKS 模式，HS256 共享密钥不变）：公钥缓存有了有效期（新增可选参数 `jwksMaxAgeMs`，默认 10 分钟，必须是正的有限数，否则创建时抛 `configuration`）。到期后的下一次校验先重新取公钥再验，同时到达的校验一起等；端点不应答时最多等 `timeoutMs`（默认 5 秒），在意延迟的把它调小。运行中的服务要一直能访问 JWKS 地址：取不到时最多沿用两个有效期，之后按不可用拒绝；以前取到一次就一直用。公布的公钥里有一把无法导入时跳过它，其余照常使用。
- `@aiao/error-reporting`：敏感键名改为按词识别（如 `refreshToken`、`DB_PASSWORD`），数据库报错里的 `(列)=(值)` 有一列敏感就整段替换，上报内容里被替换的部分会变多。
- `@aiao/rx-adapter-pglite`、`@aiao/rx-adapter-electron`：对 `@electric-sql/pglite` 的要求从 `^0.5.12`（Electron 的对等依赖从 `^0.5.8`）改为固定的 `0.5.12`；应用自己也装了 PGlite 的，要用同一个版本。
- `@aiao/rx-client-generator`：依赖的 `glob` 从 `^13.0.7` 升到 `^14.0.9`，带上上游的安全修复。运行它要 Node 20 或 22 以上，Node 18 不再支持；公开 API 不变，`entities` 的常用写法不变。
- `@aiao/rx` 与 SQLite 系适配器（wa-sqlite、sqlite-wasm、sqlite、sqliteai、electron、tauri、小程序）：仓库的读方法与写入后的变更回查不再拿写锁。electron、tauri，以及 wa-sqlite、sqlite-wasm 用默认的 IndexedDB 存储、各标签页各开一条连接时，对方正在写，读马上返回已提交的数据，以前要等对方提交，等不到就报忙。多个标签页经 SharedWorker 共用一条连接，或用 `OPFSCoopSyncVFS`（sqlite-wasm 的 `vfs: 'opfs'`）时，读仍要等对方的事务结束；sqlite、sqliteai 与小程序的读以前就不拿写锁，等不等照旧。`@aiao/rx-plugin-graph` 的邻居与路径查询也一样。读走新增的 `runInReadTransaction()`，不再经过适配器的 `transaction()`：靠覆写或监视 `transaction()` 观察读的代码要改看它；覆写仓库读方法、又在里面写库的，把写挪到 `transaction()`。自己发的只读 SQL 用新增的 `adapter.readQuery()`；`query()`、`rawQuery()` 与 `transaction()` 不看语句，仍按写处理（[US-008](stories/core/US-008-transaction-support.md)）。
- `@aiao/rx-adapter-electron`：SQLite 宿主的变更事件（`postChange`）改为事务提交之后才派发，回滚的事务不派发；以前事务写了一半就可能发出。读不再等写锁，把事件转发给其余窗口去重查的应用因此仍能读到新数据，不用改代码。事务进行中不再陆续收到事件，提交后一次收齐。
- `@aiao/rx-plugin-team`：带 `landing` 的 `pull()` 中途失败时，先落地已经导入的各页，再交回失败；以前这几页里的压缩合并不会落地，从失败结果的 `head` 或本机主干头接着拉也不再报出（[US-336](stories/collaboration/US-336-team-squash-merge-trunk-paging.md)）。所以失败的拉取也可能把当前分支切回主干，失败的结果不带 `landing`。`afterCommitId` 要给应用自己保存的「上一次成功落地的拉取的 `head`」，不要用本机主干头或失败结果的 `head`，否则会漏报已合并的分支。
- `@aiao/rx-plugin-working-tree`（修复）：提交时所在的分支删掉后，只要提交还在当前分支（或 `sourceBranchId`）的历史里，`createBranchFromCommit()` 就能照常建分支；以前抛「分叉点所在的分支 … 不在库里」。删掉之后又建过同名分支的，以前不报错、但建出的分支数据不对，现在读到的是那次提交的数据。升级前已经出错的库不用处理，直接再建即可；以前已经建出来、数据不对的分支不会自动改正，要删掉重建。有三种情况仍会拒绝：导入进来的变更被撤销过（重做之后就能建）、提交只经合并侧枝可达、它之后导入的提交改过加密列。
- `@aiao/supabase-sql`：`invitationsSql()` 多一个可选参数 `previewGate`，不给时生成的 SQL 不变。
- `@aiao/supabase-sql`（安全修复，要手动执行 SQL）：`auditArchiveSql()` 生成的合并只读投影收紧了权限判断。只升级包不够：执行过 `projection` 部分（`parts` 默认就含）的库，升级后要重新生成 SQL，作为一份新迁移执行；只补投影时用 `parts: ['projection']`。视图的列、类型与授权不变，直接替换旧视图。用 Admin 模板部署的库，重新执行 `pnpm nx run rx-collaboration:install`（改名之前的检出是 `admin-collaboration:install`）。
- `@aiao/rx-model` 与三个框架绑定包：`EntityList` 的 `dataSource` 新增服务端查询与分页（`remote`、`filterFields`、`flatFilter`、`refresh`、`error`，[US-551](stories/domain/US-551-entity-list-remote-source.md)）、按整行格式化和列对齐（`formatters` 的第二个参数、`align`，[US-552](stories/domain/US-552-entity-list-row-format.md)），都是可选的，不给时照旧。行为变化：换 `namespace` / `name` 时重新载入当前的 `initialFilter`，以前换了实体就没有初始条件；Angular 的 `EntityListComponent.pendingQueryValid` 改为只读。带 `remote` 时，不能再给列表非空的 `fixedQuery`（会抛错），固定范围写进自己的 `load`；列表也不提供排序与分组。
- `@aiao/rx-model` 与三个框架绑定包：`EntityList` 的 `dataSource.view` 改为可选，不给时行内没有查看入口。它返回 Promise 时，列表把 Promise 完成当作详情已关闭，用键盘打开的会把焦点放回原行；以前忽略返回值。打开后就完成的异步函数不要直接返回它的 Promise（如 `router.navigate()`），改成不返回值。自己直接调用 `source.view(id)` 的代码要先判断有没有，直接调用 `source.formatters[字段](值)` 的要补上整行作第二个参数。
- `@aiao/rx-model-angular` 的 `EntityListComponent` 与 `@aiao/rx-model-vue` 的 `EntityList`：去掉公开成员 `pendingErrorCount`，改用 `pendingHint`，它直接给出「确定」不可用的说明文字。
- 三个框架绑定包的 `EntityList`（修复）：不分组时行序号不再全部是 0；没有操作列的列表（如多对多选择）不再冻结最后一列；一条没填好的筛选条件只算一处，以前可能算成两处。`@aiao/rx-model-react`：拖动行重排后，保存期间表格不再闪回旧顺序。
- 三个框架绑定包的 `EntityList`（修复多存数据）：在详情里新建父记录时，加进来又移除的子记录，保存父记录后不再进库。以前移除只从列表里去掉，一对多的那条仍会存成父记录的子记录，多对多的仍会关联上。多对多移除的是已有记录时，只解除关联，记录本身不动。以前多存进去的不会自动清掉。
- `@aiao/rx-model`、`@aiao/rx-plugin-sync`、`@aiao/rx-plugin-team`（修复）：Angular 开发构建（不压缩）里，用到 `EntityList` 的页面，以及同步或团队插件与日期控件打进同一个包的页面，不再报 `_a` 已声明而白屏。包里的顶层名字不再改短，文件略大，应用自己压缩后不受影响。
- `@aiao/rx-model` 与三个框架绑定包（新增，都可选）：`QueryBuilder` 的 `flat`（只用「且」连接、不分组，同一字段的同一操作符只能用一次），控制器对应 `setFlat()`；字段可用 `operators` 限定操作符，用 `enumLabels` 给枚举值显示名。
- 三个框架绑定包：保存被唯一、CHECK 或区间排他约束拒绝时，提示显示在各个相关字段旁。只涉及一个能改的字段时聚焦它；一条约束涉及几个能改的字段（如联合唯一）、问题不止一条，或归不到能改的字段时，页签条下方出现错误摘要并获得焦点；保存期间切到关系页签的，只有一个字段出错也出摘要（[US-105](stories/framework/US-105-form-field-error-feedback.md)）。
- 三个框架绑定包：详情的错误摘要取代原来底部的错误区，`data-testid` 仍是 `entity-detail-errors`，`role` 从 `alert` 改为 `group`。停在表单上、只有单个字段出错时它不出现：重名这类保存被拒的提示改在字段旁显示，按 `entity-detail-errors` 或它的 `role="alert"` 找这类提示的测试要改。加载失败仍显示在这里。
- 三个框架绑定包：保存失败时用户已把焦点移到别处的，不抢焦点。出了摘要的，由 `role="status"` 的状态区播报摘要；只有单个字段出错、没有摘要的，由字段旁 `role="alert"` 的提示播报。
- 三个框架绑定包：离开字段就显示它的错误，不必等到提交；切到关系页签被校验挡住时，聚焦第一个出错字段。
- 三个框架绑定包：没通过解析的输入（如 JSON 框里没写完的内容）留在控件里，算未保存的输入，修正之前不能保存；以前会作废它，按上一个合法值保存。Angular 与 Vue 的文本控件改为逐键解析，`fieldChanged` / `field-changed` 与未保存输入的通知随之在打字时就发出，不再等失焦或回车。React 的数组与 JSON 控件打字时不再重排内容。长整数、二进制、数组、JSON 与键值控件的 `validationErrors` / `validation-errors` 也会在打字途中发出，没写完的 JSON 每按一个键发一次：收到就弹提示的宿主要去掉弹窗，离开字段或提交时表单自己会在字段旁显示错误。
- 三个框架绑定包：单独使用的 `EntityForm` 自己显示校验错误，不需要宿主把 `validationErrors` 传回 `fieldErrors`；仍然传回的会合并去重。提交失败时聚焦第一个出错字段。
- 三个框架绑定包：编辑保存只写用户改过的字段，别处改过的其他字段不再被打开表单时的旧值覆盖。保存被拒后取消、换记录或卸载，这张表单写进共享实例、又没有落库的值会还原。
- 三个框架绑定包：保存途中取消、换记录或卸载，之后才到的失败不影响界面，但照样上报；以前 Vue 与 Angular 在部分情形下不上报。
- `@aiao/rx-model-angular`：`EntityDetailComponent` 去掉公开成员 `formErrors`、`saveError`、`displayedFormErrors`，没有对应的替代成员。要自己展示错误的，改用 `/headless` 的详情控制器，读快照的 `issues` 与 `saveFailure`。
- `@aiao/rx-model`：保存失败的文案改为受控，不再拼数据库原文，也不再统一加「保存失败：」；只有分支不符和记录已被删除还带这个前缀。`formatEntitySaveError()` 的返回内容随之改变，它的元数据参数要传完整的 `EntityMetadata`（用 `getEntityMetadata(...)` 取）；判断错误种类改用新增的 `attributeEntitySaveFailure()`，不要匹配文案。
- `@aiao/rx-model` 的 `EntityDetailController`：归到字段的保存失败，改相关字段才清除，以前改任意字段都清；没有归到字段的仍是改任意字段即清。自己用详情控制器的，要给 `save()` 或 `saveEntityDetail()` 传新增的 `{ metadata: getEntityMetadata(实体) }`，约束失败才能归到字段；不传时都按表单级处理，只出现在摘要里。`close()` 也清除保存失败。保存期间切换语言或字段配置不再使这次保存作废。保存期间改过草稿、之后才失败的，相关字段仍是提交时的值、或没有归到字段时，会记进快照，以前一律不记。
- `@aiao/rx-model` 的 `EntityFormController`：字段变成只读或隐藏时，丢弃它没通过解析的输入，不再挡住提交。`reset` 事件多了 `reason`；新增 `visibleErrors`、`touchField()`、`requestFocus()` 等，见 [Headless 文档](../website/docs/entity-model/headless.md#何时显示字段错误)。
- `@aiao/rx-model` 的 `EntityFormController`：`setData()` 与 `setEntity()` 改为返回是否真的重置了，以前没有返回值。在 React 里写成 `useEffect(() => form.setData(data), [data])` 的，要给函数体加花括号，否则类型检查不通过，布尔返回值还会被当成清理函数。
- `@aiao/rx-model`：`EntityFormSnapshot` 多了必填的 `visibleErrors`，`EntityDetailSnapshot` 多了必填的 `saveFailure`、`issues`、`summaryVisible`；`EntityFormEvent` 多了 `visibilityChanged`、`focusRequested`、`submitRejected` 三种，`reset` 的 `reason` 是必填。自己构造这些对象的测试替身要补上，穷举事件类型的代码要补分支。
- `@aiao/rx-model`：新增 20 条文案（保存失败、平铺筛选、列表取数），`detail.uniqueFieldConflict` 的措辞也改了。自己提供翻译目录的应用要补上，没补的显示中文。自己实现 `ModelI18n` 的，`resolve()` 请一并返回命中目录的 `locale`，否则一句话里的多个字段名按中文连接。
- `@aiao/rx-model`：用 esbuild 分包的应用（如 Angular 生产构建），首屏从根入口只取文案等轻量符号时，不再带上 VTable 与表格编辑器；`0.0.31` 及之前会把整个包并进首屏。`/headless` 入口也只带用到的模块。产物改为每个源模块一个文件，`@aiao/utils`、`clsx`、`uuid` 不再打进产物，由包管理器按已有的依赖声明安装；公开导出与类型不变。不要引用 `dist/` 里的文件路径，它们不是公开入口。
- `@aiao/rx` 与 PGlite、SQLite 系适配器：唯一值换过手的改动，切换分支、合并、撤销重做、导入与恢复提交、拉取时都写得进去了。换手指改名后又用旧名新建一条、几条接力改名、两条互换取值。以前终态没有重复也会报唯一冲突，切不回分支、拉不下来，新设备进不来；`0.0.30`、`0.0.31` 都有这个问题。已经卡住的设备升级后再试一次就能恢复，不用清库，没推送的修改还在。互换时会在同一笔事务里先拆掉那一条唯一索引，写完按原定义重建，真有重复照样报错、整笔撤回。
- 同上，仍有限制：互换的那条唯一索引被复合外键引用、或是用表达式、生成列声明的，拆不了，抛新增的 `AiaoRxUniqueHandoverError`，消息写明表、索引和记录；先把其中一条改成临时值提交一次，再改成最终的值。`saveMany()` 只调整先后：改名后新建同名、接力改名能一次存下，同一批里互换、或删掉一条再用它的名字，仍抛 `AiaoRxUniqueViolationError`。
- 同上：切换分支时真有重复，直接抛 `AiaoRxUniqueViolationError`，带实体与字段；以前包在「switch branch … failed」的适配器错误里，按那个错误类判断的代码要改。
- `@aiao/rx` 与 PGlite、SQLite 系适配器（修复丢数据）：同一批改动里既把记录挪到别的父记录下面、又删掉原来的父记录，切换分支、合并（`squash`）、撤销重做、导入与恢复提交、拉取时，挪走的记录不再丢失。以前先删父记录：外键是 `CASCADE` 的（显式声明，或一对一的默认值）会把挪走的记录一起删掉，不报错；外键是 `RESTRICT` 的（必填多对一的默认值）在 PGlite 上报 `23001`，那条分支切不过去。没有挪走的记录照旧跟着父记录删除。`0.0.30`、`0.0.31` 都有这个问题。
- 同上，已经丢了的记录：升级不会自动补回，也没有恢复工具，但内容多半还在。切换分支、撤销重做、拉取时丢的，只是这台设备的业务表里少了一行，不会推送出去：本机写的，新建与修改仍在变更日志里（删掉那条分支会一起删掉日志）；已经推送过的或从远端拉来的，远端那一行还在，新设备重新拉取能拿到，本机不会自动重拉。`squash` 合并、导入与恢复提交时丢的，会多记一条删除，推送后远端和其他设备也会删；那条删除的 `inversePatch` 里有整行内容，外键还是原来的父记录。清空本机重新拉取之前，先把没推送的修改推上去。
- `@aiao/rx-plugin-sync`（修复丢数据）：父表和子表不在同一次请求里拉时，也不再丢挪走的子记录。包括 `pullRepository()`、带 `repositoryFilter` 的 `pull()`、按条件同步（`SyncType.Filter`）的子表，以及没有实现 `pullChangesBatch` 的远端适配器分页拉取。拉到的删除会连累本机的子记录时，同步插件把那个子表的变更补拉到这条删除为止，放进同一个事务；子记录还引用着别的父表时，那些父表也一起补拉。因此 `pullRepository()` 可能顺带写入没有点名的仓库，条数计在点名的仓库上。没有这种删除时，请求数不变。
- 同上：必填多对一（默认 `RESTRICT`）的子记录与父记录在别的设备上先后删掉时，本机是 PGlite 的，以前拉取报 `23001`，这个仓库从此拉不下来；现在先删子记录，拉得下来了。
- 同上，仍有限制：父表或子表按区同步，或者子表被单独关掉了同步时，还管不到，外键是 `CASCADE` 的，挪走的子记录仍会被父记录的删除级联带走。
- `@aiao/rx-plugin-working-tree`（修复丢数据）：拉取时远端删掉了父记录，本地外键跟着置空（`SET NULL`、`SET DEFAULT`）或一起删掉（`CASCADE`）的子记录，现在都进工作树。以前只记父记录的删除：`discard()` 之后父记录回来了，子记录的外键仍是空的，已提交、还没推送的子记录则整条不见，而 `status()` 报告没有改动；还没提交的子记录已经被删，工作树里却还留着它的新建。
- 同上，仍有限制：在别的分支上先拉到了父记录的删除、再切过来的，子记录照旧漏记。
- 同上，升级之后：以前漏记的不会补上，已经丢的也不会自动恢复；没推送的子记录，内容还在提交历史和本机的变更日志里。
- `@aiao/rx-plugin-working-tree`（修复本地数据出错）：提交之后拉取、再 `discard()`，现在退回提交时的样子。以前工作树条目里的旧值照抄远端日志，那是写下变更的那台设备当时的旧值：别的设备没拉到本机的改动就改了同一个字段时，放弃会写回一个本机从没提交过的旧值，随后还会推送出去。别的设备删掉又用同一个 id 重建的，以前记成新增：`discard()` 会把这条已提交的记录删掉，随后还会推送出去；先提交、再 `restore()` 到更早的提交，也会少这一行；两种都不报错。现在记成修改；本机没有、所以什么也没写到的修改与删除不再记。旧值改为在同一个事务里读本机这几行，拉取、`cleanupExpired()` 与合并都一样。拉来的内容会跟着切分支带到另一条分支，所以切过分支的库里，本机的行与远端日志里的旧值对不上时，改照当前分支自己的提交和工作树条目记。
- 同上，仍有限制：切过分支的库里，启用提交能力之前就有、之后没在当前分支提交过的字段，提交里查不到。这样的字段与远端日志对不上时，旧值仍照远端日志记，上面第一种情况在那里还会出现，和 `0.0.31` 一样。重建时换掉的只读字段，放弃之后退不回来：修改写不进只读列，而 `status()` 照样报告没有改动。
- 同上，仍有限制：切过分支的库，调用 `rebindRemoteBackend()` 之后会从头重拉，启用提交能力之前就有、之后没在当前分支提交过的记录，会在工作树里记成新增。这时 `discard()` 会把这些记录从本机删掉，下次推送还会把删除推到远端，都不报错；提交过的记录不受影响。`0.0.31` 也一样，那时从没切过分支的库也会这样，现在不会了。避免的办法：改绑之前，先把没提交的改动提交或放弃；改绑之后，先拉完、提交一次，再用 `discard()`。
- 同上，仍有限制：切过分支的库里，别人新建的记录，拉下来没提交就改了它，别人又把它删了，这时本机先推送、被拒、再拉取，工作树里会记下一条 HEAD 里没有的删除。`discard()` 会把别人删掉的这条记录加回本机，下次推送又在远端重新建出来，都不报错；直接提交则没有影响。`0.0.31` 也一样，那时从没切过分支的库也会这样，这一版已经修好。避免的办法：先拉取再推送，`sync()` 就是这个次序；或者推送之前先提交。
- 同上，升级之后：已经记下的条目不会改。旧值拿不准的修改先提交，不要放弃；本来就有、却被记成「新增」的，既不要提交也不要放弃，先推送没推的改动，再换一个新库重新拉取。
- `@aiao/rx-plugin-working-tree`：按上限拆分提交（`commit(message, { limit })`、`diff({ commitLimit })`）时，互换唯一值、互相引用的几条放进同一个提交，别的照旧拆；以前报「工作树存在循环引用或唯一键循环转让」，一条也提交不了。两种情况仍拒绝，一段都不写，消息写明是哪几条、怎么绕开：这一组自己就超过上限；一条记录既要接手被删父记录的唯一值，又要先从它下面挪走。用 `@aiao/rx-adapter-supabase` 推送的，互换唯一值服务端仍收不下，见下一条。
- Supabase 参考 SQL（要手动执行 SQL）：改名后或删掉后用旧名新建、接力改名的改动，推得上去了；以前整批报 `23505`，这批修改一直推不上去，`0.0.30`、`0.0.31` 都有这个问题。改的是 `docker/sql/04-rx-utils-functions.sql` 里的 `rx_mutations`、`rx_mutations_apply_groups`、`rx_mutations_replay_group` 三个函数体，签名、授权与表结构不变。在同一个事务里重新执行整份 04 与 `docker/sql/production/rx-change-grants.sql`，中间装回自己的覆盖（04 会把 `rx_caller_grants()`、`rx_caller_can_edit` 恢复成平台默认）。不重装也能用新版客户端，只是这类改动照旧整批报 `23505`，修改留在本地；重装之后再推一次就能上去。互换唯一值仍整批报 `23505`，先把其中一条改成临时值推送一次，再改成最终的值。
- `@aiao/rx`（只影响自己写本地适配器的）：新增 `orderUniqueWrites()`、`uniqueWriteFieldsOf()`、`writesUpdatesBeforeInserts()`，用来给重放的删除、插入与更新排先后：唯一值先让出、后接手，子记录先离开、父记录再删。自己写的适配器如果先执行全部删除，也有上面那个丢数据的问题，请改用它。
- `@aiao/rx-model-angular`、`@aiao/rx-model-react`、`@aiao/rx-model-vue`：同样改为每个源模块一个文件，首屏从根入口只取 `cn` 等轻量符号时，不再带上整个包与 VTable，不必为此改从 `/headless` 引用；`0.0.31` 及之前会带上。公开导出、类型与入口路径不变。Tailwind 只引入包里的 `tailwind.css` 的不用改；自己写 `@source` 扫描 `rx-model-angular/fesm2022/*.mjs` 的，要改成 `fesm2022/**/*.mjs`，否则会漏掉组件的样式。

比对基线时逐入口比导出名，不按 `git diff --numstat` 的行数判断：同一条导出在文件里换了位置也会报删除行，会误报破坏性变更。

## 包组合知识随发布更新（US-602）

投递范围由 `requirements/package-graph.json` 的 `release` 显式登记；当前为 **v0.0.31**，投递 73 个包。`SKILL.md` 的上限是 10240 字节（`SKILL_MAX_BYTES`），这一版用掉 9939 字节，再首发几个新包就会超出，要先压缩说明或调上限。工作区新增能力只属于 development，不能自动当作已发布能力。

1. bump 包版本后运行 `pnpm nx run @aiao/source:audit-package-graph --args=--update`，把生成物与 bump 一起提交。
2. 推 tag、完成 npm 发布并核对产物后，再把 `release` 切到新 tag、重新生成，单独评审该登记变更。生成检查不自动判断是否选了最新发布。
3. 删除仍在登记发布中的包时，先标 `retired: true` 保留投递边界；新登记已不含该包时，再删事实源条目。

生成物包括 `requirements/generated/package-knowledge.*` 与 `packages/rx/skills/aiao-rx/SKILL.md`；站点只读取提交的生成物。

## 桥接锚点定案

0.0.30 改名发布的锚点是 **v0.0.29**（schema 9 / codec 1）；已发布的 0.0.29 迁移以 v0.0.28 为锚点。
v0.0.29 及更早的 tag 只在改名前的旧仓库 aiao-io/rxdb，门禁对它们按 `scripts/check-migration-release-gate.mjs` 的 `PRE_HISTORY_RELEASES` 作答：
表里只有 v0.0.29，常量取自 npm 上的 0.0.29 产物，条目不再修改。0.0.30 之后的锚点一律是本仓库里迁移发布提交祖先链上的 tag，不得移动或重打。
桥接版本不得抬系统 schema 或 change codec，且必须是迁移发布提交的祖先（历史根之前的冻结锚点除外）。

下一次迁移发布仍以 **v0.0.30**（schema 10 / codec 1）为锚点。`v0.0.31` 是 `normal` 发布，不进入桥接链，不能充当 `bridge.tag`（同一脚本 `RELEASE_KINDS` 的注释）。
这一条靠清单的填写者遵守：两个 tag 上的常量相同，桥接钩子不看 tag 当时的发布种类；`normal` 候选抬了常量时，门禁报错里建议的 `bridge.tag` 取的是上一个已发布 tag，也不区分种类。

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

当前清单是 0.0.31 的 `normal`，不走桥接钩子。`v0.0.31` 已在 `main` 的历史里，门禁把这份清单当历史记录，不再拿源码常量与上一个 tag 比对；清单改成下一个版本之后恢复比对，对照的是 `v0.0.31`。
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
