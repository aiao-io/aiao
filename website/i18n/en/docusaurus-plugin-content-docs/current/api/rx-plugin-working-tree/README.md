# rx-plugin-working-tree

AiaoRX 本地工作树与提交历史插件：把「未提交的改动」与「提交历史」作为一等概念加进 `@aiao/rx`。

未装本包的库**零成本**——十一张系统表、写捕获、提交图编解码全部随包走，核心侧只留下装卸口与两道转交门。

## 能力范围

- 写捕获：用户编辑落进工作树而不是直接改主数据，库自己的簿记写入不被捕获
- `status()` / `diff()`：读当前分支的未提交摘要与逐条改动
- `commit()`：把工作树里的**全部**未提交单元提交成一次快照；CAS 落败走返回值而非异常
- `discard()`：把工作树整体退回 HEAD，业务表逐行一起退回；工作树干净时一条写语句都不发
- `listCommits()`：读当前分支的可达提交历史，子先于父（合并提交带进来的侧枝也在里面）
- `restore()` / `restoreSession()`：把业务表恢复成一个可达历史提交的数据，与 HEAD 的差异作为**新的未提交变更**写进工作树；不移动 HEAD、不删历史，沿第一父链撤销，五个被拒成因走返回值（只在合并侧枝上的提交是 `side_branch_target`）
- `importCommits()` / `exportCommits()`：与服务端交换提交。导入把一段远端提交原样写进当前分支（id、父链、作者、消息、时间、内容指纹都不变），
  第一父链上新到的提交依次叠到业务表上、分支头快进到最后一个，支持多父的合并提交，工作树保持 clean，被拒的十种成因走返回值；
  导出列出某个提交之后的提交，交出同一种交换记录（父先于子、落库形态、带指纹）供上传
- `switchBranch()` 的两道可选前置（`requireClean` / `expectedActivationRevision`）；挂在 `@aiao/rx-plugin-history` 的 `db.versionManager` 上，被拒**走异常**
- `checkouts`：检出位。只读检出位不切换分支、不动工作树，把另一条分支或当前分支上一个可达提交的完整数据建成一份只读快照，
  用第二个只读实例浏览；快照库由插件选项 `worktrees.adapter` 给出，与主库同一种后端、各用各的库名（PGlite 与 SQLite 系六个后端）。
  可写检出位（`add()` / `mount()` / `mountMain()` / `release()` / `remove()` / `rename()`）是同一个库里的一套影子表，主实例挂上它读写、提交、
  切分支、合并，主检出位一处不动；一条分支只能被一个检出位持有，挂在可写检出位上的实例不同步

## 用之前要知道的六件事

