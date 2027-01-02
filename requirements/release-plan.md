# 发布计划

> 本文只维护当前发布基线、下一次发布的前置与操作顺序。版本规则见 [versioning-policy](versioning-policy.md)，开发排期见 [roadmap](roadmap.md)。

## 现在的处境（一屏）

- 发布时间由 owner 决定。平时在发布标签上手动运行 `publish.yml`，由 GitHub Actions 用 npm trusted publishing 发布，`npm` 环境的审批人同意之后才开始（[US-607](stories/tooling/US-607-publish-from-github-actions.md)）；`pnpm run publish` 留给本地 Verdaccio、含新包的版本与紧急情况。流水线还没有真实发布过，第一次用之前先做[首次设置](../CONTRIBUTING.zh-CN.md#首次设置自动发布)。
- 本仓库（aiao-io/aiao）的提交历史从 `v0.0.30` 的根提交开始：仓库改名时把此前的提交压成了一个，旧提交与 `v0.0.24`～`v0.0.29` 标签只保留在改名前的旧仓库 [aiao-io/rxdb](https://github.com/aiao-io/rxdb)，CHANGELOG 也从 0.0.30 重新起头。
- `0.0.30` 是改名首发：全部 65 个包以现名发布，是系统 schema **9→10** 的迁移发布，codec 仍为 **1**。桥接锚点是以旧包名发布的 `@aiao/rxdb*@0.0.29`（schema 9 / codec 1），旧 bundle 策略 `force-update`，最低版本 `0.0.30`。
- `0.0.33` 是当前已发布基线，2026-12-29 发布，`v0.0.33` 已在 `main` 上。它是 `normal` 发布，系统 schema 10、codec 1，见 [CHANGELOG](../CHANGELOG.md#0033-2026-12-29)。
- `0.0.31` 也是 `normal` 发布，其中 8 个包首发，见[已发布：0.0.31](#已发布0031-新包首发)。
- `migration-release.json` 是待发布的 `0.1.0-rc.1` 的声明：`normal`，系统 schema 10、codec 1 与 `v0.0.33` 相同。出下一个候选版或正式版时，与包版本一起更新。
- 下一版是 `0.1.0`。先发候选版 `0.1.0-rc.1` 到 npm 的 `next`，走通自动发布（owner 2026-12-31 定）；正式版仍等 Admin 模板拆分做完，日期由 owner 确定，见[下一次发布](#下一次发布)。
- 当前清单检查通过只说明声明可读取，不说明下一次发布已就绪。开发、测试、合入不受发布时点阻塞。
- 手工发布前必须跑绿 `pnpm run release:preflight`（流水线分成几个任务跑同样的检查）；该入口会禁用 Nx 构建缓存重建全部发布包，并把全包校验结果绑定到待发布提交和产物，`pnpm run publish` 会先跑它；在替身 registry 上验收过拒绝路径、重建与真实发包（[US-603](stories/tooling/US-603-manual-release-preflight.md) AC#5）。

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

`0.1.0` 从 `v0.0.33` 起算。`0.0.33` 的发布范围与迁移步骤见 [CHANGELOG](../CHANGELOG.md#0033-2026-12-29) 和[迁移指南](../website/docs/migration/v1.md#0033)。待发布内容先合入 `main`，发布从 `main` 打 tag。

### 先发 0.1.0-rc.1

owner 2026-12-31 定：不等[模板拆分](../rx-admin-template/requirements/plans/standalone-repository-tasks.md)做完，先用 GitHub Actions 发一个候选版 `0.1.0-rc.1`，走通自动发布。正式的 `0.1.0` 仍等拆分做完，到时另出候选版，使用方按那一个验证。

- **装到的版本不变**：候选版只进 `next`，不带标签安装的仍是 `0.0.33`。README、网站与 Tauri 的 git 标签示例照旧写 `0.0.33`，发正式版时再改。
- **SQL 的发布号**：写 `0.1.0`，候选版到正式版之间不再变。
- **包组合知识**：候选版不登记，`package-graph.json` 的 `release` 只认正式标签，仍是 `v0.0.33`。

### 0.1.0：推送日志由服务端写（US-250）

[US-250](stories/adapter/US-250-server-written-change-log.md) 的阶段 A～C 随 `0.1.0` 发，已由 [#65](https://github.com/aiao-io/aiao/pull/65) 合入 `main`。阶段 D 的客户端改动不等（owner 2026-12-31 定），放在之后的版本，哪一版还没定。

发布说明已经写在 [CHANGELOG](../CHANGELOG.md) 的 `0.1.0` 一节，发布时按这几条核对：

- **次序**：建议先升参考 SQL，再上线 `0.1.0` 的 npm 包。`0.0.30`～`0.0.33` 的 SQL 先后不限，`0.1.0` 的客户端连它跟 `0.0.33` 一样同步；`0.0.29` 及更早的必须先升。协作包例外：先升库里的平台 SQL，再换包，否则安装会停下来。完整命令见[升级到 0.1.0](../website/docs/migration/supabase-server-change-log.md)。
- **服务端脚本先发，客户端那一半后发**：`0.1.0` 带这次的服务端脚本，不等 US-250 阶段 D（owner 2026-12-31 定）。`0.1.0` 的客户端不认版本标记，连到没升级的 SQL 照常同步；「连到旧 SQL 就拒绝」在之后的版本里发，那一版发布前各应用要先升好 SQL。
- **使用方先过**：0.1.0 是第一个按「所有使用方先升级并测试通过」发布的版本，见 [US-606](stories/tooling/US-606-downstream-verified-before-release.md)。
- **发布种类**：变的是远端的系统表；本机库的 `RX_SYSTEM_SCHEMA_VERSION` 与 `RX_CHANGE_CODEC_VERSION` 没有抬，单看这一条是 `normal`。
- **不再有的限制**：按区同步的表，要删的记录远端已经没有时，这张表后面的改动都推不上去：换上 `0.1.0` 的服务端脚本之后没有了，再推送一次就好。
- **要人留意的**：没有分区的表，每台设备升级后第一次拉取重新下载一遍，撤销记录清空一次，没推的修改留着；`0.0.31`～`0.1.0` 的客户端照常用，几处看得出不同，写在迁移页。

### 0.1.0：图绑定拆包

三个图 hook 从 `@aiao/rx-{angular,react,vue}` 搬进 `@aiao/rx-plugin-graph-{angular,react,vue}`，框架包不再要求安装 `@aiao/rx-plugin-graph`（[US-503](stories/plugin/US-503-graph-data.md) AC#7）。这是破坏性改动，换线步骤见[图绑定拆包](../website/docs/migration/graph-bindings-split.md)。

- **首发 3 个包**：`@aiao/rx-plugin-graph-angular`、`@aiao/rx-plugin-graph-react`、`@aiao/rx-plugin-graph-vue`。npm 只能给已有的包登记自动发布，`publish.yml` 遇到 npm 上没有的包会整批停下（[US-607](stories/tooling/US-607-publish-from-github-actions.md)）。所以第一个带上它们的候选版整批手工发，再给这 3 个包登记，之后的版本才能走流水线。
- **合并次序**：`0.1.0-rc.1` 用来走通流水线，没有带新包，已经发到 npm 的 `next`。合入这一项之后，下一个候选版就是上面说的「第一个带上它们的候选版」，要手工发；还想让下一个候选版走流水线，就先发它再合入。
- **使用方**：只为满足 peer 才装 `@aiao/rx-plugin-graph` 的，升级时可以卸掉。

## 包组合知识随发布更新（US-602）

投递范围由 `requirements/package-graph.json` 的 `release` 显式登记；当前为 **v0.0.33**，投递 73 个包。`SKILL.md` 的上限是 10240 字节（`SKILL_MAX_BYTES`），这一版用掉 9939 字节，再首发几个新包就会超出，要先压缩说明或调上限。工作区新增能力只属于 development，不能自动当作已发布能力。

1. bump 包版本后运行 `pnpm nx run @aiao/source:audit-package-graph --args=--update`，把生成物与 bump 一起提交。
2. 推 tag、完成 npm 发布并核对产物后，再把 `release` 切到新 tag、重新生成，单独评审该登记变更。生成检查不自动判断是否选了最新发布。
3. 删除仍在登记发布中的包时，先标 `retired: true` 保留投递边界；新登记已不含该包时，再删事实源条目。

生成物包括 `requirements/generated/package-knowledge.*` 与 `packages/rx/skills/aiao-rx/SKILL.md`；站点只读取提交的生成物。

## 桥接锚点定案

0.0.30 改名发布的锚点是 **v0.0.29**（schema 9 / codec 1）；已发布的 0.0.29 迁移以 v0.0.28 为锚点。
v0.0.29 及更早的 tag 只在改名前的旧仓库 aiao-io/rxdb，门禁对它们按 `scripts/check-migration-release-gate.mjs` 的 `PRE_HISTORY_RELEASES` 作答：
表里只有 v0.0.29，常量取自 npm 上的 0.0.29 产物，条目不再修改。0.0.30 之后的锚点一律是本仓库里迁移发布提交祖先链上的 tag，不得移动或重打。
桥接版本不得抬系统 schema 或 change codec，且必须是迁移发布提交的祖先（历史根之前的冻结锚点除外）。

下一次迁移发布仍以 **v0.0.30**（schema 10 / codec 1）为锚点。`v0.0.31` 至 `v0.0.33` 是 `normal` 发布，不进入桥接链，不能充当 `bridge.tag`（同一脚本 `RELEASE_KINDS` 的注释）。
这一条靠清单的填写者遵守：这几个 tag 上的常量相同，桥接钩子不看 tag 当时的发布种类；`normal` 候选抬了常量时，门禁报错里建议的 `bridge.tag` 取的是上一个已发布 tag，也不区分种类。

### 约束 12 修订：破坏性改动如实声明

桥接区间可以包含此前已合入的破坏性 API 变化，但 CHANGELOG 必须逐条声明并链接迁移页；“只用于桥接”不是省略 breaking 说明的理由。
硬不变量仍是桥接不抬系统版本常量。已发布条目留在 CHANGELOG（0.0.29 及更早留在旧仓库），当前执行清单只覆盖下一次发布。

## 执行顺序

1. owner 核对本次发布的版本与库存；迁移发布还要确定旧 bundle 策略与最低版本并验证隔离措施。
2. 更新包版本、`RX_VERSION`、lockfile、迁移清单和 CHANGELOG；重新生成包组合知识并提交最终待发布内容。
3. 在最终待发布提交上跑绿 `pnpm test-all`，完成受支持入口的消费者检查。之后源码、清单或产物变化都使旧证据失效，需要相应复验。
4. 出候选版 `v<版本>-rc.N`，发到 npm 的 `next`。aiao-io 里所有在维护的使用方都升级到候选版、CI 全绿，才往下走；有一个没过就不发（owner 2026-12-31 定）。候选版之后平台又改了代码，就再出一个，使用方重跑。
   用流水线发布时，先在本机检出标签，运行 `node scripts/release-downstream-gate.mjs --report`，流水线看到它通过才发；手工发布时 `release:preflight` 与 `publish` 会自己核对。不齐就停下，没有跳过的参数；还差谁可以随时用 `node scripts/release-downstream-gate.mjs` 看。具体步骤见 [CONTRIBUTING「使用方先升级并测试通过」](../CONTRIBUTING.zh-CN.md#使用方先升级并测试通过)，依据见 [US-606](stories/tooling/US-606-downstream-verified-before-release.md)。
5. 对最终待发布提交运行下方门禁。核对 tag、包版本、系统常量、发布清单和 tarball 的一致性，确认工作区干净。
6. 按 owner 选择的分支/tag 操作发布经核对的产物；从发布 tag 的干净检出完成发布，不从其他分支借构建产物。先推标签，再在标签上运行 `publish.yml`：先演练，再加 `-f dry-run=false` 正式发布，命令见 [CONTRIBUTING「正式发布入口」](../CONTRIBUTING.zh-CN.md#正式发布入口)。流水线与手工发布都会核对当前提交就是远端标签 `v<版本>` 指向的提交；流水线还要求它在 `main` 上。
7. registry 可读后逐包核对版本与产物，再按上一节切换发布登记。npm 的登记（手工发布时是网页验证）和传播延迟属于发布操作，不通过试探性 tag 解决。

```bash
pnpm nx run @aiao/source:migration-release-gate-test
pnpm nx run @aiao/source:migration-release-gate --args="--release-tag=v<版本>"
pnpm nx run @aiao/source:audit-package-graph
```

### 门禁 tag 钩子的状态

PR CI 对 `migration` 清单执行 `bridgeTagExists` / `bridgeTagIsInHistory` / `bridgeTagSupportsProtocol` / `bridgeTagVersionConstants`；
checkout 必须取 tag。`bridgeTagSupportsProtocol` 只检查必要文件存在，不独立证明迁移语义正确。
候选 normal/bridge 也会对比上一发布与源码常量，阻止把系统升级声明成普通发布。

当前清单是 `0.1.0-rc.1` 的 `normal`，不走桥接钩子。`v0.1.0-rc.1` 还没打，门禁拿源码常量与 `v0.0.33` 比对；打了标签之后，这份清单当历史记录，不再比对。候选标签不算已发布的版本，发 `0.1.0` 时仍与 `v0.0.33` 比对。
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
