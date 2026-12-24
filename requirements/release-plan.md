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

`requirements/api-baseline/` 只记录导出名的增删，看不出签名与行为变化，要按区间内的改动逐包复核。

已经知道要写进下一版发布说明的行为变化（随改动登记，不代表已经列全）：

- `@aiao/rx-adapter-pglite`：适配器自己的 `saveMany()` 遇到重复主键时抛主键冲突、整批回滚，不再改写已有的行；同一批里 id 重复也报错，以前以最后一条为准。与 SQLite 适配器一致。`entityManager.saveMany()` 不受影响（[US-105](stories/framework/US-105-form-field-error-feedback.md)）。
- PGlite 使用 IndexedDB 存储时，`save()` 与事务等写进持久存储才返回；空间不足写不进去时抛错误码 `DURABILITY_LOST`，这时写入已经提交，不要重做。切换分支、合并、撤销与重做遇到它也按已提交处理，错误照抛；合并时遇到它，不接着删源分支。用 `@aiao/rx` 新增的 `isDurabilityLostError(error)` 判断。空间腾出来之前读照常，写入不执行、抛 `STORAGE_NOT_WRITABLE`，腾出空间后重做。
- `@aiao/rx-plugin-storage`：遇到 `DURABILITY_LOST`（元数据已提交、没写进持久存储）时按已提交处理文件体，错误照抛。以前当成写入失败回滚：新上传的文件被删掉，覆盖上传换回旧内容，重命名把文件搬回原处，元数据却已经指向新的；删除则留下没有元数据的文件。一次重命名涉及的元数据改为在一笔事务里写。没有生效的操作不带这个错误码：提交之前连接、查库或开事务报了没落盘时，操作整个撤回，抛不带错误码的错误，原错误在 `cause` 里。`clear()` 遇到它会删完其余文件再抛出，`watch()` 也会收到这次改动。另外，文件重命名已经生效、只剩旧目标的备份删不掉时，不再撤回重命名，错误照抛，存储根里会留下 `.rx-storage-rollback-*` 文件；撤回做不成时保留备份，错误消息写明内容现在在哪：旧内容写不回去（覆盖上传、远程拉取、重命名）时是目标与备份的路径，复制式目录重命名以前会把备份一起删掉；移动式重命名的源移不回去，或复制式重命名的源补不齐、元数据改不回去时，是源的内容与旧目标备份的路径；`fetch()` 失败、临时文件又删不掉时，抛的仍是原来的错误。
- `@aiao/rx-plugin-sync` 配 PGlite 的 IndexedDB 存储：拉取或推送的一批已提交、只是没写进持久存储时，计数、游标与撤销边界按已提交结算，错误抛出（拉取抛带进度的 `AiaoRxPartialSyncError`）或列在结果的 `failures` 里。已知存储写不进去时，推送、首次推分支与 QueryCache 重放在发往远端之前就停下，报 `STORAGE_NOT_WRITABLE`。
- `@aiao/rx-plugin-sync`：QueryCache 重放离线编辑时，改为先推水位线、再修判负行的本地缓存；缓存没有提交就退回水位线，错误照抛，与以前一样下一轮重判。配 PGlite 的 IndexedDB 存储、这两笔里有一笔没写进持久存储时，`flushQueryCacheOutbox()` 不再抛出，计数与冲突照样交回，`failures` 里多一条 `entityId` 为 `null` 的 `DURABILITY_LOST`。缓存没有提交、水位线也退不回去时同样不抛出，那一条是带着两个错误的 `AggregateError`，本地缓存可能还是旧的。这两种情况水位线都已经推进，已经推上去的不要再推。
- `@aiao/rx-plugin-sync`：带条件的 `pushRepository()` 途中拉取改写了本地数据、随后又失败时，撤销历史照样清空，不会再撤销到合并之前。各后端都一样。
- `@aiao/rx-plugin-history` 配 PGlite 的 IndexedDB 存储：撤销之后再保存、这次保存没写进持久存储时，重做栈照样清空；库里的作废标记等能写入之后再补。
- `@aiao/rx-plugin-sync`：在分支上拉取时，两次读取之间提交的祖先分支变更不再漏掉。`0.0.30`、`0.0.31` 有这个问题，已经漏掉的变更升级后不会自动补回。在分支上拉到新变更时，请求数至多是 `2 × 分支数 - 1`，在 `main` 上不变。自定义远端适配器的 `pullChangesBatch` 如果按分支拆成几次请求，要自己补上几次读取之间的提交；同步的读请求要走主库（[评审记录](reviews/rx-plugin-sync/RV-01a2a71c4c817766920574732d952511-ancestor-pull-snapshot.md)）。
- `@aiao/rx`、`@aiao/rx-plugin-sync`：认得 0.0.29 写下的身份摘要，原主人重新打得开自己的旧库；`0.0.30`、`0.0.31` 会拒绝原主人，要升级到下一版才解除。按身份算库名的应用还要自己改：先用新增的 `getLegacyAiaoRxIdentityDatabaseName` 找旧库，两个库都在时先推完新库再切回旧名字；「从此设备移除此账户数据」要把旧名字的库也列进去（[迁移文档](../website/docs/migration/persisted-identifiers.md)、[评审记录](reviews/rx/RV-01a2a75076f57e09bb6029db9d3f0db7-identity-digest-domain-renamed.md)）。
- `@aiao/rx`、`@aiao/rx-plugin-sync`：自动生成的 `rx.context.clientId` 每次重新连接本地库都会换新，要用时现读，不要存下来；同一页面里清库后再连接，不用再刷新页面。应用自己指定的不会被改动，删库后要在重新连接之前换一个没用过的。重新连接（或刷新页面）之后，已经推上去但没收到回执的那一批会再推一次：重新连接后用 `sync()` 先拉后推，不要直接 `push()`。
- `@aiao/supabase-jwt`：公钥缓存有了有效期（新增可选参数 `jwksMaxAgeMs`，默认 10 分钟），到期后重新取。运行中的服务要一直能访问 JWKS 地址：取不到时最多沿用两个有效期，之后按不可用拒绝；以前取到一次就一直用。公布的公钥里有一把无法导入时跳过它，其余照常使用。
- `@aiao/error-reporting`：敏感键名改为按词识别（如 `refreshToken`、`DB_PASSWORD`），数据库报错里的 `(列)=(值)` 有一列敏感就整段替换，上报内容里被替换的部分会变多。
- `@aiao/rx-adapter-pglite`、`@aiao/rx-adapter-electron`：对 `@electric-sql/pglite` 的要求从 `^0.5.12`（Electron 的对等依赖从 `^0.5.8`）改为固定的 `0.5.12`；应用自己也装了 PGlite 的，要用同一个版本。
- `@aiao/rx-plugin-team`：带 `landing` 的 `pull()` 改为拉取结束时落地一次，以前每导入一页就可能切回主干，下载期间保存的修改会落到主干上（[US-336](stories/collaboration/US-336-team-squash-merge-trunk-paging.md)）。`afterCommitId` 要给应用自己保存的「上一次成功落地的拉取的 `head`」，不要用本机主干头或失败结果的 `head`，否则会漏报已合并的分支。
- `@aiao/supabase-sql`：`invitationsSql()` 多一个可选参数 `previewGate`，不给时生成的 SQL 不变。
- `@aiao/rx-model` 与三个框架绑定包：`EntityList` 的 `dataSource` 新增服务端查询与分页（`remote`、`filterFields`、`flatFilter`、`refresh`、`error`，[US-551](stories/domain/US-551-entity-list-remote-source.md)）、按整行格式化和列对齐（`formatters` 的第二个参数、`align`，[US-552](stories/domain/US-552-entity-list-row-format.md)），都是可选的，不给时照旧。行为变化：换 `namespace` / `name` 时重新载入当前的 `initialFilter`，以前换了实体就没有初始条件；Angular 的 `EntityListComponent.pendingQueryValid` 改为只读。
- 三个框架绑定包：保存被唯一、CHECK 或区间排他约束拒绝时，提示显示在相关字段旁并聚焦它；问题不止一条，或归不到能改的字段时，页签条下方出现错误摘要并获得焦点；保存期间切到关系页签的，只有一个字段出错也出摘要。摘要取代原来底部的错误区，`data-testid` 仍是 `entity-detail-errors`，但停在表单上、只有单个字段出错时不再出现；按它找校验错误的测试要改（[US-105](stories/framework/US-105-form-field-error-feedback.md)）。
- 三个框架绑定包：保存失败时用户已把焦点移到别处的，不抢焦点，由 `role="status"` 的状态区播报。
- 三个框架绑定包：离开字段就显示它的错误，不必等到提交；切到关系页签被校验挡住时，聚焦第一个出错字段。
- 三个框架绑定包：没通过解析的输入（如 JSON 框里没写完的内容）留在控件里，算未保存的输入，修正之前不能保存；以前会作废它，按上一个合法值保存。Angular 与 Vue 的文本控件改为逐键解析，`fieldChanged` / `field-changed` 与未保存输入的通知随之在打字时就发出，不再等失焦或回车。React 的数组与 JSON 控件打字时不再重排内容。
- 三个框架绑定包：单独使用的 `EntityForm` 自己显示校验错误，不需要宿主把 `validationErrors` 传回 `fieldErrors`；仍然传回的会合并去重。提交失败时聚焦第一个出错字段。
- 三个框架绑定包：编辑保存只写用户改过的字段，别处改过的其他字段不再被打开表单时的旧值覆盖。保存被拒后取消、换记录或卸载，这张表单写进共享实例、又没有落库的值会还原。
- 三个框架绑定包：保存途中取消、换记录或卸载，之后才到的失败不影响界面，但照样上报；以前 Vue 与 Angular 在部分情形下不上报。
- `@aiao/rx-model-angular`：`EntityDetailComponent` 去掉公开成员 `formErrors`、`saveError`、`displayedFormErrors`，没有对应的替代成员。要自己展示错误的，改用 `/headless` 的详情控制器，读快照的 `issues` 与 `saveFailure`。
- `@aiao/rx-model`：保存失败的文案改为受控，不再拼数据库原文，也不再统一加「保存失败：」；只有分支不符和记录已被删除还带这个前缀。`formatEntitySaveError()` 的返回内容随之改变，它的元数据参数要传完整的 `EntityMetadata`（用 `getEntityMetadata(...)` 取）；判断错误种类改用新增的 `attributeEntitySaveFailure()`，不要匹配文案。
- `@aiao/rx-model` 的 `EntityDetailController`：归到字段的保存失败，改相关字段才清除，以前改任意字段都清；没有归到字段的仍是改任意字段即清。`close()` 也清除保存失败。保存期间切换语言或字段配置不再使这次保存作废。保存期间改过草稿、之后才失败的，相关字段仍是提交时的值、或没有归到字段时，会记进快照，以前一律不记。
- `@aiao/rx-model` 的 `EntityFormController`：字段变成只读或隐藏时，丢弃它没通过解析的输入，不再挡住提交。`reset` 事件多了 `reason`；新增 `visibleErrors`、`touchField()`、`requestFocus()` 等，见 [Headless 文档](../website/docs/entity-model/headless.md#何时显示字段错误)。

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