完整版见文档站的[插件页](https://docs.aiao.io/docs/plugins/rx-plugin-working-tree)，这里是压缩版：

1. **提交能力是数据库级的显式开关**——`enable()` 一次，整个库的所有实体、所有分支都按工作树语义运行。启用会留下一行能力水位，**没装本包的客户端从此拒绝连接这个库**；v1 没有 `disable()`。
2. **工作树 ≠ 草稿缓存。** 工作树装的是「已经写进数据库、还没提交成快照」的变更，参与事务、被查询读到；草稿缓存（`@aiao/rx-plugin-workspace`）装的是「还没保存」的编辑器 buffer，根本没进主库。两层不能合并，本包因此也不占用 `Workspace*` 前缀。
3. **`restore()` 不是 checkout。** 它把业务表恢复成历史提交的数据，与 HEAD 的差异作为新的未提交变更：HEAD 不动、历史不删、工作树变脏，下一步是 `commit()`（新 HEAD 的数据就是那份数据）或 `discard()`（业务表退回 HEAD）。v1 没有 detached HEAD、没有 `checkout()`。
4. **历史会原样保留敏感旧值。** 写进过某次提交的字段永久留在那次提交的 `ChangeSet` 里，之后改掉、清空、删行都不会动到它；v1 没有任何公开 API 能把它从历史里抠掉。**不要把不该留痕的东西写进启用了提交能力的库。**
5. **加密边界**：加密字段在提交、工作树与恢复会话里仍以 versioned envelope 落盘，持久化路径不先解密再写明文，错误与摘要也不带明文。但加密保护的是**落盘的字节**——它不消解第 4 条，第 4 条也不能替代它。
6. **不改写历史**：没有 amend / rebase / squash，没有「修改提交信息」，也没有 auto-baseline。提交图损坏时守卫只置 `corrupted_read_only` 并留诊断，**不动 HEAD、不删记录**。

另外一条常被漏掉的：**远端同步拉下来的变更和用户的编辑一样进工作树**，在 `status().byOrigin` 里计为 `origin = 'remote_sync'`、**不豁免**，会让 `clean` 变成 `false`，并被下一次 `commit()` 一并提交（提交者是这次 `commit()` 的 `authorId`，v1 不伪造远端作者）。「同步之后工作树突然脏了」是正常行为。

**导入远端提交（`importCommits()`）有三条边界**：快进只沿第一父链判定（服务端要以本机当前头为第一父建合并提交；头落在合并另一侧的设备从两条线的分叉点 `createBranchFromCommit()` 另起一条分支、切过去再导入）；叠业务表之前逐个单元核对前像（插入时这一行不在、修改与删除时这一行在且 `inversePatch` 覆盖的跟踪业务列与当前值相等），对不上即零写入的 `precondition_mismatch`——服务端的增量不是相对本机这份数据算的时，两台设备不会静默分叉；导入开着触发器写、进变更日志，所以**不能与通用实体同步同时用在同一批实体上**——走 changelog 推送的实体直接被拒（`unsupported_entity` / `synced`）；加密列的信封绑在写下它的那个库的密钥环身份上，另一台设备解不开、整笔回滚。服务端校验批次、复算指纹用 `./exchange` 子路径（见下文「服务端」）；别的语言照文档站插件页「内容指纹的规范化规则」复算。

**`discard()` / `restore()` 会改业务表。** 两者都在同一个事务里把业务表对齐成「HEAD + 工作树条目」：回写是一次普通的本地写入，进变更日志——切分支、同步推送与撤销栈都看得见它（撤销一次丢弃就是把草稿取回来），远端同步来的条目被丢弃时，退回的值同样会推上远端；回写本身不会再被捕获成工作树单元。`remoteId` 与审计时间不跟着回写，`createdBy` / `updatedBy` 在 UPDATE 回写上写不回去。0.0.28 及更早版本只改工作树、不改业务表，升级说明见[迁移指南](https://docs.aiao.io/docs/migration/working-tree-discard-restore)。

不进版本控制的只有四类：`SyncType.QueryCache` 的实体、实体行上的 `remoteId` 与审计时间、插件登记的派生索引列、关闭变更日志（`@Entity({ log: false })`）的实体（如 storage 插件的文件元数据）。它们的变化不进 `status()` / `diff()` / `commit()`，`restore()` 也不会带回。

## 能力边界：绕过 adapter 的写入拦不住

写捕获只覆盖**经 adapter 的写路径与 adapter 公开的批量写方法**。直接打开同一个 SQLite 文件、另起一个 PGlite 实例、DevTools 里手写 SQL——这些**拦不住，v1 也不承诺拦得住**，而且它们不进工作树、不进历史、`status()` 看不见。

因此启用了提交能力的数据库有一条硬约束：**业务表只能经 AiaoRX 写入**。写在这里不是免责声明的注脚——不假装拦得住比拦不住更重要：一道号称拦得住却拦不住的门禁，会让人把「没报错」当成「没被绕过」。

## 使用方式

```ts
import { AiaoRx } from '@aiao/rx';
import { aiaoRxPluginWorkingTree } from '@aiao/rx-plugin-working-tree';

const db = new AiaoRx(config);
db.use(aiaoRxPluginWorkingTree); // ← 必须在 connect() 之前
await db.connect('sqlite-wasm');

await db.workingTree.enable(); // 既有库上是一次迁移，新库上是一次幂等确认

const status = await db.workingTree.status();
const result = await db.workingTree.commit('保存', {
  expectedBranch: {
    branchId: status.branchId,
    activationRevision: status.activationRevision
  },
  expectedHeadRevision: status.headRevision,
  expectedWorkingTreeRevision: status.workingTreeRevision,
  authorId: 'alice',
  operationId: crypto.randomUUID()
});
if (!result.ok) {
  // 别人先提交了：conflict 里带着新的 revision，重读 status 后重试即可
  console.warn(result.conflict);
}
```

**`use()` 必须排在 `connect()` 之前。** 本插件声明 `system`（`AiaoRxSystemContribution`），
宿主要在建表之前读走它的实体、初始行与迁移；`connect()` 之后再 `use()` 已经赶不上建表，
核心会当场抛错而不是静默跳过。

`switchBranch()` 的那两道前置不在本包的入口上：`db.versionManager` 由
[`@aiao/rx-plugin-history`](/api/rx-plugin-history/README.md) 在连接纪元内挂载，core 不自动创建它。
只用工作树与提交不需要它；要用 `switchBranch()` 就把它一起 `use()` 上，否则 `db.versionManager`
是 `undefined`——core 不做 fallback 兜底。

```ts
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';

db.use(aiaoRxPluginWorkingTree);
db.use(aiaoRxPluginHistory);
```

`db.workingTree` 是**非可选**成员，由 `declare module '@aiao/rx'` 增广而来：装了本包才存在这个入口，
没装时 `db.workingTree` 是编译错误，而不是运行期的 `undefined`。能力未启用时它照样在，
但每个方法以 `commit_capability_disabled` 拒绝。

## 服务端：`@aiao/rx-plugin-working-tree/exchange`

`importCommits()` / `exportCommits()` 交换的记录要经过服务端：它按平台规则校验上传批次的形状、复算内容指纹核对、给自己合成的合并提交算指纹。
JavaScript / TypeScript 的服务端（Node、Supabase Edge Function 里的 Deno）用 `./exchange` 子路径，拿到的就是导入命令自己用的那几个函数，
不必照文档另写一份、迟早分岔。它只加载三个纯模块，**不加载**实体类、插件类与捕获运行时，运行时只依赖 peer `@aiao/rx`；
主入口是插件本身，服务端不要导入它。

```ts
import {
  checkCommitExchangeBatch,
  computeCommitExchangeRecordFingerprint,
  parseCommitExchangeRecord
} from '@aiao/rx-plugin-working-tree/exchange';

function acceptUpload(body: { readonly commits: readonly unknown[] }) {
  const commits = body.commits.map(json => parseCommitExchangeRecord(json)); // createdAt：ISO 串 → Date
  const finding = checkCommitExchangeBatch(commits); // 与 importCommits() 的 invalid_batch 同一个判定
  if (finding) return { status: 422, body: finding };
  const forged = commits.find(commit => computeCommitExchangeRecordFingerprint(commit) !== commit.contentFingerprint);
  if (forged) return { status: 422, body: { problem: 'fingerprint_mismatch', commitId: forged.commitId } };
  return { status: 200, commits };
}
```

- 指纹：`computeCommitExchangeRecordFingerprint(record)`（按交换记录算，`authorId` 进 `author` 那一格、消息原样不 trim）、
  `computeChangeUnitFingerprint(unit)`、`computeCommitContentFingerprint(input)`；
- 批次形状：`checkCommitExchangeBatch(commits)`，交出第一处毛病 `{ problem, commitId }`，合格时为 `undefined`；只判形状，指纹要自己复算核对；
- JSON：`parseCommitExchangeRecord(json)` / `serializeCommitExchangeRecord(record)`，`createdAt` 在 JSON 里是 `toISOString()` 的串。
  解析严格：缺字段、多字段、类型或取值不对、`createdAt` 换了写法、补丁里有 JSON 表示不了的值（含嵌套超过 1000 层），都抛 `CommitExchangeJsonError`（`problem` / `path` / `commitId`），不修正；
- 类型：`CommitExchangeRecord`、`CommitExchangeRecordJson`、`CommitChangeUnitContent` 等交换格式的全部类型。

完整说明（严格解析的理由、合成合并提交的写法）见文档站插件页「导入与导出远端提交」的「服务端：`./exchange` 子路径」。

## 未认领能力守卫

`enable()` 过的库会在 `rx_migration` 里留下一行能力水位（`__rx_capability__:workingTree:1:@aiao/rx-plugin-working-tree`）。
**没装本包的客户端再打开这个库时，核心拒绝连接**并把该装的包名原样报出来：

```
这个数据库启用了当前进程未认领的 AiaoRX 能力，缺少对应插件时写入不受该能力管辖，因此拒绝连接：
  - workingTree v1 —— 安装 @aiao/rx-plugin-working-tree
```

这道守卫是本包从核心抽出来之后的核心收益：它接替了原先靠抬升 `RX_SYSTEM_SCHEMA_VERSION`
来锁旧客户端的做法，且**对第三方插件同样有效**——包名是插件自己写进水位行的，核心不需要认识它。

## 系统表

十一张，顺序即建表顺序：

`CommitCapabilityState`、`WorkingTreeActivationState`、`Commit`、`CommitChangeSet`、`CommitBranchRef`、
`WorkingTreeState`、`WorkingTreeEntry`、`WorkingTreeRestoreSession`、`WorkingTreeMaterializationStage`、
`WorkingTreeMaterializationPage`、`Worktree`（检出位登记表，只读与可写共用）。

它们经 `registerSystemEntities()` 进入核心的系统表身份集，因此 `isSystemEntity()` 认得它们——
`@aiao/rx-adapter-http` 等跨包消费者不会把它们当接入方数据推上远端。

## 框架绑定

- Angular —— [`@aiao/rx-plugin-working-tree-angular`](/api/rx-plugin-working-tree-angular/README.md)
- React —— [`@aiao/rx-plugin-working-tree-react`](/api/rx-plugin-working-tree-react/README.md)
- Vue —— [`@aiao/rx-plugin-working-tree-vue`](/api/rx-plugin-working-tree-vue/README.md)

三端 `useWorkingTree()` 与只读检出位的 `useWorktrees()` 同名同语义，只是状态容器形态不同（`Signal` / 渲染快照 / `ComputedRef`）。

## 一致性套件

`@aiao/rx-plugin-working-tree/testing` 导出跨后端一致性套件（capture + commit + worktree），
六个适配器包（electron / sqlite / sqlite-wasm / pglite / sqliteai / wa-sqlite）各引三条。

## 开发命令

```bash
pnpm  nx run rx-plugin-working-tree:typecheck
pnpm  nx run rx-plugin-working-tree:lint --max-warnings=0
pnpm  nx test rx-plugin-working-tree
pnpm  nx run rx-plugin-working-tree:build
```

## License

[MIT](https://github.com/aiao-io/aiao/blob/main/LICENSE)

## Classes

| Class                                                                                                                 | Description                                                             |
| --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| [AiaoRxPluginWorkingTree](/api/rx-plugin-working-tree/classes/AiaoRxPluginWorkingTree.md)                             | 把工作树与提交历史装到单个 AiaoRx 实例上的插件生命周期对象。            |
| [BranchNotMaterializedError](/api/rx-plugin-working-tree/classes/BranchNotMaterializedError.md)                       | 物化依据不足，整次尝试以 `branch_not_materialized` 全量回滚（FR-044）。 |
| [ColdReplayMismatchError](/api/rx-plugin-working-tree/classes/ColdReplayMismatchError.md)                             | 冷重放不变量被破坏。                                                    |
| [CommitEncryptedAtRestError](/api/rx-plugin-working-tree/classes/CommitEncryptedAtRestError.md)                       | 一个加密列的值没有以落库形态进入 commit（FR-038）。                     |
| [CommitValidationError](/api/rx-plugin-working-tree/classes/CommitValidationError.md)                                 | 入参没过校验；**在任何读写之前**抛出。                                  |
| [MixedVersionedCacheTransactionError](/api/rx-plugin-working-tree/classes/MixedVersionedCacheTransactionError.md)     | QueryCache 实体与其余实体混进了同一个事务单元                           |
| [StaleActiveBranchError](/api/rx-plugin-working-tree/classes/StaleActiveBranchError.md)                               | 调用方手里的 active branch token 已经过期                               |
| [UnknownWorkingTreePatchEntityError](/api/rx-plugin-working-tree/classes/UnknownWorkingTreePatchEntityError.md)       | 目标实体未在本进程注册时，编码端抛出的错误。                            |
| [WorkingTreeCapabilityDisabledError](/api/rx-plugin-working-tree/classes/WorkingTreeCapabilityDisabledError.md)       | 在未启用提交能力的数据库上调用了受管成员。                              |
| [WorkingTreeCaptureRuntime](/api/rx-plugin-working-tree/classes/WorkingTreeCaptureRuntime.md)                         | 捕获运行时                                                              |
| [WorkingTreeDirtyError](/api/rx-plugin-working-tree/classes/WorkingTreeDirtyError.md)                                 | 工作树非空导致切换被拒（FR-017）。                                      |
| [WorkingTreeEntryCountMismatchError](/api/rx-plugin-working-tree/classes/WorkingTreeEntryCountMismatchError.md)       | 冗余列与实际条目行数对不上。                                            |
| [WorkingTreeManager](/api/rx-plugin-working-tree/classes/WorkingTreeManager.md)                                       | 工作树与提交历史的入口（契约见 contracts/core-api.md §1）。             |
| [WorkingTreeRecordBaselineChangedError](/api/rx-plugin-working-tree/classes/WorkingTreeRecordBaselineChangedError.md) | 写入带的记录基线之后，库里的记录已被改过（或已被删除）                  |
| [WorkingTreeReplayCorruptionError](/api/rx-plugin-working-tree/classes/WorkingTreeReplayCorruptionError.md)           | 工作树单元违反了折叠不变量                                              |
| [WorkingTreeWriteRejectedError](/api/rx-plugin-working-tree/classes/WorkingTreeWriteRejectedError.md)                 | 一次被门禁拒下的写                                                      |
| [Worktree](/api/rx-plugin-working-tree/classes/Worktree.md)                                                           | 检出位的登记行。                                                        |
| [WorktreeManager](/api/rx-plugin-working-tree/classes/WorktreeManager.md)                                             | 检出位的入口：`rx.workingTree.checkouts`。                              |
| [WorktreeUnavailableError](/api/rx-plugin-working-tree/classes/WorktreeUnavailableError.md)                           | 检出位打不开，或改不了名。                                              |

## Interfaces

| Interface                                                                                                          | Description                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [ActiveBranchToken](/api/rx-plugin-working-tree/interfaces/ActiveBranchToken.md)                                   | 调用方在**读取 / 实例化实体时**捕获的 active 分支身份（FR-020）                                                                                                                                                                             |
| [AiaoRxPluginWorkingTreeOptions](/api/rx-plugin-working-tree/interfaces/AiaoRxPluginWorkingTreeOptions.md)         | [aiaoRxPluginWorkingTree](/api/rx-plugin-working-tree/variables/aiaoRxPluginWorkingTree.md) 的选项。                                                                                                                                        |
| [BulkWriteGateRequest](/api/rx-plugin-working-tree/interfaces/BulkWriteGateRequest.md)                             | 一次批量写的判定输入                                                                                                                                                                                                                        |
| [CapturedWrite](/api/rx-plugin-working-tree/interfaces/CapturedWrite.md)                                           | 一次被捕获的写                                                                                                                                                                                                                              |
| [ChangeCaptureSource](/api/rx-plugin-working-tree/interfaces/ChangeCaptureSource.md)                               | 捕获需要的 `rx_change` 列                                                                                                                                                                                                                   |
| [ColdReplayIdentity](/api/rx-plugin-working-tree/interfaces/ColdReplayIdentity.md)                                 | 一行业务数据的身份，与工作树单元的唯一索引除 `branchId` 外的部分一致。                                                                                                                                                                      |
| [ColdReplayInvariantInput](/api/rx-plugin-working-tree/interfaces/ColdReplayInvariantInput.md)                     | [assertColdReplayInvariant](/api/rx-plugin-working-tree/functions/assertColdReplayInvariant.md) 的入参。                                                                                                                                    |
| [ColdReplayRow](/api/rx-plugin-working-tree/interfaces/ColdReplayRow.md)                                           | 一行业务数据：身份 + 全部列值。                                                                                                                                                                                                             |
| [CommitCapabilityInfo](/api/rx-plugin-working-tree/interfaces/CommitCapabilityInfo.md)                             | 库里那一行能力状态的只读视图。                                                                                                                                                                                                              |
| [CommitCapabilityVersions](/api/rx-plugin-working-tree/interfaces/CommitCapabilityVersions.md)                     | 本进程支持的三个能力版本号。                                                                                                                                                                                                                |
| [CommitChangeSetPage](/api/rx-plugin-working-tree/interfaces/CommitChangeSetPage.md)                               | commitChanges 返回的一页：一个 commit 的全部变更单元，按写入顺序。                                                                                                                                                                          |
| [CommitChangeUnitContent](/api/rx-plugin-working-tree/interfaces/CommitChangeUnitContent.md)                       | 进摘要的那部分单元内容——恰好是 `CommitChangeSet` 持久化的九列。                                                                                                                                                                             |
| [CommitConflict](/api/rx-plugin-working-tree/interfaces/CommitConflict.md)                                         | 一次被拒的提交 / 丢弃给出的类型化诊断（contracts/core-api.md §4.1）。                                                                                                                                                                       |
| [CommitExchangeRecord](/api/rx-plugin-working-tree/interfaces/CommitExchangeRecord.md)                             | 一个提交的交换记录：导入的入参、导出的产物（US-319）。                                                                                                                                                                                      |
| [CommitExportOptions](/api/rx-plugin-working-tree/interfaces/CommitExportOptions.md)                               | 一次 `exportCommits()` 的入参。                                                                                                                                                                                                             |
| [CommitExportPage](/api/rx-plugin-working-tree/interfaces/CommitExportPage.md)                                     | 一次 `exportCommits()` 的结果。                                                                                                                                                                                                             |
| [CommitLogEntry](/api/rx-plugin-working-tree/interfaces/CommitLogEntry.md)                                         | 历史里的一个提交节点。                                                                                                                                                                                                                      |
| [CommitLogOptions](/api/rx-plugin-working-tree/interfaces/CommitLogOptions.md)                                     | 一次 `listCommits()` 的入参（contracts/core-api.md §5）。                                                                                                                                                                                   |
| [CommitLogPage](/api/rx-plugin-working-tree/interfaces/CommitLogPage.md)                                           | 一次 `listCommits()` 的结果。                                                                                                                                                                                                               |
| [CommitOptions](/api/rx-plugin-working-tree/interfaces/CommitOptions.md)                                           | 一次 `commit()` 的入参（contracts/core-api.md §4）。                                                                                                                                                                                        |
| [CommitPatchCodecContext](/api/rx-plugin-working-tree/interfaces/CommitPatchCodecContext.md)                       | commit 侧 patch 编解码与 at-rest 校验所需的上下文。                                                                                                                                                                                         |
| [ExpectedActiveBranch](/api/rx-plugin-working-tree/interfaces/ExpectedActiveBranch.md)                             | 调用方**提出的**那份 active 分支断言（[StaleActiveBranchError.expected](/api/rx-plugin-working-tree/classes/StaleActiveBranchError.md#expected) 的类型）                                                                                    |
| [ExternalNotifyGateRequest](/api/rx-plugin-working-tree/interfaces/ExternalNotifyGateRequest.md)                   | 一次外部更新通知的判定输入                                                                                                                                                                                                                  |
| [RawWriteJudgmentContext](/api/rx-plugin-working-tree/interfaces/RawWriteJudgmentContext.md)                       | 一次 raw 调用的判定上下文                                                                                                                                                                                                                   |
| [RestoreIncompatibility](/api/rx-plugin-working-tree/interfaces/RestoreIncompatibility.md)                         | 首个不兼容节点的稳定描述（FR-050）。                                                                                                                                                                                                        |
| [RestoreVersionManifest](/api/rx-plugin-working-tree/interfaces/RestoreVersionManifest.md)                         | 版本 manifest：用户比对「我这边是多少」的那两个值。                                                                                                                                                                                         |
| [VersionedDomain](/api/rx-plugin-working-tree/interfaces/VersionedDomain.md)                                       | 版本化域的完整视图：表 / 列平面（继承自 [VersionedDomainView](/api/rx-plugin-working-tree/interfaces/VersionedDomainView.md)）加上实体平面                                                                                                  |
| [VersionedDomainEntityInput](/api/rx-plugin-working-tree/interfaces/VersionedDomainEntityInput.md)                 | 构造版本化域所需的单个实体登记                                                                                                                                                                                                              |
| [VersionedDomainView](/api/rx-plugin-working-tree/interfaces/VersionedDomainView.md)                               | 版本化域在**表 / 列**平面上的投影，也就是 raw 写判定消费的那个端口                                                                                                                                                                          |
| [VersionedTransactionGuard](/api/rx-plugin-working-tree/interfaces/VersionedTransactionGuard.md)                   | 一个事务单元内的 QueryCache / 其余实体混用守卫                                                                                                                                                                                              |
| [WorkingTreeActivationInfo](/api/rx-plugin-working-tree/interfaces/WorkingTreeActivationInfo.md)                   | 激活态单行的只读视图。                                                                                                                                                                                                                      |
| [WorkingTreeAsyncStates](/api/rx-plugin-working-tree/interfaces/WorkingTreeAsyncStates.md)                         | 三端入口持有的全部状态，一项能力一个字段。                                                                                                                                                                                                  |
| [WorkingTreeCaptureBatch](/api/rx-plugin-working-tree/interfaces/WorkingTreeCaptureBatch.md)                       | 一批变更共用的捕获上下文                                                                                                                                                                                                                    |
| [WorkingTreeCaptureHost](/api/rx-plugin-working-tree/interfaces/WorkingTreeCaptureHost.md)                         | [createWorkingTreeCapturePort](/api/rx-plugin-working-tree/functions/createWorkingTreeCapturePort.md) 需要的宿主能力。                                                                                                                      |
| [WorkingTreeCaptureMountPoint](/api/rx-plugin-working-tree/interfaces/WorkingTreeCaptureMountPoint.md)             | 一条必须挂载工作树捕获的写原语。                                                                                                                                                                                                            |
| [WorkingTreeCapturePort](/api/rx-plugin-working-tree/interfaces/WorkingTreeCapturePort.md)                         | 捕获所需的持久化操作                                                                                                                                                                                                                        |
| [WorkingTreeCaptureRuntimeOptions](/api/rx-plugin-working-tree/interfaces/WorkingTreeCaptureRuntimeOptions.md)     | 构造捕获运行时所需的宿主能力。                                                                                                                                                                                                              |
| [WorkingTreeCommands](/api/rx-plugin-working-tree/interfaces/WorkingTreeCommands.md)                               | 三端入口对外暴露的十六个命令；签名与 [WorkingTreeManager](/api/rx-plugin-working-tree/classes/WorkingTreeManager.md) （以及 `switchBranch` 那一个 [VersionManager](/api/rx-plugin-history/interfaces/VersionManager.md)）上的同名方法一致。 |
| [WorkingTreeCommitBatch](/api/rx-plugin-working-tree/interfaces/WorkingTreeCommitBatch.md)                         | 拆分出的一个提交                                                                                                                                                                                                                            |
| [WorkingTreeCommitEvent](/api/rx-plugin-working-tree/interfaces/WorkingTreeCommitEvent.md)                         | 一次**确实写入了新 commit** 的提交，在事务提交之后由门面的 `commits$` 发出。                                                                                                                                                                |
| [WorkingTreeCommitLimit](/api/rx-plugin-working-tree/interfaces/WorkingTreeCommitLimit.md)                         | 单个提交的上限                                                                                                                                                                                                                              |
| [WorkingTreeCredentials](/api/rx-plugin-working-tree/interfaces/WorkingTreeCredentials.md)                         | 调用方在读取时捕获的三个位（FR-020/FR-031）。                                                                                                                                                                                               |
| [WorkingTreeDiff](/api/rx-plugin-working-tree/interfaces/WorkingTreeDiff.md)                                       | 一次 `diff()` 的全部回答（contracts/core-api.md §3）。                                                                                                                                                                                      |
| [WorkingTreeDiffEntry](/api/rx-plugin-working-tree/interfaces/WorkingTreeDiffEntry.md)                             | 一条未提交单元在 diff 里的样子。                                                                                                                                                                                                            |
| [WorkingTreeDiffOptions](/api/rx-plugin-working-tree/interfaces/WorkingTreeDiffOptions.md)                         | 一次 `diff()` 的可选项（contracts/core-api.md §3）。                                                                                                                                                                                        |
| [WorkingTreeDiffTransaction](/api/rx-plugin-working-tree/interfaces/WorkingTreeDiffTransaction.md)                 | 事务粒度下的一组单元。                                                                                                                                                                                                                      |
| [WorkingTreeEmptyState](/api/rx-plugin-working-tree/interfaces/WorkingTreeEmptyState.md)                           | 调用成功，且结果是**有语义的空**。                                                                                                                                                                                                          |
| [WorkingTreeEntryKey](/api/rx-plugin-working-tree/interfaces/WorkingTreeEntryKey.md)                               | 工作树单元的身份三元组，对应唯一约束里除 `branch` 外的部分。                                                                                                                                                                                |
| [WorkingTreeEntryRow](/api/rx-plugin-working-tree/interfaces/WorkingTreeEntryRow.md)                               | 折叠之后落盘的那一行（`rx_working_tree_entry` 的可变部分）                                                                                                                                                                                  |
| [WorkingTreeErrorState](/api/rx-plugin-working-tree/interfaces/WorkingTreeErrorState.md)                           | 调用抛错；错误已归一化成 `Error`，原实例原样透传。                                                                                                                                                                                          |
| [WorkingTreeIdleState](/api/rx-plugin-working-tree/interfaces/WorkingTreeIdleState.md)                             | 还没人发起过这次调用。                                                                                                                                                                                                                      |
| [WorkingTreeLoadingState](/api/rx-plugin-working-tree/interfaces/WorkingTreeLoadingState.md)                       | 调用已经发出、还没落地。                                                                                                                                                                                                                    |
| [WorkingTreePatchCodecContext](/api/rx-plugin-working-tree/interfaces/WorkingTreePatchCodecContext.md)             | 编解码所需的两个元数据解析器。                                                                                                                                                                                                              |
| [WorkingTreePatchTarget](/api/rx-plugin-working-tree/interfaces/WorkingTreePatchTarget.md)                         | 一行工作树条目 / 提交变更集上用来定位目标实体的两列。                                                                                                                                                                                       |
| [WorkingTreeRecordConflict](/api/rx-plugin-working-tree/interfaces/WorkingTreeRecordConflict.md)                   | 一条基线已变的记录                                                                                                                                                                                                                          |
| [WorkingTreeRecordFieldConflict](/api/rx-plugin-working-tree/interfaces/WorkingTreeRecordFieldConflict.md)         | 一个冲突字段的三个值                                                                                                                                                                                                                        |
| [WorkingTreeRestoreEntityRef](/api/rx-plugin-working-tree/interfaces/WorkingTreeRestoreEntityRef.md)               | 一行的三段身份：命名空间、实体名、实体主键。                                                                                                                                                                                                |
| [WorkingTreeRestoreSessionInfo](/api/rx-plugin-working-tree/interfaces/WorkingTreeRestoreSessionInfo.md)           | 当前分支那个尚未结束的恢复会话（contracts/core-api.md §5）。                                                                                                                                                                                |
| [WorkingTreeRestoreTarget](/api/rx-plugin-working-tree/interfaces/WorkingTreeRestoreTarget.md)                     | 恢复目标：要把业务表恢复到哪一个 commit 的数据、其中的哪些行。                                                                                                                                                                              |
| [WorkingTreeRevisionSnapshot](/api/rx-plugin-working-tree/interfaces/WorkingTreeRevisionSnapshot.md)               | 命令在自己的写事务里读到的三个位的当前值。                                                                                                                                                                                                  |
| [WorkingTreeStatus](/api/rx-plugin-working-tree/interfaces/WorkingTreeStatus.md)                                   | 一次 `status()` 的全部回答（contracts/core-api.md §3）。                                                                                                                                                                                    |
| [WorkingTreeSuccessState](/api/rx-plugin-working-tree/interfaces/WorkingTreeSuccessState.md)                       | 调用成功，`value` 是它的返回值。                                                                                                                                                                                                            |
| [WorkingTreeWritePrimitiveSignature](/api/rx-plugin-working-tree/interfaces/WorkingTreeWritePrimitiveSignature.md) | 一个写原语的签名身份                                                                                                                                                                                                                        |
| [WorktreeAddOptions](/api/rx-plugin-working-tree/interfaces/WorktreeAddOptions.md)                                 | [WorktreeManager.add](/api/rx-plugin-working-tree/classes/WorktreeManager.md#add) 的选项。                                                                                                                                                  |
| [WorktreeAsyncStates](/api/rx-plugin-working-tree/interfaces/WorktreeAsyncStates.md)                               | 检出位入口的各格异步状态。                                                                                                                                                                                                                  |
| [WorktreeBranchTarget](/api/rx-plugin-working-tree/interfaces/WorktreeBranchTarget.md)                             | 分支视图：目标分支此刻的完整数据，含它的未提交变更。                                                                                                                                                                                        |
| [WorktreeCommands](/api/rx-plugin-working-tree/interfaces/WorktreeCommands.md)                                     | 三端入口对外暴露的检出位命令；签名与 [WorktreeManager](/api/rx-plugin-working-tree/classes/WorktreeManager.md) 上的同名方法一致。                                                                                                           |
| [WorktreeCommitTarget](/api/rx-plugin-working-tree/interfaces/WorktreeCommitTarget.md)                             | 提交视图：当前 active 分支上一个可达提交刚完成时的已跟踪数据。                                                                                                                                                                              |
| [WorktreeCommitViewPlan](/api/rx-plugin-working-tree/interfaces/WorktreeCommitViewPlan.md)                         | 提交视图打得开时，往回推要走的路。                                                                                                                                                                                                          |
| [WorktreeOpenOptions](/api/rx-plugin-working-tree/interfaces/WorktreeOpenOptions.md)                               | [WorktreeManager.open](/api/rx-plugin-working-tree/classes/WorktreeManager.md#open) 的选项。                                                                                                                                                |
| [WorktreeOptions](/api/rx-plugin-working-tree/interfaces/WorktreeOptions.md)                                       | 只读检出位的选项。                                                                                                                                                                                                                          |
| [WorktreeView](/api/rx-plugin-working-tree/interfaces/WorktreeView.md)                                             | 一个打开着的只读检出位。                                                                                                                                                                                                                    |
| [WriteEntranceRequest](/api/rx-plugin-working-tree/interfaces/WriteEntranceRequest.md)                             | 交给 [classifyWriteEntrance](/api/rx-plugin-working-tree/functions/classifyWriteEntrance.md) 的一次写                                                                                                                                       |

## Type Aliases

| Type Alias                                                                                                                     | Description                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| [BranchNotMaterializedReason](/api/rx-plugin-working-tree/type-aliases/BranchNotMaterializedReason.md)                         | 一次物化被拒的成因；调用方据此决定重试、重新拉一遍还是放弃。                                                                         |
| [BulkWriteOperation](/api/rx-plugin-working-tree/type-aliases/BulkWriteOperation.md)                                           | 受门禁约束的两个 adapter 公开批量写方法。                                                                                            |
| [ColdReplayMismatch](/api/rx-plugin-working-tree/type-aliases/ColdReplayMismatch.md)                                           | 重放结果与业务表实际内容的一处差异。                                                                                                 |
| [ColdReplaySnapshot](/api/rx-plugin-working-tree/type-aliases/ColdReplaySnapshot.md)                                           | 一组业务数据行                                                                                                                       |
| [CommitChangeSetRow](/api/rx-plugin-working-tree/type-aliases/CommitChangeSetRow.md)                                           | 一行 `rx_commit_change_set` 中参与还原的那九列。                                                                                     |
| [CommitChangeUnitOperation](/api/rx-plugin-working-tree/type-aliases/CommitChangeUnitOperation.md)                             | 变更单元的操作类型，与 `CommitChangeSet.operation` 同一取值域。                                                                      |
| [CommitChangeUnitOrigin](/api/rx-plugin-working-tree/type-aliases/CommitChangeUnitOrigin.md)                                   | 变更单元的来源，与 `CommitChangeSet.origin` 同一取值域。                                                                             |
| [CommitConflictKind](/api/rx-plugin-working-tree/type-aliases/CommitConflictKind.md)                                           | 三次比较各自对应的冲突种类。                                                                                                         |
| [CommitEncryptedAtRestReason](/api/rx-plugin-working-tree/type-aliases/CommitEncryptedAtRestReason.md)                         | 一次 at-rest 命中的成因。                                                                                                            |
| [CommitEncryptedAtRestRecognizer](/api/rx-plugin-working-tree/type-aliases/CommitEncryptedAtRestRecognizer.md)                 | 判定一个值是否已处于「加密后的落库形态」。                                                                                           |
| [CommitErrorCode](/api/rx-plugin-working-tree/type-aliases/CommitErrorCode.md)                                                 | [CommitErrorCode](/api/rx-plugin-working-tree/variables/CommitErrorCode.md) 的值联合                                                 |
| [CommitImportBatchProblem](/api/rx-plugin-working-tree/type-aliases/CommitImportBatchProblem.md)                               | 批次形状上的毛病（`invalid_batch` 的 `problem`）。                                                                                   |
| [CommitImportEntityProblem](/api/rx-plugin-working-tree/type-aliases/CommitImportEntityProblem.md)                             | 实体不能导入的原因（`unsupported_entity` 的 `problem`）。                                                                            |
| [CommitImportOptions](/api/rx-plugin-working-tree/type-aliases/CommitImportOptions.md)                                         | 一次 `importCommits()` 的入参：三个捕获位，与 `discard()` / `restore()` 同一组凭据。                                                 |
| [CommitImportResult](/api/rx-plugin-working-tree/type-aliases/CommitImportResult.md)                                           | 一次 `importCommits()` 的结果。                                                                                                      |
| [CommitKind](/api/rx-plugin-working-tree/type-aliases/CommitKind.md)                                                           | 提交节点的种类                                                                                                                       |
| [CommitPatchColumn](/api/rx-plugin-working-tree/type-aliases/CommitPatchColumn.md)                                             | 承载变更内容的两列，两者同权：反向数据泄漏与正向数据泄漏是同一件事。                                                                 |
| [CommitResult](/api/rx-plugin-working-tree/type-aliases/CommitResult.md)                                                       | 一次 `commit()` 的结果。                                                                                                             |
| [CommitValidationReason](/api/rx-plugin-working-tree/type-aliases/CommitValidationReason.md)                                   | 提交被拒的原因；每一个都对应 FR-008 / FR-009 的一条硬约束。                                                                          |
| [FoldOutcome](/api/rx-plugin-working-tree/type-aliases/FoldOutcome.md)                                                         | 折叠的结论；三种 `kind` 与 `entryCountDelta` 一一对应，调用方不必自己数行。                                                          |
| [NoCaptureReason](/api/rx-plugin-working-tree/type-aliases/NoCaptureReason.md)                                                 | 放行但不产生单元的理由；每一条对应矩阵里一组不同的行。                                                                               |
| [RawWriteAllowReason](/api/rx-plugin-working-tree/type-aliases/RawWriteAllowReason.md)                                         | 放行的理由；每一条对应四步里的一步。                                                                                                 |
| [RawWriteJudgment](/api/rx-plugin-working-tree/type-aliases/RawWriteJudgment.md)                                               | 判定落在第几步；第 3 步是唯一会拒绝的一步。                                                                                          |
| [RestoreCompatibility](/api/rx-plugin-working-tree/type-aliases/RestoreCompatibility.md)                                       | 预检结论。                                                                                                                           |
| [RestoreReplayDirection](/api/rx-plugin-working-tree/type-aliases/RestoreReplayDirection.md)                                   | 重放方向。                                                                                                                           |
| [VersionedEntityClass](/api/rx-plugin-working-tree/type-aliases/VersionedEntityClass.md)                                       | 实体在版本化域中的归类                                                                                                               |
| [WorkingTreeBranchFromCommitCheck](/api/rx-plugin-working-tree/type-aliases/WorkingTreeBranchFromCommitCheck.md)               | [WorkingTreeManager.checkBranchFromCommit](/api/rx-plugin-working-tree/classes/WorkingTreeManager.md#checkbranchfromcommit) 的结果   |
| [WorkingTreeBranchFromCommitRejection](/api/rx-plugin-working-tree/type-aliases/WorkingTreeBranchFromCommitRejection.md)       | 一个提交不能拿来建分支的成因                                                                                                         |
| [WorkingTreeCaptureMountPointOrdinal](/api/rx-plugin-working-tree/type-aliases/WorkingTreeCaptureMountPointOrdinal.md)         | 契约 §1 表格里的行号，1–4。                                                                                                          |
| [WorkingTreeCommandState](/api/rx-plugin-working-tree/type-aliases/WorkingTreeCommandState.md)                                 | 命令的可观测状态：**没有 empty**（§4）。                                                                                             |
| [WorkingTreeCreateBranchFromCommitResult](/api/rx-plugin-working-tree/type-aliases/WorkingTreeCreateBranchFromCommitResult.md) | [WorkingTreeManager.createBranchFromCommit](/api/rx-plugin-working-tree/classes/WorkingTreeManager.md#createbranchfromcommit) 的结果 |
| [WorkingTreeDiffGranularity](/api/rx-plugin-working-tree/type-aliases/WorkingTreeDiffGranularity.md)                           | 摊开的粒度：一条单元一行，或按事务收成组。                                                                                           |
| [WorkingTreeDiscardOptions](/api/rx-plugin-working-tree/type-aliases/WorkingTreeDiscardOptions.md)                             | 一次 `discard()` 的入参（contracts/core-api.md §3）。                                                                                |
| [WorkingTreeDiscardResult](/api/rx-plugin-working-tree/type-aliases/WorkingTreeDiscardResult.md)                               | 一次 `discard()` 的结果。                                                                                                            |
| [WorkingTreeEnableIfEmptyResult](/api/rx-plugin-working-tree/type-aliases/WorkingTreeEnableIfEmptyResult.md)                   | [WorkingTreeManager.enableIfEmpty](/api/rx-plugin-working-tree/classes/WorkingTreeManager.md#enableifempty) 的三种结局。             |
| [WorkingTreeEntryOperation](/api/rx-plugin-working-tree/type-aliases/WorkingTreeEntryOperation.md)                             | 单元相对 HEAD 的净操作。                                                                                                             |
| [WorkingTreeOriginBreakdown](/api/rx-plugin-working-tree/type-aliases/WorkingTreeOriginBreakdown.md)                           | 未提交条目按来源的分布。                                                                                                             |
| [WorkingTreePatch](/api/rx-plugin-working-tree/type-aliases/WorkingTreePatch.md)                                               | 字段级 patch；`null` 表示「这一侧没有值」（insert 的逆、delete 的正向）。                                                            |
| [WorkingTreeQueryState](/api/rx-plugin-working-tree/type-aliases/WorkingTreeQueryState.md)                                     | 查询的可观测状态：比命令**恰好多一个** empty（§4）。                                                                                 |
| [WorkingTreeRecordConflictReason](/api/rx-plugin-working-tree/type-aliases/WorkingTreeRecordConflictReason.md)                 | 一条记录为什么不符                                                                                                                   |
| [WorkingTreeRestoreFailureReason](/api/rx-plugin-working-tree/type-aliases/WorkingTreeRestoreFailureReason.md)                 | 一次 `restore()` 被拒的成因。                                                                                                        |
| [WorkingTreeRestoreOptions](/api/rx-plugin-working-tree/type-aliases/WorkingTreeRestoreOptions.md)                             | 一次 `restore()` 的入参：三个捕获位，没有第四个。                                                                                    |
| [WorkingTreeRestoreResult](/api/rx-plugin-working-tree/type-aliases/WorkingTreeRestoreResult.md)                               | 一次 `restore()` 的结果。                                                                                                            |
| [WorkingTreeStatePatch](/api/rx-plugin-working-tree/type-aliases/WorkingTreeStatePatch.md)                                     | 往某一格状态里写一个新相位。                                                                                                         |
| [WorkingTreeStateSink](/api/rx-plugin-working-tree/type-aliases/WorkingTreeStateSink.md)                                       | 状态的去处；三端各自把它接到本框架的响应式原语上。                                                                                   |
| [WorkingTreeSwitchBranchOptions](/api/rx-plugin-working-tree/type-aliases/WorkingTreeSwitchBranchOptions.md)                   | `switchBranch()` 的可选第二形参（FR-017、contracts/core-api.md §6）。                                                                |
| [WorktreeAdapterFactory](/api/rx-plugin-working-tree/type-aliases/WorktreeAdapterFactory.md)                                   | 给快照实例造本地适配器：形状与 `rx.adapter()` 的工厂相同。                                                                           |
| [WorktreeKind](/api/rx-plugin-working-tree/type-aliases/WorktreeKind.md)                                                       | 检出位的 HEAD 是一条分支，还是一个提交。                                                                                             |
| [WorktreeLockRelease](/api/rx-plugin-working-tree/type-aliases/WorktreeLockRelease.md)                                         | 释放一把检出位锁，锁真正还掉之后才落定；重复调用无副作用。                                                                           |
| [WorktreeMode](/api/rx-plugin-working-tree/type-aliases/WorktreeMode.md)                                                       | 检出位能不能写。                                                                                                                     |
| [WorktreeOwner](/api/rx-plugin-working-tree/type-aliases/WorktreeOwner.md)                                                     | 检出位归谁：标签页会话（会话结束即可回收），或持久（刷新后还在）。                                                                   |
| [WorktreeState](/api/rx-plugin-working-tree/type-aliases/WorktreeState.md)                                                     | 快照库是否已建完。                                                                                                                   |
| [WorktreeStatePatch](/api/rx-plugin-working-tree/type-aliases/WorktreeStatePatch.md)                                           | 往某一格状态里写一个新相位。                                                                                                         |
| [WorktreeTarget](/api/rx-plugin-working-tree/type-aliases/WorktreeTarget.md)                                                   | 检出位的 HEAD。                                                                                                                      |
| [WorktreeTransactionRunner](/api/rx-plugin-working-tree/type-aliases/WorktreeTransactionRunner.md)                             | 工作树门面的受管事务：读能力位、过门禁，再把执行器与本纪元的适配器交给命令体。                                                       |
| [WorktreeUnavailableReason](/api/rx-plugin-working-tree/type-aliases/WorktreeUnavailableReason.md)                             | 检出位打不开、改不了名的原因。                                                                                                       |
| [WriteColumns](/api/rx-plugin-working-tree/type-aliases/WriteColumns.md)                                                       | 这次写碰了哪些列                                                                                                                     |
| [WriteEntranceDecision](/api/rx-plugin-working-tree/type-aliases/WriteEntranceDecision.md)                                     | [classifyWriteEntrance](/api/rx-plugin-working-tree/functions/classifyWriteEntrance.md) 的结论。                                     |
| [WriteEntryOrigin](/api/rx-plugin-working-tree/type-aliases/WriteEntryOrigin.md)                                               | 单元的来源                                                                                                                           |
| [WriteOperation](/api/rx-plugin-working-tree/type-aliases/WriteOperation.md)                                                   | 一次写的操作种类；只有 `update` 可能构不成净变化。                                                                                   |
| [WriteTargetClass](/api/rx-plugin-working-tree/type-aliases/WriteTargetClass.md)                                               | [WRITE\_TARGET\_CLASSES](/api/rx-plugin-working-tree/variables/WRITE_TARGET_CLASSES.md) 的值联合                                     |

## Variables

| Variable                                                                                                                           | Description                                                                                                   |
| ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| [aiaoRxPluginWorkingTree](/api/rx-plugin-working-tree/variables/aiaoRxPluginWorkingTree.md)                                        | AiaoRx 工作树插件工厂。                                                                                       |
| [COMMIT\_ERROR\_CODES](/api/rx-plugin-working-tree/variables/COMMIT_ERROR_CODES.md)                                                | 全部提交错误码，顺序即 [CommitErrorCode](/api/rx-plugin-working-tree/variables/CommitErrorCode.md) 的声明顺序 |
| [CommitErrorCode](/api/rx-plugin-working-tree/variables/CommitErrorCode.md)                                                        | 提交能力的稳定错误码                                                                                          |
| [UNTRACKED\_BOOKKEEPING\_FIELDS](/api/rx-plugin-working-tree/variables/UNTRACKED_BOOKKEEPING_FIELDS.md)                            | 第二类 untracked：实体行上的簿记字段，**全域**豁免                                                            |
| [WORKING\_TREE\_CAPABILITY\_VERSION](/api/rx-plugin-working-tree/variables/WORKING_TREE_CAPABILITY_VERSION.md)                     | 本能力写进水位行的版本号                                                                                      |
| [WORKING\_TREE\_CAPTURE\_MOUNT\_POINT\_METHODS](/api/rx-plugin-working-tree/variables/WORKING_TREE_CAPTURE_MOUNT_POINT_METHODS.md) | 被挂载的写原语名，按契约 §1 的表格顺序。                                                                      |
| [WORKING\_TREE\_CAPTURE\_MOUNT\_POINTS](/api/rx-plugin-working-tree/variables/WORKING_TREE_CAPTURE_MOUNT_POINTS.md)                | 契约 §1 的 4 个挂载点，展平成行。                                                                             |
| [WORKING\_TREE\_INITIAL\_ASYNC\_STATES](/api/rx-plugin-working-tree/variables/WORKING_TREE_INITIAL_ASYNC_STATES.md)                | 十六项全部「还没人问过」；三端入口的初值只有这一份。                                                          |
| [WORKTREE\_INITIAL\_ASYNC\_STATES](/api/rx-plugin-working-tree/variables/WORKTREE_INITIAL_ASYNC_STATES.md)                         | 各格的初始相位：全是 `idle`。                                                                                 |
| [WRITE\_TARGET\_CLASSES](/api/rx-plugin-working-tree/variables/WRITE_TARGET_CLASSES.md)                                            | 一次写所针对的表类别                                                                                          |

## Functions

| Function                                                                                                            | Description                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| [activationStateIdOf](/api/rx-plugin-working-tree/functions/activationStateIdOf.md)                                 | 一套表的激活态行的主键：主检出位是 WORKING\_TREE\_ACTIVATION\_STATE\_ID，可写检出位是它的持有键（US-314 B2.2）。               |
| [allocateBranchGeneration](/api/rx-plugin-working-tree/functions/allocateBranchGeneration.md)                       | 发放下一个分支代际：让库把 `branchGenerationSeq` 就地 +1，再把新值读回来。                                                     |
| [applyRawWriteJudgment](/api/rx-plugin-working-tree/functions/applyRawWriteJudgment.md)                             | 判定并在放行时执行语句；捕获运行时 `gateRawWrite()` 的实现体                                                                   |
| [assertColdReplayInvariant](/api/rx-plugin-working-tree/functions/assertColdReplayInvariant.md)                     | 核验冷重放不变量                                                                                                               |
| [assertCommitUnitsEncryptedAtRest](/api/rx-plugin-working-tree/functions/assertCommitUnitsEncryptedAtRest.md)       | 校验一批变更单元的加密列都已处于落库形态（FR-038）。                                                                           |
| [assertSwitchBranchPreconditions](/api/rx-plugin-working-tree/functions/assertSwitchBranchPreconditions.md)         | 校验调用方**显式提出**的那些前置条件（FR-017、FR-020）。                                                                       |
| [assertSwitchTargetIntact](/api/rx-plugin-working-tree/functions/assertSwitchTargetIntact.md)                       | 校验**目标**分支的提交图可达完好（FR-051、SC-013）。                                                                           |
| [assertWorkingTreeEntryCountIntact](/api/rx-plugin-working-tree/functions/assertWorkingTreeEntryCountIntact.md)     | 校验冗余列与实际条目行数一致（data-model.md §2.6）。                                                                           |
| [assertWorkingTreeWritePreconditions](/api/rx-plugin-working-tree/functions/assertWorkingTreeWritePreconditions.md) | 在业务写所在的事务里核对前置条件                                                                                               |
| [breaksReadOnly](/api/rx-plugin-working-tree/functions/breaksReadOnly.md)                                           | 这批语句在只读连接上该不该拒：会改数据的语句，加上会改会话状态的 `PRAGMA` / `SET` / `set_config()`。                           |
| [buildVersionedDomain](/api/rx-plugin-working-tree/functions/buildVersionedDomain.md)                               | 从实体登记算出版本化域                                                                                                         |
| [captureChanges](/api/rx-plugin-working-tree/functions/captureChanges.md)                                           | 把一批变更日志捕获成工作树单元（**整批共享一个 `unitId`**）                                                                    |
| [captureCrudWrite](/api/rx-plugin-working-tree/functions/captureCrudWrite.md)                                       | 把一次普通 CRUD 写入包进工作树捕获的四步（FR-039）                                                                             |
| [captureWorkingTreeWriteBaseline](/api/rx-plugin-working-tree/functions/captureWorkingTreeWriteBaseline.md)         | 拍下一条记录此刻的基线                                                                                                         |
| [checkRestoreCompatibility](/api/rx-plugin-working-tree/functions/checkRestoreCompatibility.md)                     | 判断「把工作树恢复到目标 commit」在当前客户端是否可行。                                                                        |
| [classifyWriteEntrance](/api/rx-plugin-working-tree/functions/classifyWriteEntrance.md)                             | 判定一次写该不该落成工作树单元                                                                                                 |
| [commitWorkingTree](/api/rx-plugin-working-tree/functions/commitWorkingTree.md)                                     | 提交当前分支工作树里的全部未提交单元（FR-041）。                                                                               |
| [createWorkingTreeActivationRow](/api/rx-plugin-working-tree/functions/createWorkingTreeActivationRow.md)           | 造出激活态初始行（未落库）。                                                                                                   |
| [createWorkingTreeCaptureBatch](/api/rx-plugin-working-tree/functions/createWorkingTreeCaptureBatch.md)             | 建一批变更共用的捕获上下文                                                                                                     |
| [createWorkingTreeCapturePort](/api/rx-plugin-working-tree/functions/createWorkingTreeCapturePort.md)               | 把一个事务执行器包成**单个身份**的 [WorkingTreeCapturePort](/api/rx-plugin-working-tree/interfaces/WorkingTreeCapturePort.md)  |
| [createWorkingTreeCaptureRuntime](/api/rx-plugin-working-tree/functions/createWorkingTreeCaptureRuntime.md)         | 按一个库的实体登记造出捕获运行时                                                                                               |
| [createWorkingTreeCommands](/api/rx-plugin-working-tree/functions/createWorkingTreeCommands.md)                     | 把十六个命令接到状态格子上。                                                                                                   |
| [createWorkingTreeCommitsInitialRows](/api/rx-plugin-working-tree/functions/createWorkingTreeCommitsInitialRows.md) | 造出 epic-006 持久层的全部初始行（§8 第 2–3 步）                                                                               |
| [createWorktreeCommands](/api/rx-plugin-working-tree/functions/createWorktreeCommands.md)                           | 造一份检出位命令。                                                                                                             |
| [decodeCommitChangeSetUnit](/api/rx-plugin-working-tree/functions/decodeCommitChangeSetUnit.md)                     | 把一行 `rx_commit_change_set` 还原成变更单元内容。                                                                             |
| [decodeCommitChangeSetUnits](/api/rx-plugin-working-tree/functions/decodeCommitChangeSetUnits.md)                   | [decodeCommitChangeSetUnit](/api/rx-plugin-working-tree/functions/decodeCommitChangeSetUnit.md) 的批量版本，**保持入参顺序**。 |
| [decodeWorkingTreePatch](/api/rx-plugin-working-tree/functions/decodeWorkingTreePatch.md)                           | [encodeWorkingTreePatch](/api/rx-plugin-working-tree/functions/encodeWorkingTreePatch.md) 的逆运算。                           |
| [diffColdReplay](/api/rx-plugin-working-tree/functions/diffColdReplay.md)                                           | 比对重放结果与业务表实际内容                                                                                                   |
| [discardWorkingTree](/api/rx-plugin-working-tree/functions/discardWorkingTree.md)                                   | 把当前分支的工作树整体退回当前 HEAD，业务表一起退（FR-016、US-320）。                                                          |
| [encodeWorkingTreePatch](/api/rx-plugin-working-tree/functions/encodeWorkingTreePatch.md)                           | 把一份 patch 编码成可落进 `patch` / `inversePatch` json 列的形态。                                                             |
| [findCommitConflict](/api/rx-plugin-working-tree/functions/findCommitConflict.md)                                   | 比一遍三个捕获位，产出第一处不匹配（FR-031）。                                                                                 |
| [findFirstReplayIncompatibility](/api/rx-plugin-working-tree/functions/findFirstReplayIncompatibility.md)           | 沿一条**已选定**的路径找首个不兼容节点。                                                                                       |
| [fingerprintOf](/api/rx-plugin-working-tree/functions/fingerprintOf.md)                                             | 单元当前状态的指纹（FNV-1a/32，十六进制定长 8 位）。                                                                           |
| [foldWorkingTreeEntry](/api/rx-plugin-working-tree/functions/foldWorkingTreeEntry.md)                               | 把一次捕获折进已有的工作树单元                                                                                                 |
| [gateBulkWrite](/api/rx-plugin-working-tree/functions/gateBulkWrite.md)                                             | 判定一次批量写，放行时才调用写原语工厂                                                                                         |
| [gateExternalNotify](/api/rx-plugin-working-tree/functions/gateExternalNotify.md)                                   | 判定一次外部更新通知，放行时才执行通知体                                                                                       |
| [isCommitChangeSetPageEmpty](/api/rx-plugin-working-tree/functions/isCommitChangeSetPageEmpty.md)                   | `commitChanges()` 的空：这个 commit 没有任何变更单元（基线节点就是这种）。                                                     |
| [isCommitErrorCode](/api/rx-plugin-working-tree/functions/isCommitErrorCode.md)                                     | 判定一个值是否为已登记的提交错误码                                                                                             |
| [isCommitExportPageEmpty](/api/rx-plugin-working-tree/functions/isCommitExportPageEmpty.md)                         | `exportCommits()` 的空：`afterCommitId` 之后这条分支上没有新提交。                                                             |
| [isCommitLogPageEmpty](/api/rx-plugin-working-tree/functions/isCommitLogPageEmpty.md)                               | `listCommits()` 的空：这个分支还没有历史。                                                                                     |
| [isWorkingTreeCaptureMountPoint](/api/rx-plugin-working-tree/functions/isWorkingTreeCaptureMountPoint.md)           | -                                                                                                                              |
| [isWorkingTreeDiffEmpty](/api/rx-plugin-working-tree/functions/isWorkingTreeDiffEmpty.md)                           | `diff()` 的空：这一页没有可展示的改动。                                                                                        |
| [isWorkingTreeRestoreSessionEmpty](/api/rx-plugin-working-tree/functions/isWorkingTreeRestoreSessionEmpty.md)       | `restoreSession()` 的空：当前分支没有未结束的恢复会话。                                                                        |
| [isWorkingTreeStatusEmpty](/api/rx-plugin-working-tree/functions/isWorkingTreeStatusEmpty.md)                       | `status()` 的空：没有未提交变更。                                                                                              |
| [isWorktreeCommitTarget](/api/rx-plugin-working-tree/functions/isWorktreeCommitTarget.md)                           | 是不是提交视图。                                                                                                               |
| [judgeRawWrite](/api/rx-plugin-working-tree/functions/judgeRawWrite.md)                                             | 判定一次 raw 调用该不该下发                                                                                                    |
| [producesWorkingTreeEntry](/api/rx-plugin-working-tree/functions/producesWorkingTreeEntry.md)                       | 这条受信路径会产生工作树单元吗                                                                                                 |
| [readActiveBranchToken](/api/rx-plugin-working-tree/functions/readActiveBranchToken.md)                             | 读本实例当前分支的令牌：挂的那套表持有的分支                                                                                   |
| [readActiveRestoreSession](/api/rx-plugin-working-tree/functions/readActiveRestoreSession.md)                       | 读当前分支那个未结束的恢复会话，没有就是 `null`。                                                                              |
| [readBranchEntries](/api/rx-plugin-working-tree/functions/readBranchEntries.md)                                     | 读一条分支当前全部未提交条目，按 `id` 升序                                                                                     |
| [readCommitChangeSetPage](/api/rx-plugin-working-tree/functions/readCommitChangeSetPage.md)                         | 读一个 commit 的全部变更单元。                                                                                                 |
| [readCommitLogPage](/api/rx-plugin-working-tree/functions/readCommitLogPage.md)                                     | 读一个分支的提交历史，翻译成公开面的一页。                                                                                     |
| [readMountedWorktreeTableSet](/api/rx-plugin-working-tree/functions/readMountedWorktreeTableSet.md)                 | 本实例此刻挂的那套表：`worktreeTableSet$` 在订阅当下交出的那一套（US-314 C1）。                                                |
| [readWorkingTreeActivationState](/api/rx-plugin-working-tree/functions/readWorkingTreeActivationState.md)           | 读激活态：`activationRevision` 取本实例挂的那套表的那一行，`branchGenerationSeq` 取主检出位那一行。                            |
| [readWorkingTreeDiff](/api/rx-plugin-working-tree/functions/readWorkingTreeDiff.md)                                 | 摊开一条分支的 `HEAD ↔ 工作树` 差异（FR-005）。                                                                                |
| [readWorkingTreeStateRow](/api/rx-plugin-working-tree/functions/readWorkingTreeStateRow.md)                         | 取本分支的工作树状态行。                                                                                                       |
| [readWorkingTreeStatus](/api/rx-plugin-working-tree/functions/readWorkingTreeStatus.md)                             | 读当前分支的工作树摘要（FR-004）。                                                                                             |
| [replayWorkingTree](/api/rx-plugin-working-tree/functions/replayWorkingTree.md)                                     | 用 `HEAD 投影 + 全部工作树单元` 重放出净状态                                                                                   |
| [restoreWorkingTree](/api/rx-plugin-working-tree/functions/restoreWorkingTree.md)                                   | 把业务表恢复成目标 commit 的数据，与 HEAD 的差异作为新的未提交变更写进工作树（FR-013、US-320）。                               |
| [selectRestoreReplayPath](/api/rx-plugin-working-tree/functions/selectRestoreReplayPath.md)                         | 选定「恢复到目标节点」要回退的那条确定性路径。                                                                                 |
| [toCapturedWrite](/api/rx-plugin-working-tree/functions/toCapturedWrite.md)                                         | 把一条变更日志折成一次待捕获的写                                                                                               |
| [trackWorkingTreeCommand](/api/rx-plugin-working-tree/functions/trackWorkingTreeCommand.md)                         | 跑一次命令，沿途发出 loading → success \| error。                                                                              |
| [trackWorkingTreeQuery](/api/rx-plugin-working-tree/functions/trackWorkingTreeQuery.md)                             | 跑一次查询，沿途发出 loading → success \| empty \| error。                                                                     |
