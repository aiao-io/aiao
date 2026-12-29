# @aiao/rx-plugin-working-tree

`@aiao/rx-plugin-working-tree` 为 `@aiao/rx` 提供**本地工作树与提交历史**：把「未提交的改动」与「提交历史」作为一等概念加进数据库——用户的编辑先落进工作树而不是直接改主数据，`status()` / `diff()` 查看摘要与逐条改动，`commit()` 一次性提交成快照，`discard()` 连同业务表一起整体退回 HEAD，`listCommits()` 读取当前分支的提交历史，`restore()` 把业务表恢复成历史版本的数据、差异记作未提交改动。

未装本包的库**零成本**——十三张系统表、写捕获、提交图编解码全部随包走，核心侧只留下装卸口与两道转交门。

## 能力范围

| 能力                       | 说明                                                                                                                                                                                   |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 写捕获                     | 用户编辑落进工作树而不是直接改主数据；库自己的簿记写入（`rx_change` 等）不被捕获                                                                                                       |
| `status()`                 | 当前分支的未提交摘要：条目数、三个捕获位（revision）、来源分布                                                                                                                         |
| `diff()`                   | 逐条未提交改动；`entity` / `transaction` 两种粒度，支持分页游标                                                                                                                        |
| `commit()`                 | 把工作树里的**全部**未提交单元提交成一次快照；CAS 落败走返回值而非异常                                                                                                                 |
| `discard()`                | 把工作树整体退回 HEAD，业务表逐行一起退回（见[放弃与恢复回写业务表](#放弃与恢复回写业务表)）                                                                                           |
| `listCommits()`            | 当前分支从 HEAD 沿父链可达的提交历史                                                                                                                                                   |
| `restore()`                | 把业务表恢复成一个可达历史提交的数据，与 HEAD 的差异作为**新的未提交变更**写进工作树；不移动 HEAD、不删历史                                                                            |
| `restoreSession()`         | 当前分支那个尚未结束的恢复会话                                                                                                                                                         |
| `commits$`                 | 每次 `commit()` **确实写入了新 commit** 时发一次 `{ commitId, branchId }`，供录制回放等订阅方关联提交                                                                                  |
| `switchBranch()`           | 切分支时可以要求「当前分支必须干净」「激活代际必须对得上」；挂在 `@aiao/rx-plugin-history` 的 `db.versionManager` 上                                                                   |
| `checkouts`                | 只读检出位：不切换分支、不动工作树，以只读方式打开另一条分支或当前分支上一个可达提交的完整数据（见[只读检出位](#只读检出位)）                                                          |
| `createBranchFromCommit()` | 从当前分支（或 `sourceBranchId` 指定的分支）历史里的一个提交建分支：HEAD 就是那个提交、工作树为空，不切换；`checkBranchFromCommit()` 先问建不建得了（见[从提交建分支](#从提交建分支)） |
| `importCommits()`          | 把服务端下发的一段提交原样写进当前分支、分支头快进到最后一个；支持多父的合并提交（见[导入与导出远端提交](#导入与导出远端提交)）                                                        |
| `exportCommits()`          | 列出当前分支某个提交之后的提交，交出与导入同一种交换记录，供上传                                                                                                                       |

## 用之前要知道的六件事

这六条不是注意事项的合集，是**六个会让人做错决定的地方**。放在用法前面，是因为其中三条在数据写进去之后就不可撤销了。

### 1. 提交能力是**数据库级**的显式开关，不是按实体、按分支的

`db.workingTree.enable()` 一次，整个库从此按工作树语义运行——所有实体、所有分支。没有「只让 `Article` 走工作树」，也没有「只在 `feature` 分支上启用」。

启用会在 `rx_migration` 里留下一行能力水位，**没装本插件的客户端从此拒绝连接这个库**（见下文「未认领能力守卫」）。因此这不是一个可以「先打开试试」的开关：库一旦启用，所有访问它的客户端都必须装上 `@aiao/rx-plugin-working-tree`，包括别人的、旧版本的、你控制不到的那些。v1 **没有 `disable()`**。

### 2. 工作树 ≠ 草稿缓存，两者不是同一层，也不互相替代

|          | 工作树（本包）                             | 草稿缓存（`@aiao/rx-plugin-workspace`） |
| -------- | ------------------------------------------ | --------------------------------------- |
| 内容     | **已经写进数据库**、但还没提交成快照的变更 | 编辑器里那份**还没保存**的 buffer       |
| 存放位置 | 主库的系统表，参与事务                     | 插件自己的 IndexedDB，**根本没进主库**  |
| 查询语义 | `find()` 读到的就是工作树里的值            | 查询看不见它                            |
| 丢失后果 | 用户已保存的工作没了                       | 用户没保存的输入没了                    |
| 生命周期 | 直到 `commit()` 或 `discard()`             | 直到用户保存或丢弃                      |

这两层**不能合并成一层**：合并会让查询语义反转（未保存的 buffer 出现在查询结果里）、表达不了 modified / deleted，而且跨不过事务边界。所以「用户点了保存但还没提交」在工作树，「用户还没点保存」在草稿缓存，一个都不能少。

也因此本包的公开名字里**没有 `Workspace*` 前缀**——那个前缀已经属于草稿缓存，同前缀不同义比同名更容易骗过人。

### 3. `restore()` 是「把旧数据搬回业务表、差异记进工作树」，不是 checkout

`restore()` 读一个历史提交，把业务表恢复成那次提交刚完成时的数据，与 HEAD 的差异作为**新的未提交变更**写进当前工作树。做完之后：

- 列表与表单读到的已经是那次提交的数据；
- `HEAD` **一个字节都没动**；
- 历史**一条都没删**；
- 工作树是**脏的**，脏在普通条目上，与手写变更同表同形；
- 下一步是 `commit()`（把这次恢复变成一个新提交，新 HEAD 的数据就是那份数据）或 `discard()`（业务表退回 HEAD，当作没恢复过）。

**没有 detached HEAD、没有 `checkout()`**：`listCommits()` 返回的是**数据，不是可切换的位置**。只想看一眼另一条分支或一个历史提交，用[只读检出位](#只读检出位)：它把目标的数据建成一份只读快照，HEAD 与工作树都不动。

恢复目标必须在当前分支 HEAD 的可达父链上；够不到就是 `{ ok: false, reason: 'unreachable_target' }`，而不是异常。

### 4. 历史会**原样保留**敏感旧值——删除不等于删干净

提交历史是不可变记录。一个字段被写进过某次提交，它就永久留在那次提交的 `ChangeSet` 里：

- 之后把它改掉、清空、甚至把整行删掉，**都不会**动到历史里的那一份；
- `discard()` 丢的是工作树，不是历史；
- `restore()` 也不删历史（见上一条）。

所以：**不要把不该留痕的东西写进启用了提交能力的库**——密码、明文 token、一次性验证码、用户要求「删除」的个人数据。一旦提交，v1 没有任何公开 API 能把它从历史里抠掉（`commit()` 之外没有写入历史的入口，也没有改写历史的入口——这正是下面第 6 条的另一面）。

合规场景下把这一条读成「本库不适合直接存放需要 right-to-erasure 的字段」，而不是「提交前记得清一下」。

### 5. 加密边界：at-rest 契约延续，但加密不是访问控制

支持字段加密的后端上，提交、ChangeSet、工作树条目与恢复会话里的加密字段仍以 **versioned envelope** 落盘——持久化路径**不会**先解密再把明文写进新系统表。错误、摘要与 benchmark 报告里也不出现加密字段明文。

边界在这里：

- 加密保护的是**落盘的字节**。解锁之后读取照常返回明文业务值，工作树与历史也一样；
- 「历史保留敏感旧值」这条风险**不因为开了加密而消失**——加密只保证别人拿到数据库文件时读不出来，不保证合法用户读不出旧值；
- **at-rest 加密不能被第 4 条的风险提示替代，第 4 条也不能被加密替代**。两条各管一件事。

### 6. 不改写历史：没有 amend / rebase / squash / 强制推送

已经写进历史的提交，v1 **不提供任何改写入口**。没有 `amend`，没有 `rebase`，没有 `squash`，没有「修改提交信息」。

- CAS 落败丢掉的提交、被删分支留下的节点，行都还在库里，只是没有任何 ref 指向它们——「历史 ≠ `rx_commit` 全表」；
- 提交图损坏时守卫把分支置为 `corrupted_read_only` 并留下诊断，**不动 HEAD、不删记录**（FR-022）：自动回退到较早提交能让界面继续转，代价是用户的数据在他不知情时被换掉；
- v1 也**不提供 auto-baseline**（同步后自动把远端变化并入 HEAD）——那会造出「谁在什么时刻替用户提交了什么」的隐式历史。

### 另外：远端同步会产生 `origin = 'remote_sync'` 的未提交变化

这一条经常出乎意料，所以单独说：**远端同步拉下来的变更，和用户自己的编辑一样进工作树**，不自动进历史。

- 它们在 `status().byOrigin` 里计入 `remote_sync`，**不豁免**：`clean` 会因此变成 `false`，`entryCount` 会涨；
- 它们会被下一次 `commit()` 一并提交——`commit()` 提交的是工作树里的**全部**未提交单元，没有子集；
- 提交者是**这次 `commit()` 的 `authorId`**，不是远端那个作者。v1 刻意不伪造远端作者身份；
- 因此「一次同步之后工作树突然脏了」是**正常行为**，不是缺陷。要区分谁写的，读 `diff()` 每条的 `origin`；
- 推送被拒、本地退回远端的那一步也算 `remote_sync`。子分支一起退回时，即使当时没停在上面，切过去也看得到这些条目；
- 远端删掉一行时，本地外键跟着置空或删掉的子行也算在内，各有自己的条目。在别的分支上先拉到这条删除、再切过来的除外，子行会漏记。

如果界面上有「有未提交改动」的提示，记得它会被后台同步点亮。

### 另外：不进版本控制的数据

默认每个业务实体都进版本控制。例外只有四类，它们的变化不进 `status()` / `diff()` / `commit()`，`restore()` 也不会带回：

- `SyncType.QueryCache` 的实体：可从远端重建的缓存；
- 实体行上的 `remoteId` 与审计时间（`createdAt` / `updatedAt`）：同步与簿记字段，不表达用户意图；
- 插件在业务表上登记的派生索引列；
- 关闭变更日志（`@Entity({ log: false })`）的实体，如 storage 插件的文件元数据：它们不写变更日志，分支、历史与撤销本来就看不见它们。

关闭变更日志的实体可以与版本化实体在同一个事务里写；QueryCache 实体与其余实体混在一个事务里会被拒绝（`mixed_versioned_cache_transaction`）。

## 能力边界：绕过 adapter 的写入拦不住

写捕获只覆盖**经 adapter 的写路径与 adapter 公开的批量写方法**。下面这些**拦不住，v1 也不承诺拦得住**：

- 另一个进程直接打开同一个 SQLite 文件写入；
- 另起一个 PGlite 实例指向同一份数据；
- DevTools 里手写 SQL；
- 任何绕过 `@aiao/rx` 的外部数据库句柄。

这类写入不进工作树、不进历史、不会被 `status()` 看见，而且会让工作树与主数据之间的关系**静默失真**。

所以启用了提交能力的数据库有一条硬约束：**业务表只能经 Aiao 写入**。

这句话写在这里不是免责声明的注脚——**不假装拦得住比拦不住更重要**。一道号称拦得住却拦不住的门禁，会让人把「没报错」当成「没被绕过」，而真正被绕过的那次同样不报错。

## 安装

```bash npm2yarn
npm install @aiao/rx-plugin-working-tree
# 框架绑定（按需选其一）
npm install @aiao/rx-plugin-working-tree-angular
npm install @aiao/rx-plugin-working-tree-react
npm install @aiao/rx-plugin-working-tree-vue
```

peer dependencies：`@aiao/rx`、`rxjs`；框架绑定另需对应的 `@aiao/rx-angular` / `@aiao/rx-react` / `@aiao/rx-vue`。

:::info `switchBranch()` 还要装历史插件
下文「切分支的前置条件」用的 `db.versionManager` **不是本包挂的**，也不在 core 里——它由
`@aiao/rx-plugin-history` 在连接纪元内挂载（见[分支管理](../../collaboration/branch.md)与[历史与同步拆包](../../migration/history-sync-plugins.md)）。

只用工作树与提交（`status()` / `diff()` / `commit()` / `discard()` / `listCommits()` / `restore()`）**不需要**它；
要用 `switchBranch()` 的那两道前置，就得把它一起装上、一起 `use()`：

```bash npm2yarn
npm install @aiao/rx-plugin-history
```

没装时 `db.versionManager` 是 `undefined`——core 不做 fallback 兜底。
:::

## 注册插件

```typescript
import { AiaoRx } from '@aiao/rx';
import { aiaoRxPluginWorkingTree } from '@aiao/rx-plugin-working-tree';

const db = new AiaoRx(config);
db.use(aiaoRxPluginWorkingTree); // ← 必须在 connect() 之前
await db.connect('sqlite-wasm');

await db.workingTree.enable(); // 既有库上是一次迁移，新库上是一次幂等确认
```

要用 `switchBranch()` 的两道前置，再把历史插件一起 `use()` 上——`db.versionManager` 由它挂载，本包只往上加前置：

```typescript
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';

db.use(aiaoRxPluginWorkingTree);
db.use(aiaoRxPluginHistory);
```

:::warning
**`use()` 必须排在 `connect()` 之前。** 本插件声明 `system`（`AiaoRxSystemContribution`），
宿主要在建表之前读走它的实体、初始行与迁移；`connect()` 之后再 `use()` 已经赶不上建表，
核心会当场抛错而不是静默跳过。
:::

`db.workingTree` 是**非可选**成员，由 `declare module '@aiao/rx'` 增广而来：装了本包才存在这个入口，没装时 `db.workingTree` 是编译错误，而不是运行期的 `undefined`。能力未启用时它照样在，但每个方法以 `commit_capability_disabled` 拒绝。

## 启用能力

`enable()` 是**幂等**的：既有库上翻能力位并给每条本地分支补根节点（同一个事务），新库上是一次确认。之后本进程从下一次写开始捕获进工作树；这一笔启用本身属于 HEAD，不属于工作树。

```typescript
await db.workingTree.enable();
console.log(await db.workingTree.isEnabled()); // true
```

未启用时调用其余成员会抛 `WorkingTreeCapabilityDisabledError`（`code: 'commit_capability_disabled'`）——这是「还没启用」，出路是 `enable()`；与「启用了但版本对不上」（`UnsupportedAiaoRxSystemVersionError`，出路是升客户端或跑迁移）是两件事。

## 状态与改动

### `status()`

零参——摘要问的是「当前分支现在怎么样」，而当前分支由 active 分支唯一确定。

```typescript
const status = await db.workingTree.status();
console.log(status.entryCount, status.clean, status.byOrigin);
```

返回 `WorkingTreeStatus`：

| 字段                  | 类型                         | 说明                                           |
| --------------------- | ---------------------------- | ---------------------------------------------- |
| `branchId`            | `string`                     | 当前 active 分支 id                            |
| `entryCount`          | `number`                     | 未提交条目数                                   |
| `clean`               | `boolean`                    | 没有未提交条目                                 |
| `restoring`           | `boolean`                    | 有未结束的恢复会话，且捕获的 revision 仍对得上 |
| `conflicted`          | `boolean`                    | 有未结束的恢复会话，但捕获的 revision 已经分叉 |
| `byOrigin`            | `WorkingTreeOriginBreakdown` | 条目按来源分布；`remote_sync` **不豁免**       |
| `activationRevision`  | `number`                     | 捕获位之一：分支激活 revision                  |
| `headRevision`        | `number`                     | 捕获位之一：HEAD 推进 revision                 |
| `workingTreeRevision` | `number`                     | 捕获位之一：工作树 revision                    |

三个 revision 字段缺一不可：它们恰好是 `commit()` / `discard()` 要求调用方捕获的那三个位。少给一个，调用方就永远构造不出一次不会撞 `CommitConflict` 的提交。

### `status$`：随写入更新的状态流

`status()` 是一次性读取；要让「未推送 N 条」跟着每次写入变，订阅 `status$`（US-330）：

```typescript
const subscription = db.workingTree.status$.subscribe(status => {
  console.log(status.entryCount, status.byEntity); // byEntity：按实体的未提交条数
});
```

- 订阅时推一次；之后本库的每次实体写入（保存、撤销、切分支、导入，以及网关从**同一个库的其他标签页**转发来的写入）与经本入口的 `commit()` / `discard()` / `restore()` / `importCommits()` / `enable()` 之后重读，内容变了才推。同一轮里的多次触发合成一次读。
- 推送的是 `WorkingTreeLiveStatus`：`status()` 的全部字段加 `byEntity`，未提交条数与同一时刻 `status().entryCount` 相同。
- 另一个标签页里的 `commit()` 不写变更日志、网关不转发，本标签页要等下一次写入或命令才跟上。
- 未启用的库上以 `WorkingTreeCapabilityDisabledError` 结束；读失败同样结束这条流，重新订阅即重试。
- 两条连接开同一个 IndexedDB 库时，一边保存到另一边推出新状态的时限用例按 2 秒断言（`packages/rx-adapter-wa-sqlite/src/__tests__/working-tree-status-cross-connection.spec.ts`）。

### `branchSummary(baseBranchId)`：全部分支的汇总

一次读出全部本地分支的头、未提交条数，以及相对 `baseBranchId` 的领先与落后提交数（US-330）：

```typescript
const { branches } = await db.workingTree.branchSummary('main');
for (const branch of branches)
  console.log(branch.branchId, branch.headCommitId, branch.entryCount, branch.ahead, branch.behind);
```

- 分支表没有另外的名称列，`branchId` 就是名称；`entryCount` 与切到那条分支后的 `status().entryCount` 相同。
- 领先落后只比本地分支；与远端比由使用方的协议提供。
- 成本：分支、分支头与工作树状态各一次整表读；领先落后按 git 的 `paint_down_to_common` 从两个头往下涂色，读到的提交数约等于各分支与基准分叉之后的提交数，不随公共历史长度增长。前提是父提交的创建时间不晚于子提交，时钟回拨时可能把公共提交算进领先或落后（与 git 没有提交图世代号时的局限相同）。

### `diff(options?)`

只有一条 diff 轴：`HEAD ↔ 工作树`。没有 `from` / `to` / `ref` 入参，也不收 `branchId`。

```typescript
const diff = await db.workingTree.diff({
  granularity: 'transaction', // 'entity' | 'transaction'，默认 'entity'
  entities: ['Article'], // 只看这些实体；空数组 = 一个都不看
  limit: 50, // 不给即一次给全
  cursor: diff.nextCursor // 分页续读
});
```

返回 `WorkingTreeDiff`：`branchId`、`baseHeadCommitId`（分支还没有任何提交时为 `null`）、`workingTreeRevision`、`granularity`、`entries`（实体粒度行）、`transactions`（事务粒度组）、`nextCursor`（到末尾为 `null`）。两种粒度互斥：实体粒度下 `transactions` 恒为空数组，反之亦然。

`WorkingTreeDiffEntry` 与 `CommitChangeSet` 的列逐一对齐——提交时这批单元原样变成变更集：`unitId`、`transactionId`（单次 `save()` 为 `null`）、`namespace`、`entity`、`entityId`、`operation`、`patch`、`inversePatch`、`origin`（`'local' | 'remote_sync'`）。

`patch` / `inversePatch` 是落库形态：`bigint` / `binary` 列是 `{ $rxdbChangeValue: … }` 包装，加密列是信封字符串。要原值就读业务行；提交之后 `commitChanges()` 给的是还原好的值。

## 提交与丢弃

### `commit(message, options)`

把当前分支工作树里的**全部**未提交单元提交成一次快照。恰好两个位置参数：没有 selection 入参，也没有可选的第三参。写 commit 与清空工作树在同一个事务里。

```typescript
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

if (result.ok) {
  console.log('已提交', result.commitId, result.changeSetCount, '个单元');
} else {
  // 别人先提交了：conflict 里带着新的 revision，重读 status 后重试即可
  console.warn(result.conflict);
}
```

| 入参字段（`CommitOptions`，全部必填） | 说明                                                                                                                                                                     |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `expectedBranch`                      | 捕获时的 active 分支**令牌**：`{ branchId, activationRevision }`——只认 `branchId` 的话，`main → feature → main` 一个来回之后令牌又「对上了」，而这中间工作树已经换过两轮 |
| `expectedHeadRevision`                | 捕获时的 HEAD 推进 revision                                                                                                                                              |
| `expectedWorkingTreeRevision`         | 捕获时的工作树 revision                                                                                                                                                  |
| `authorId`                            | 提交作者；落进不可变历史的 `Commit.author`                                                                                                                               |
| `operationId`                         | 调用方的操作 id；同一次逻辑提交的重试必须带同一个值（幂等键）                                                                                                            |

返回 `CommitResult`——判别位是 `ok`：

- `ok: true`：`commitId`（新提交 id）、`changeSetCount`（变更单元数）、`headRevision`（推进后的 HEAD revision）
- `ok: false`：`conflict`（`CommitConflict`），本次提交一个字节都没落地

### CAS 与 `CommitConflict`

三个捕获位（分支身份、HEAD revision、工作树 revision）是提交的 CAS 凭据。任何一个对不上，提交落败并返回：

```typescript
interface CommitConflict {
  kind: 'working_tree_revision' | 'head_revision' | 'activation_revision';
  expected: number; // 调用方捕获的值
  actual: number; // 事务里读到的当前值
  branchId: string; // 当前 active 分支 id
}
```

落败走**返回值而不是异常**——CAS 冲突是并发编辑的正常出口，不是错误。三种 `kind` 的出路是同一条：重新 `status()`、让用户复核、再提交一次。`conflict` 不入库，也没有「清除冲突」的 API。

### `discard(options)`

把当前分支的工作树整体退回当前 HEAD。恰好一个必填位置参数（同 `WorkingTreeCredentials`）。

```typescript
const status = await db.workingTree.status();

const result = await db.workingTree.discard({
  expectedBranch: {
    branchId: status.branchId,
    activationRevision: status.activationRevision
  },
  expectedHeadRevision: status.headRevision,
  expectedWorkingTreeRevision: status.workingTreeRevision
});

if (result.ok) {
  // result.discardedCount：本次丢掉的单元数；0 即语义 no-op（工作树本来就是干净的）
} else {
  console.warn(result.conflict);
}
```

丢弃之后业务表逐行等于 HEAD：新建的行删掉、改过的行改回去、删掉的行插回来（含多对多中间表与加密字段）。回写与删条目、推 revision 在**同一个事务**里，任何一步出错整笔回滚，业务表、工作树与 revision 一起停在丢弃之前。工作树本来就干净时它是真正的 no-op：一条写语句都不发，revision 不涨。回写的细节与边界见[放弃与恢复回写业务表](#放弃与恢复回写业务表)。

已知限制：启用提交能力之前在别的分支上拉到、当前分支还没拉过的记录，当前分支拉到它时会记成新增；这时 `discard()` 会把它从本机删掉，下次推送还会删到远端。避开的办法：每条分支切过去之后，先拉完、提交一次，再用 `discard()`；一次提交只对当前分支，和之后从它的最新状态分出的分支有效。提交之后也不要用 `restore()` 整个恢复到这之前的提交。

### `listCommits(options?)`

当前分支从 HEAD 沿完整父链可达的提交历史。与 `status()` / `diff()` 同样不收 `branchId`。

```typescript
const page = await db.workingTree.listCommits({
  limit: 20, // 从 HEAD 端起最多返回多少条；不给返回整条可达历史
  since: new Date('2026-01-01'), // 数据库时间下限
  until: new Date('2026-09-01'), // 数据库时间上限
  entity: 'Article' // 只要动过这个实体的提交
});
```

返回 `CommitLogPage`：`branchId`（恒为读取时刻的 active 分支）、`headCommitId`（一次都没提交过时为 `null`）、`entries`（**子先于父**：线性历史上就是最新在前）。一次都没提交过的库是 `entries` 为空的一页——这是**有语义的空**，不是错误。

`CommitLogEntry` 是 `Commit` 实体列的一个子集：`commitId`、`parentIds`、`firstParentId`（根节点为 `null`）、`kind`（`'normal' | 'merge' | 'baseline' | 'branch_baseline'`：`merge` 是导入的合并提交，后两者是系统根节点，不是用户提交）、`message`、`authorId`、`createdAt`、`changeSetCount`。`operationId` 与 `contentFingerprint` 被刻意挡在历史列表之外——实体是存储细节，历史不可变不靠口头约定；要交换提交，用[导出](#导入与导出远端提交)那份带指纹的交换记录。

有合并提交时，顺序按「从 HEAD 逐层回溯的发现序（第一父在前），再修成拓扑序」：一个提交只在它全部可达子提交都列出之后才列出，所以任何祖先都不会排到它的子前面；没有合并的历史上这与时间倒序逐个相同。见过合并之后 `limit` 要先走完整条可达图再截断，线性历史照旧在收够 `limit` 条时提前停。

> 历史 ≠ `rx_commit` 全表：CAS 丢掉的提交与被删分支留下的节点，行都还在，但没有任何 ref 指向它们。

### `commits$`

每次 `commit()` **确实写入了新 commit** 时同步发出一次 `WorkingTreeCommitEvent`（`{ commitId, branchId }`）。发出时事务已提交、`commit()` 的 Promise 还没 resolve，所以 `await commit()` 之后订阅者一定已经收到，回调里 `listCommits()` 也一定读得到这个 `commitId`。

```typescript
db.workingTree.commits$.subscribe(({ commitId, branchId }) => console.log(branchId, commitId));
```

- **不发**：`ok: false`（凭据冲突 / CAS 落败）、抛错、同一 `operationId` 的幂等重放（它同样回 `ok: true`）、`enable()` 的基线、`restore()` / `discard()`、`importCommits()` 导入的提交（它们本就来自服务端，上传逻辑再收到一次就是回声）。按返回值自己判断的话，幂等重放会被记两次。
- 载荷只有这两个关联键；消息、作者等用 `commitId` 去 `listCommits()` 读落库后的真值。
- 订阅者抛错不影响 `commit()` 的返回值，也不影响其他订阅者。
- 不经启用门禁：未启用提交能力的库上也能订阅，只是永远不发。流不 `error`、不 `complete`。

[`@aiao/rx-plugin-replay`](../rx-plugin-replay/README.md) 靠它在录像时间轴上写 commit 标记。

## 恢复历史版本

### `restore(target, options)`

把一个可达历史提交的内容作为**新的未提交变更**写回当前工作树。**恰好两个必填位置参数**，与 `commit()` 同形——`options` 做成可选的话，「缺省时由本次调用内部读 revision」就成了合法用法，而内部读到的恒等于当前值、CAS 永远命中。

```typescript
const status = await db.workingTree.status();

const result = await db.workingTree.restore(
  { commitId: 'commit-abc' }, // 缺省 entities = 与 HEAD 不同的全部行
  {
    expectedBranch: {
      branchId: status.branchId,
      activationRevision: status.activationRevision
    },
    expectedHeadRevision: status.headRevision,
    expectedWorkingTreeRevision: status.workingTreeRevision
  }
);
```

恢复之后业务表就是目标提交的数据，与 HEAD 的差异记成普通条目：目标上有、HEAD 上没有的行是插入，反过来是删除，两端都有但取值不同的是修改（只带取值不同的字段）。业务表回写与条目、会话在**同一个事务**里落库，中途出错整笔回滚。完整差异为空——目标就是 HEAD，或者两次提交之间改过又改回——是一次 no-op：不建会话、不涨 revision、业务表一行都不写。

`target.entities` 可以只点名一部分行（`{ namespace, entity, entityId }` 三段全给）：只把这些行恢复成目标时的数据，别的行留在 HEAD。这与「`commit()` 不能挑子集」不冲突，方向恰好相反：这里挑的是**要把哪些行恢复回去**，写完之后它们和手写变更一样是整棵工作树的一部分，下一次 `commit()` 照样全量提交。

返回 `WorkingTreeRestoreResult`，判别位是 `ok`：

| 出口                                       | 含义                                                                                                                      |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| `ok: true`                                 | `restoredCount`（写进工作树的条目数，即业务表上与 HEAD 不同的行数）、`sessionId`、`workingTreeRevision`；`0` 是 no-op     |
| `ok: false, reason: 'conflict'`            | 三个捕获位对不上；带 `conflict`，与 `commit()` 同形                                                                       |
| `ok: false, reason: 'dirty_working_tree'`  | 工作树不干净——先 `commit()` 或 `discard()`                                                                                |
| `ok: false, reason: 'incompatible_schema'` | 重放路径上有本客户端认不出的实体；带 `incompatible`（首个不兼容节点、重放方向、实体与版本 manifest，**不含 patch 内容**） |
| `ok: false, reason: 'unreachable_target'`  | 目标提交从当前 HEAD 够不到                                                                                                |
| `ok: false, reason: 'side_branch_target'`  | 目标提交只在某个合并提交带进来的侧枝上：它在历史里，但从这条分支的数据沿第一父链退不到它（见下文）                        |

历史浅导入的分支上还有一种 `beyond_shallow_boundary`（见[浅导入](#浅导入首次载入只取最近一段历史)）。

被拒成因**全部走返回值**，不是异常：它们都是用户随手点错一个历史条目就会走到的日常路径，而不是「库坏了」。被拒时持久状态**逐字节不变**。

兼容性预检发生在**任何持久写入之前**，覆盖整条重放路径上的**每一个**节点——不是只看目标节点：真正被读取并应用的是 HEAD 到目标之间每一个节点的 inverse patch，中间任何一个引用了本客户端不认识的实体，物化结果就已经错了，而目标节点自己干干净净。目标节点自己的单元不被读取，所以也不在预检范围内。

**重放路径只走第一父链。** 每个提交的 ChangeSet 是相对它**第一父**的增量（合并提交也一样），所以业务表在 HEAD 上等于「根 + 第一父链上每个 ChangeSet」，退回目标就是沿第一父链倒着撤。合并提交带进来的侧枝从没直接落到这条分支的业务表上——它们的影响已经折进了合并提交那一份增量——撤它们就是撤第二遍，所以侧枝上的目标单独拒绝为 `side_branch_target`。要那份数据：它有分叉点时（在本库某条分支上提交过）用 `createBranchFromCommit()` 从它建分支；导入进来、只作为侧枝入库的提交没有分叉点，要由服务端处理。只读检出位的提交视图同一口径（`WorktreeUnavailableError` 的 `reason` 同名）。

### 放弃与恢复回写业务表

`discard()` 与 `restore()` 都先改工作树（删条目 / 写差异条目），再在同一个事务里把业务表对齐成「HEAD + 条目」。这一步是一次登记过的受信写（epic-006「受信调用点登记表」#13 / #14），有四点要知道：

- **回写进变更日志。** 它是当前分支上的一次普通写入：切分支按变更日志撤、按变更日志放，所以丢弃或恢复之后切走再切回来，读到的仍是回写之后的数据；同步插件会把它推上远端；它在撤销栈里是一步——撤销一次丢弃，就是把草稿取回来，取回来的改动重新进工作树；它也像任何新写入一样作废 redo 栈。
- **回写本身不进工作树。** 条目由命令自己写，回写不会被再捕获一次，`entryCount` 与 revision 只跟着命令走。
- **远端同步来的条目一并退回。** 工作树不按来源豁免（`origin = 'remote_sync'` 也会被丢掉），退回同样会被推上远端，等于用本地 HEAD 的值覆盖远端那次修改；不想这样就先 `commit()` 再丢。
- **簿记字段不跟着回写。** `remoteId` 与审计时间（`createdAt` / `updatedAt`）不进版本控制，改回去的行保持它们的现值、`updatedAt` 记成回写那一刻；`createdBy` / `updatedBy` 与声明成只读的字段，UPDATE 回写写不回去（撤销与切分支同样如此），被插回来的行则整行取自 HEAD。

可写检出位上走的是同一条路：回写落在那套影子表上、记在持有分支名下，主检出位一张表都不碰。

> 0.0.28 及更早版本的 `discard()` 只清工作树、业务表停在原值，`restore()` 只写条目、业务表不动。升级与迁移见[放弃与恢复回写业务表的迁移](../../migration/working-tree-discard-restore.md)。

### `restoreSession()`

当前分支那个尚未结束的恢复会话；没有就是 `null`。与 `status()` / `listCommits()` 一样**不收 `branchId`**——会话恒属当前 active 分支。

```typescript
const session = await db.workingTree.restoreSession();
// { id, branchId, targetCommitId, status } | null
```

会话是**一行库表，不是一个内存字段**：跨标签页与刷新之后，「这次恢复来自哪个提交」必须还能问出来。

「这次恢复还成不成立」不在这个入口回答，那是 `status()` 的两位：

- `restoring: true` —— 有未结束会话，且捕获的 revision 仍对得上；
- `conflicted: true` —— 有未结束会话，但捕获的 revision 已经分叉。

`conflicted` 的会话**不是**空会话：它仍占着唯一索引，仍拦着下一次恢复。

## 切分支的前置条件

### `db.versionManager.switchBranch(branchId, options?)`

切分支挂在 `db.versionManager` 上，不在 `db.workingTree` 上——分支属于 `@aiao/rx-plugin-history`，工作树只是给它**加了两道可选前置**。

因此本小节的每一行都以「装了历史插件」为前提：没 `use(aiaoRxPluginHistory)` 时 `db.versionManager` 是 `undefined`，报错报在读槽位那一行，与前置条件无关。

```typescript
// 无条件切换：与没装本插件时逐字节一致
await db.versionManager.switchBranch('feature');

// 当前分支必须干净，否则抛 WorkingTreeDirtyError
await db.versionManager.switchBranch('feature', { requireClean: true });

// 激活代际必须对得上，否则抛 StaleActiveBranchError
await db.versionManager.switchBranch('feature', {
  expectedActivationRevision: status.activationRevision
});
```

| 字段                         | 说明                                                     |
| ---------------------------- | -------------------------------------------------------- |
| `requireClean`               | 缺省 / `false` = 不表态；`true` 时当前分支非空就拒绝切换 |
| `expectedActivationRevision` | 提供时，激活代际与库里的对不上就拒绝切换                 |

两个字段都是**可选**的，而且**不传就是不传**：一个条件都没提出时，这条路径一条语句都不发——不是「读了再忽略」。`requireClean: false` 与不传是同一件事。

**被拒走异常，不走返回值**——这与 `commit()` / `restore()` 恰好相反，理由是那一刻分支**根本没切**，没有任何结果可以交给调用方：

```typescript
import { WorkingTreeDirtyError } from '@aiao/rx-plugin-working-tree';

try {
  await db.versionManager.switchBranch('feature', { requireClean: true });
} catch (error) {
  if (error instanceof WorkingTreeDirtyError) {
    // error.branchId / error.entryCount：「main 上还有 2 条未提交改动，先提交或丢弃」
  }
}
```

v1 **没有自动 stash，也不携带脏工作树跨分支**：工作树属于分支，切过去看到的是**那条**分支的工作树。

另一道前置不受 `requireClean` 控制：**目标分支的提交图必须完整**。它单独判、单独抛，`requireClean: false` 关不掉它——否则历史子系统的回放路径就能切进一份重放不出来的历史。

## 从提交建分支

### `createBranchFromCommit(branchId, commitId, options?)` 与 `checkBranchFromCommit(commitId, options?)`

从当前分支历史里的一个提交建一条分支（US-314 阶段 A），与 git 的 `git branch <name> <commit>` 同义：新分支的 HEAD 就是那个提交，与原分支共享它之前的历史；工作树为空；切过去读到的是那次 `commit()` 刚完成时的业务表。当前分支一格都不动，它的未提交改动留在原地。

**只建不切**——GitHub Desktop 的「Create branch from commit」建完会检出新分支，那一步由调用方接着调 `switchBranch()`：

```typescript
const check = await db.workingTree.checkBranchFromCommit(commitId);
if (!check.ok) {
  // check.reason：'unreachable_target' | 'beyond_shallow_boundary' | 'fork_point_unknown' | 'history_rewritten'
}

const result = await db.workingTree.createBranchFromCommit('fix/login', commitId);
if (result.ok) {
  await db.versionManager.switchBranch(result.branch.id, { requireClean: true });
}
```

`checkBranchFromCommit()` 不写任何东西，给界面在要名字之前先问一句；两次调用之间库可能变了，`createBranchFromCommit()` 会重判。被拒的成因都走**返回值**：

| `reason`             | 含义                                                                                           |
| -------------------- | ---------------------------------------------------------------------------------------------- |
| `unreachable_target` | 提交不在当前分支 HEAD 的可达父链上，与 `restore()` 同名同义                                    |
| `fork_point_unknown` | 提交没有记下分叉点：分叉点表出现之前的提交，或 metadata-only 分支首次物化写下的基线            |
| `history_rewritten`  | 提交之后有过撤销或重做，改动了新分支要继承的那段变更日志，切过去读到的已经不是那次提交时的数据 |

历史浅导入的分支上还有一种 `beyond_shallow_boundary`，与 `restore()` 同名同义（见[浅导入](#浅导入首次载入只取最近一段历史)）。

**提交时所在的分支已经删掉**：提交还在源分支（缺省为当前分支）的历史里（例如用 `importCommits()` 导入过），就照样能从它建分支。插件在源分支的变更日志里找数据与那次提交完全相同的位置，新分支从那里分叉；找不到就拒绝，不会建出数据对不上的分支：

- 导入进来的变更被撤销过，是 `history_rewritten`，重做之后又能建；
- 提交只经合并侧枝可达，是 `fork_point_unknown`；
- 它之后**导入**的提交改过加密列，也是 `fork_point_unknown`：导入时密文会重新生成，不解密就判不出是不是同一个值。

能力未启用、提交图损坏、分支 id 不可用或本地 / 远端已有同名分支，**抛错**，与 `createBranch()` 同文案。

**从非激活分支的提交建分支**：`options.sourceBranchId` 指定判可达性的分支（缺省是当前激活分支），提交须在它的 HEAD 沿全部父链可达，损坏守卫与浅边界也在它上面判；源分支不存在时抛错。拉取把远端提交导入非激活的主干镜像（见[导入到非激活分支](#importcommitstobranchbranchid-commits-options导入到非激活分支)）之后，从它的新头建工作分支不必先切过去（US-332）：

```typescript
const created = await db.workingTree.createBranchFromCommit('work-2', landedHead, { sourceBranchId: 'main' });
if (created.ok) await db.versionManager.switchBranch(created.branch.id);
```

分叉点在提交时与提交同一事务记下（`rx_commit_fork_point`）：新分支挂在提交所在的分支上，在那一刻它停下的变更处分叉，数据由变更日志沿谱系折叠出来。两点与切分支今天的行为一致，要心里有数：

- **不进变更日志的写会被带上**：提交之后的拉取、过期清理关着触发器写业务表，切换不会撤掉它们，新分支也就带着它们。
- **建完之后再在父分支上撤销分叉点之前的变更**，新分支的数据跟着变，与任何一条子分支一样。

## 导入与导出远端提交

把服务端下发的提交**原样**写进本地分支：提交 id、父链、种类、作者、消息、时间与内容指纹都不变，分支头快进到最后一个导入的提交；之后本地的 `commit()` 以它为父继续（US-319）。导出侧交出同一种记录，一台设备导出、服务端认可之后，原样交给另一台设备导入。推送协议、服务端与权威裁决不在本插件里：Supabase 上的平台实现是 [`@aiao/rx-plugin-team`](https://github.com/aiao-io/aiao/blob/main/packages/rx-plugin-team/README.md) 的「提交图的远端交换」（US-321：上传经命令入口按预期头比较交换、校验父链、作者与内容指纹，下载按页、父先于子，原样交给本节的 `importCommits()`）；自己写服务端时要的校验与指纹复算不必另写，见下文「服务端：`./exchange` 子路径」。

### `importCommits(commits, options)`

```typescript
const status = await db.workingTree.status();
const result = await db.workingTree.importCommits(batchFromServer, {
  expectedBranch: { branchId: status.branchId, activationRevision: status.activationRevision },
  expectedHeadRevision: status.headRevision,
  expectedWorkingTreeRevision: status.workingTreeRevision
});
if (!result.ok) console.warn(result.reason);
```

签名：`importCommits(commits: readonly CommitExchangeRecord[], options: CommitImportOptions): Promise<CommitImportResult>`。`CommitImportOptions` 就是三个捕获位，与 `discard()` / `restore()` 同一组——HEAD 那条比较交换卡在 `expectedHeadRevision` 上。

**批次的形状**（不合就是 `invalid_batch`）：

- 按**拓扑序**排：每个提交的父要么本库已有，要么在批次里排在它前面；
- **最后一个就是新头**，其余每个都是它的祖先（沿全部父链）；
- **全部父都要在**：合并提交的第二父（被合并进来的任务分支头）本地没有，就得在同一批里排在前面，缺了整批拒绝（`missing_parent`）。不收「浅」父——损坏守卫把「可达父链指向读不回来的提交」判成损坏，收下一个浅父就是亲手写进一处损坏；
- 每条记录按种类：`normal` 至多一个父、要作者与消息、至少一个单元；`merge` 两个及以上互不相同的父、要作者与消息、单元可以为空（只记祖先关系的合并）；`baseline` / `branch_baseline` 没有父、没有作者、没有单元。

**快进的判定**——从新头沿**第一父链**往回走：

1. 走到当前头：当前头之后的那一段依次叠到业务表上，分支头快进到新头；
2. 走到根也没碰到当前头：只有当前分支是**空分支**时接受——HEAD 为空（还没有根）或是一个系统根节点（启用时写下的基线 / 建分支写下的分支基线），且这条分支受版本控制的业务表一行都没有。第二台设备第一次导入就是这个形状：链从服务端那一份根开始，本机的基线被换掉。链根代表空状态，所以**第一台设备要在空库上启用**（`enableIfEmpty()`），否则它的基线下压着的存量数据不在任何提交里，别的设备导入后拿不到；
3. 都不是：新头已经在当前分支的历史里（同一批再导入一次、导入之后又本地提交过）就是什么都不做的成功；否则 `not_fast_forward`。

**快进只沿第一父链判定**：当前头只是新头的**非第一父**祖先时同样是 `not_fast_forward`——服务端要以本机当前头为第一父建合并提交，ChangeSet 是合并结果相对那个第一父的增量（与 `git diff M^1 M` 同义）。两台设备并发提交、服务端合成一个合并提交时，只有头在第一父那一侧的设备能直接快进；另一侧的设备不改写历史也能收敛：从两条线的分叉点 `createBranchFromCommit(newBranchId, forkCommitId)` 另起一条分支、`switchBranch()` 过去，再导入同一批（分叉点在合并提交的第一父链上），之后在新分支上继续工作。这条恢复路径在一致性套件里有用例。

**前像核对**：叠业务表之前，按第一父链的顺序把要叠上去的每个单元在内存里走一遍，核对它写之前的那一行——`insert` 时这一行必须不在；`update` / `delete` 时这一行必须在，且 `inversePatch` 覆盖的每个参与比对的列都与叠到它时的值相等。「叠到它时」是导入之前的业务表叠上批次里排在它前面的那些单元之后的样子，所以后一个提交的前像对的是前一个提交叠完之后的那一行。任一单元对不上，整批 `precondition_mismatch`、零写入：服务端按一份与本机不同的数据算了增量时，叠上去本不会报错（打空的 UPDATE / DELETE 静默落空，打在旧值上的 UPDATE 拼出一个谁都没见过的组合），两台设备会就此静默分叉。参与比对的是跟踪的业务列，以下几类不比：簿记字段（`remoteId` / `createdAt` / `updatedAt`）与插件登记的派生索引列——与捕获层判 untracked 同一个口径；readonly 列（`createdBy` / `updatedBy` 与声明为只读的列）——叠上去的 UPDATE 不写它们，它们在导入设备上本就不随远端收敛；加密列——信封带随机数、叠业务表时会被重新加密，逐字节永不相等，比明文又要解密，而跨设备的信封本就解不开（那种导入在叠业务表时抛错、整笔回滚）。认不出的列判成对不上。业务行按列类型与单元放到同一个刻度上比：布尔认 `0` / `1`，时刻按毫秒，`bigint` 按十进制文本，字节按 hex，JSON 列解析之后深比较。服务端拼合并提交时，`inversePatch` 必须是第一父那一份数据上的值。

**合并提交**以 `kind: 'merge'` 入库；第一父链上新到的提交（含合并提交）依次把 ChangeSet 叠到业务表上，侧枝提交只作为历史节点入库、不落业务表。

**幂等**：判同一性只看 id 与内容指纹。本库已有且指纹相同就跳过（保留本地那一份时间，历史不改写）；已有而指纹不同是 `commit_id_conflict`。时间不进指纹，也不进这条判定。已有的提交落没落到**本分支**的业务表看的是可达性：一个在别的分支上提交过、被服务端快进进主线的提交，在本分支上照样叠一遍它的 ChangeSet。

返回 `CommitImportResult`，被拒的每一种都是**返回值**，持久状态逐字节不变：

| 出口                                         | 含义                                                                                                                                                                                                                                                                                    |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ok: true`                                   | `headCommitId`、`headRevision`（快进了一次就加一）、`importedCount`（新写入的节点数）、`appliedCount`（叠到业务表上的提交数）；两个计数都是 `0` 即 no-op                                                                                                                                |
| `ok: false, reason: 'conflict'`              | 三个捕获位对不上，或 HEAD 的 CAS 落空；带 `conflict`                                                                                                                                                                                                                                    |
| `ok: false, reason: 'not_main_checkout'`     | 挂在可写检出位上——只有主检出位同步                                                                                                                                                                                                                                                      |
| `ok: false, reason: 'dirty_working_tree'`    | 工作树有未提交条目或未结束的恢复会话：先 `commit()` 或 `discard()`                                                                                                                                                                                                                      |
| `ok: false, reason: 'invalid_batch'`         | 批次形状不对；带 `problem`（`empty_batch` / `invalid_commit_id` / `duplicate_commit` / `invalid_kind` / `invalid_parents` / `invalid_message` / `invalid_author` / `invalid_created_at` / `invalid_units` / `invalid_unit` / `not_topological` / `unreachable_from_head`）与 `commitId` |
| `ok: false, reason: 'unsupported_entity'`    | 带 `problem`：`unregistered`（本客户端没注册这个实体）、`untracked`（不受版本控制）、`synced`（走通用同步推送，见下）；与 `commitId` / `namespace` / `entity`                                                                                                                           |
| `ok: false, reason: 'fingerprint_mismatch'`  | 某个提交按内容复算的指纹与它声明的不符；带 `commitId`                                                                                                                                                                                                                                   |
| `ok: false, reason: 'commit_id_conflict'`    | 本库已有同 id 的提交，内容不同；带 `commitId`                                                                                                                                                                                                                                           |
| `ok: false, reason: 'missing_parent'`        | 某个提交的父既不在本库、也不在批次里排在它前面；带 `commitId` / `parentId`                                                                                                                                                                                                              |
| `ok: false, reason: 'not_fast_forward'`      | 当前头不在新头的第一父链上，且当前分支不是空分支；带此刻的 `headCommitId`                                                                                                                                                                                                               |
| `ok: false, reason: 'precondition_mismatch'` | 某个要叠上去的单元写之前的那一行与本机业务行对不上（见上「前像核对」）；带 `commitId` / `unitId` / `namespace` / `entity` / `entityId` / `operation`，不带字段值                                                                                                                        |

**抛错**而不是返回的：能力未启用、提交图损坏、某个加密列里躺着明文（`CommitEncryptedAtRestError`，与本地提交同一道门）、补丁里有落不进 JSON 列的值、以及叠业务表这一步本身失败（存储约束、解不开的加密信封）——最后这类在同一个事务里整笔回滚，一个字节都不留。

**业务表回写**是一次登记过的受信写（epic-006「受信调用点登记表」#15，入口是投影重写），三点要知道：

- **导入的变化不进工作树**：工作树前后都是 clean，导入的提交已经是提交了；
- **开着触发器写，进变更日志**：切分支按日志撤、按日志放，所以导入之后切走再切回来读到的仍是导入的数据；分支对比与合并预览、从导入的提交建分支读的也是日志；整次导入是撤销栈上的一步，撤销它会把业务表退回导入之前，退回的改动落成相对新 HEAD 的未提交条目；
- **导入与通用实体同步不能同时用在同一批实体上**：变更日志里的这些行对同步插件而言就是待推送的本地变更，会被当成本机编辑推回去。所以导入拒绝写任何走 changelog 推送的实体（同步类型为 `full` / `filter`，`unsupported_entity` / `synced`）；用导入交换的实体配成不同步（`SyncType.None`）。

另外两条边界：

- **加密列**：信封绑在写下它的那个库的密钥环身份（kid）上，同一份密钥在两个库里也是两个 kid。另一台设备导入时解不开，叠业务表这一步抛错、整笔回滚。跨设备交换加密列要先有共享的密钥环，不在本插件的范围里；
- **跨后端**：单元是写下它的那台设备的落库形态（布尔、日期在 JSON 里的写法随后端不同），叠业务表时由本机适配器按列类型转换。

#### 含互换的提交导入不了

同一个提交里几条记录互换、轮换或接力同一个唯一值，别的设备照样导入得进来，全新的设备也一样。互换或轮换导入不了的，都是那条唯一索引被复合外键引用，并且：

- 几列都给不出临时值，例如都是枚举或布尔，或者 CHECK 不收临时值；
- 或者给得出临时值的那一列还在另一条被引用的唯一索引里，那条索引上的值这次又不变；
- 或者互换的几条里有要删掉的；
- 或者外键引用的是同一张表，例如部门按编号记上级；
- 或者跟着它们改的别的记录过不了自己的约束，例如下级的 CHECK 不收临时值；
- 或者同一个提交里又有下级挂到换了手的编号上，而提交里有拉取来的改动，或者是 0.0.32 及更早的版本写的，看不出它该跟着原来的上级，还是挂到接手编号的那一条下面。

外键引用同一张表时，不是互换也可能导入不了：例如部门改了编号，又把旧编号给了它的上级。避开与绕过的办法和互换相同。

PGlite 上还有一种：本机有提交里没有的记录，用 `onUpdate: RESTRICT` 引用着它们原来的值，例如不进提交的表。先让这些记录清空或改挂到别处，导入之后再改回来，不用绕路。

导入不了时，`importCommits()` 抛 `AiaoRxUniqueHandoverError`，整批不写，本机停在导入之前。这个提交不进来，它后面的也进不来。产生它的设备提交时没有提示。

**事先避开：** 分两次提交。先把涉及的几条都改成临时值，提交一次；再改成最终的值，提交一次。只保存临时值、不提交没有用，提交里只有每条记录最后的样子。

**已经有这种提交：** 导入到非激活分支时不写业务表，所以能绕过去。本机已经有数据的设备这样做，全新的设备省掉第 2 步：

1. 从要导入的分支建一条临时分支，切过去。
2. 在临时分支上把涉及的几条都改成临时值，提交。
3. 用 `importCommitsToBranch()` 导入原来的分支，再切回去。数据是最终的值，临时分支可以删掉。

因为看不出下级该跟着谁而导入不了的，绕过去之后要核对下级：步骤都会成功，但下级可能挂到接手编号的那一条下面，挂错的要改回来。

```typescript
const trunk = (await db.versionManager.getCurrentBranch()).id;
await db.versionManager.createBranch('import-detour');
await db.versionManager.switchBranch('import-detour');
// 本机已经有数据的：在这里把涉及的几条改成临时值，保存并 commit()

const { branches } = await db.workingTree.branchSummary(trunk);
const { headRevision } = branches.find(branch => branch.branchId === trunk)!;
await db.workingTree.importCommitsToBranch(trunk, batchFromServer, { expectedHeadRevision: headRevision });
await db.versionManager.switchBranch(trunk);
await db.versionManager.removeBranch('import-detour');
```

以前的版本范围更大。把导入的设备升级到 0.0.33，已有的这些提交不用重新提交就能导入：

- **0.0.32：** 被复合外键引用的索引上，互换和轮换都导入不了。用表达式、生成列、`method` 或 `dialects` 声明的索引上，互换、轮换和一部分接力改名导入不了。
- **0.0.31：** 普通的唯一索引，互换和接力改名也可能导入不了，抛的是数据库的唯一冲突错误。

### 浅导入：首次载入只取最近一段历史

历史很长的库第一次打开时，不必下载主干的全部提交（US-329）。导入时带上 `shallow`：

```typescript
const result = await db.workingTree.importCommits(recentCommits, {
  ...credentials,
  shallow: {
    parentId: boundaryParentId, // 批次里最早那批提交缺的父，本机不下载它
    rows: boundaryRows // 那个提交时的数据：受版本控制的每一行一个插入单元（落库形态）
  }
});
```

- **为什么要带 `rows`**：每个提交的 ChangeSet 是相对第一父的增量，只收最近一段历史时，业务表要有一个起点才能叠上去——边界之外那个提交时的数据由服务端随批次给出，只在快进链从浅边界开始（目标分支此刻为空）时先叠上去。
- **`rows` 的形状与提交里的单元同一套规则**（插入只有 `patch`、修改两份补丁都有、删除只有 `inversePatch`，九列各合取值域）：不是数组或有一个单元不合，就是整批 `invalid_batch`（`problem` 为 `invalid_units` / `invalid_unit`，`commitId` 为 `null`），一行不写；加深时不叠 `rows`，形状照样判。
- **浅边界**：批次里父是 `parentId` 的提交登记为浅边界（系统表 `rx_commit_shallow`，按提交 id 主键，本机状态、不同步）。提交图的遍历、损坏守卫、`listCommits()`、可达性判定都在边界提交上停下，不把「父读不回来」判成损坏，之后照常提交、切分支、导入新提交。
- **除 `parentId` 之外的缺父照旧整批拒绝**（`missing_parent`）；不带 `shallow` 时与以前完全一样。
- **`listCommits()` 的 `shallow` 位**：这一页含有边界提交时为 `true`，表示更早的历史没有下载。
- **越过边界**：`restore()`、`checkBranchFromCommit()` / `createBranchFromCommit()` 的目标是本库没有的提交、而当前分支的历史截在浅边界上时，返回 `beyond_shallow_boundary`，一行不写。
- **加深**：之后导入一批正好以某个边界提交的父为头的提交，是一次加深——只写提交节点，分支头、业务表与工作树都不动（`appliedCount: 0`），补齐了父的边界提交从边界上移除；这批里父仍没下载的提交带上 `shallow: { parentId, rows: [] }` 成为新的边界。加深到根之后 `listCommits()` 的 `shallow` 回到 `false`。
- `importCommitsToBranch()` 收同一个 `shallow` 选项。
- 下发侧怎么选边界的位置、怎么算边界时的数据，由使用方的协议决定。

### `importCommitsToBranch(branchId, commits, options)`：导入到非激活分支

拉取主干时不必「切到主干镜像 → 导入 → 切回」：把远端提交导入一条**不是当前激活**的分支，激活分支与业务表都不动（US-332）。

```typescript
const { branches } = await db.workingTree.branchSummary('main');
const trunk = branches.find(branch => branch.branchId === 'main')!;
const result = await db.workingTree.importCommitsToBranch('main', page.commits, {
  expectedHeadRevision: trunk.headRevision
});
```

- **只推进目标分支的头与变更日志**：提交节点照常入库；第一父链上新到的每个提交，它的单元写成目标分支名下的变更日志行。业务表一行不动，切到目标分支时由切换重放带上。
- **拉取窗口里不切换**：经普通写入口的保存落在激活分支上，不会落到目标分支；活查询也看不到还没落到业务表上的导入内容。
- **判定与 `importCommits()` 相同**（批次形状、内容指纹、快进、实体、前像），前像按「业务表叠上切到目标分支的增量」换算出目标分支上的那一行。
- **入参只有一个捕获位** `expectedHeadRevision`（`branchSummary()` 的 `headRevision`，或上一次导入结果里的 `headRevision`）；目标分支的工作树必须干净。
- **被拒走返回值**，多一种成因 `branch_checked_out`：目标是激活分支或被可写检出位持有，那条分支要用 `importCommits()`。目标分支不存在时抛错。
- **撤销**：整次导入记在目标分支的撤销栈上，是一步；切到目标分支之后撤销，与 `importCommits()` 一样把业务表退回导入之前，退回的改动落成工作树条目。
- **落地之后从新头建分支**：`createBranchFromCommit(newBranchId, headCommitId, { sourceBranchId })` 按目标分支判可达，不必先切过去；导入时每个提交都记下了分叉点，切到新分支读到的是导入之后的数据（见[从提交建分支](#从提交建分支)）。
- 三端 `useWorkingTree()` 同名包装，结果进 `importCommitsToBranchState`；不重读当前分支的 `status()`，读过分支列表的话重读。
- 对比：`benchmarks/node/working-tree/import-to-branch.bench.ts`（`pnpm nx run benchmarks:bench-import-to-branch`）在 1 万条记录、落后 100 个版本时比较两种做法的耗时，并核对拉取窗口里主干镜像的工作树一直为空。

### `exportCommits(options?)`

```typescript
const page = await db.workingTree.exportCommits({ afterCommitId: lastAcceptedByServer });
if (page.commits.length > 0) await uploadToServer(page.commits);
```

签名：`exportCommits(options?: CommitExportOptions): Promise<CommitExportPage>`。选的是当前分支 HEAD 沿全部父链可达、`afterCommitId` 自己不可达的提交（git 的 `after..HEAD`），合并进来的侧枝也在里面；不给 `afterCommitId` 就是整条可达历史（第一次上传时用，含根节点）。`afterCommitId` 不要求在当前分支上，但必须是本库里有的提交，否则抛错——从头导出会把整条历史重新传一遍。

`CommitExportPage` 带 `branchId`、`headCommitId`、`headRevision` 与 `commits`：**父先于子**（就是 `listCommits()` 的倒序），最后一个是 HEAD，可以原样作为另一台设备的导入批次。先跑损坏守卫：校验不过的历史不往外传。`commits$` 只说「刚才提交了哪个」，`commitChanges()` 交的是解码后的明细（`bigint` 过不了 JSON、指纹也复算不出来），要上传就用这里。

### 给交换提交的应用加字段

应用迁移里写下的值不属于任何提交，不会随提交导出。升级时要给新字段回填的，等 `connect()` 完成后再写，然后提交，见[连接之后给新列回填](../../migration/schema.md#连接之后给新列回填)。新字段要可空，或者必填并带常量默认值：必填又没有默认值，或者默认值是当前时间的，全新的设备从头导入历史会失败。常量默认值发布之后不要再改，可空字段以后也不要再加默认值，否则全新的设备导入时报 `precondition_mismatch`。

已经发布了必填又没有默认值的字段的，看旧行的值当时是怎么填的：

- **在迁移里统一填成同一个值的**：给字段加上常量默认值，就用那个值，必填还是可空不要动。全新的设备就能导入。导入失败过的设备，要看它的库是在哪一版上建的：字段必填的那一版上建的，再导入一次就行；已经改成可空、还没有默认值的那一版上建的，要换一个 `dbName`，或者删掉旧库，再导入。字段出现之前就建好的，要看字段现在的声明：仍是必填的，再导入一次就行；已经改成可空的，也要换库。换库之前，先把没推送的改动推送出去。

  有一种情况，字段必填的那一版上建的库也要换：字段后来改成了可空，历史里又有人把它清空过。旧库里的这一列还是非空的，`importCommits()` 会抛出数据库的非空约束错误，整批不写。不想换库的，在迁移里把旧列放开，见下面。

  中间发布过可空的版本，又有设备在那一版上导入过历史的，那些设备上的旧行是空的。加默认值的同时再发一条迁移，把空着的行也填成这个值；用户有意留空的行也会被填上。已经有人改过这些行的这个字段，或者删过这些行的，保持可空、不要加默认值；旧设备上也有人这样改过的，就没有办法让全新的设备从头导入。

- **连接之后回填并提交的**：把字段改成可空，不要加默认值。之后新建的库就能导入；导入失败过的设备，还要换一个 `dbName`，或者删掉旧库，再导入。换库之前，同样先把没推送的改动推送出去。
- **在迁移里给每行填了不同的值的**：那些行后来又改过或者删过，就没有办法让全新的设备从头导入。

**把必填的字段改成可空的，不管导入失败过没有，都要在同一版里把旧列放开**，写法见[必填改成可空](../../migration/schema.md#必填改成可空)。字段带着常量默认值的，照那里说的把默认值也写到列上。不放开的话，字段必填的那一版上建的库，这一列仍是非空的：历史里只要有人把它留空，这些设备就导入不了。放开之后，上面因为字段必填而导入失败的库不用换，再导入一次就行。

### 从交换提交的应用里去掉字段

不再用的字段，实体里要一直留着它的声明，也不要在迁移里删掉它的列。可空的字段留着不用；必填的保持必填，给它一个常量默认值，新建时由平台填上。

提交里记着每次改动之前的值，导入时要逐个核对。实体不再声明这个字段的设备认不出它：历史里只要有一个提交改过它，或者删过它还在时写下的行，导入就报 `precondition_mismatch`，重试也一样。全新的设备拿不到任何数据，落后几个提交的设备也追不上来。

已经发布了去掉它的版本的，把声明加回来，再发一版。原来可空的仍写可空；原来必填的仍写必填，带一个常量默认值，不要趁机改成可空。原来就有常量默认值的，不管可空还是必填，都写回同一个值：

- 列还在的，照常接着导入。
- 列已经用 `dropColumn` 删掉的，全新的设备能导入。落后的设备上旧值已经没了，要换一个 `dbName`，或者删掉旧库，再从头导入。
- 去掉字段期间才安装的设备，库里从来没有过这一列，旧值没有存下来。它已经导入过一部分历史的，也要换一个 `dbName`，或者删掉旧库，再从头导入。

换库之前，先把没推送的改动推送出去。

### 交换记录 `CommitExchangeRecord`

| 字段                 | 说明                                                                                                                                            |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `commitId`           | 提交 id；导入后原样作为本地 id                                                                                                                  |
| `parentIds`          | 全部父，有序：第 0 个是第一父，ChangeSet 就是相对它的增量                                                                                       |
| `kind`               | `'normal' \| 'merge' \| 'baseline' \| 'branch_baseline'`                                                                                        |
| `message`            | 原样保存，不 trim                                                                                                                               |
| `authorId`           | 普通与合并提交必填；系统根节点为 `null`                                                                                                         |
| `createdAt`          | `Date`；不进指纹，也不参与同一性判定。经 JSON 传输时写成 ISO 串、收到后还原成 `Date`（编解码见下一节）                                          |
| `contentFingerprint` | 64 位小写 hex，规则见下                                                                                                                         |
| `units`              | 全部变更单元，按 `sequence` 升序，**落库形态**：`bigint` / `binary` 列是 `{ $rxdbChangeValue: … }` 包装，加密列是信封字符串；每个值都是 JSON 值 |

每个单元九个字段：`unitId`、`transactionId`（uuid 或 `null`）、`namespace`、`entity`、`entityId`、`operation`（`insert` 只有 `patch`、`delete` 只有 `inversePatch`、`update` 两份都有）、`patch`、`inversePatch`、`origin`（`local` / `remote_sync`）。

**0.0.32 及更早留下的 `binary` 值**：那些版本把字节存成了 `{ "0": 9, "1": 0 }` 这种对象，`bigint` 列则一保存就报错。0.0.33 起两种都按上面的包装存，旧值在读的时候自动还原，不用迁移：

- 没提交的改动：`diff()` 看到的、`commit()` 写进去的都已经是包装，`discard()` 照常退回 HEAD。
- 已经提交的：在本库读明细、恢复、切分支都是原值；0.0.33 起的设备也导得进。提交不可变，`contentFingerprint` 算在当时存下的内容上，所以再导出时原样交出去，**0.0.32 及更早的设备仍然导不进这些提交**，要先升级。
- `binary` 列上既不是包装、也不是从 `"0"` 起连续编号的字节：读到它的命令抛 `TypeError`，消息里写明 `命名空间.实体.字段`，不会跳过或清空它。

### 服务端：`./exchange` 子路径

交换的另一端要做三件事：按平台规则校验上传批次的形状、复算内容指纹核对、给自己合成的合并提交算指纹。JavaScript / TypeScript 的服务端（Node、Supabase Edge Function 里的 Deno）不必照下一节的规则另写一份——子路径 `@aiao/rx-plugin-working-tree/exchange` 交出的就是导入命令自己用的那几个函数，两端对「这个批次收不收」「这条记录的指纹是多少」只有一个答案。

它只加载三个纯模块（指纹、批次形状判定、JSON 编解码），**不加载**实体类、插件类与捕获运行时，运行时只依赖 peer `@aiao/rx`。主入口是插件本身，导入它会把十三个系统实体类与捕获运行时全部求值一遍——服务端不要导入主入口。Deno 里写成 `npm:@aiao/rx-plugin-working-tree/exchange`。

```typescript
import {
  checkCommitExchangeBatch,
  computeCommitExchangeRecordFingerprint,
  parseCommitExchangeRecord,
  serializeCommitExchangeRecord,
  type CommitExchangeRecord
} from '@aiao/rx-plugin-working-tree/exchange';

/** 收上传：先解析 JSON（createdAt 从 ISO 串还原成 Date；不合格抛 CommitExchangeJsonError），再判形状，最后逐个复算指纹。 */
function acceptUpload(body: { readonly commits: readonly unknown[] }) {
  const commits = body.commits.map(json => parseCommitExchangeRecord(json));
  const finding = checkCommitExchangeBatch(commits); // { problem, commitId } 或 undefined
  if (finding) return { status: 422, body: finding };
  const forged = commits.find(commit => computeCommitExchangeRecordFingerprint(commit) !== commit.contentFingerprint);
  if (forged) return { status: 422, body: { problem: 'fingerprint_mismatch', commitId: forged.commitId } };
  return { status: 200, commits };
}

/** 合成合并提交：指纹用同一个函数算，下发前写回 JSON。 */
function mergeCommitJson(merge: Omit<CommitExchangeRecord, 'contentFingerprint'>) {
  const record: CommitExchangeRecord = { ...merge, contentFingerprint: computeCommitExchangeRecordFingerprint(merge) };
  return serializeCommitExchangeRecord(record);
}

const json = mergeCommitJson({
  commitId: mergeId,
  parentIds: [deviceHeadId, taskHeadId], // 第一父是那台设备的当前头：ChangeSet 是合并结果相对它的增量
  kind: 'merge',
  message: '合并任务',
  authorId: 'server',
  createdAt: new Date(),
  units
});
```

| 导出                                                                            | 说明                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `computeCommitExchangeRecordFingerprint(record)`                                | 按交换记录算提交指纹：`authorId` 进摘要里 `author` 那一格，消息原样、不 trim。复算上传的记录、给合并提交算指纹都用它——这两处对应是自己拼时最容易写岔的，岔了不报错，只会让每一次核对都对不上                                                                             |
| `computeChangeUnitFingerprint(unit)` / `computeCommitContentFingerprint(input)` | 单元指纹与提交指纹，规则见下一节；后者的入参跟 `Commit` 实体的列（`author`），手上是交换记录时用上一行                                                                                                                                                                   |
| `checkCommitExchangeBatch(commits)`                                             | 批次形状的第一处毛病 `{ problem, commitId }`，合格时为 `undefined`。`importCommits()` 的 `invalid_batch` 就是它判的，`problem` 取值见上文出口表。只判形状：指纹、父在不在、同 id 是不是同一个提交，要读服务端自己的存储                                                  |
| `parseCommitExchangeRecord(json)` / `serializeCommitExchangeRecord(record)`     | JSON 编解码：`createdAt` 在 JSON 里是 `toISOString()` 的串，其余字段原样。收的是 JSON 值（`JSON.parse` / `request.json()` 的结果），交出的也是 JSON 值（交给 `JSON.stringify` 或会自己序列化的客户端）                                                                   |
| `CommitExchangeJsonError`                                                       | 编解码的唯一失败出口：`problem`（`not_object` / `missing_field` / `unknown_field` / `invalid_field` / `invalid_created_at` / `not_json_value`）、`path`（如 `$.units[0].patch.title`）、`commitId`。只带枚举、位置与 id，不带消息、作者与补丁的值                        |
| 类型                                                                            | `CommitExchangeRecord`、`CommitExchangeRecordJson`、`CommitChangeUnitContent`、`CommitChangeUnitOperation`、`CommitChangeUnitOrigin`、`CommitKind`、`CommitContentFingerprintInput`、`CommitImportBatchProblem`、`CommitImportBatchFinding`、`CommitExchangeJsonProblem` |

**先解析、再判形状。** `checkCommitExchangeBatch()` 要的是 `Date`：拿 `JSON.parse` 的结果直接去判，`createdAt` 还是串，报的是 `invalid_created_at`。

**解析是严格的**，失败就抛，不修正：

- **多出来的字段**拒（`unknown_field`）：丢掉它，发送方以为它被传达了；多出来的常是协议漂移的第一个信号（捕获期的 `fingerprint` / `baseFingerprint`、`CommitChangeSet` 的 `sequence` 被一并带了过来），而它们都不进指纹，收下也核对不了；
- **缺了的字段**拒（`missing_field`）：没有能补的默认值——`authorId` 补成 `null` 就成了缺作者的提交，`transactionId` 补成 `null` 就把一笔事务拆成了几笔，两者都改变指纹；
- **`createdAt`** 只收 `toISOString()` 写得出来的那一种（`2026-11-18T03:04:05.678Z`，再写一遍逐字相同）。只有日期、没有毫秒、带时区偏移的写法都拒：`Date` 的构造器认得它们，有的按本地时区解读，有的把不存在的日子顺延（`2026-02-30` 成了 3 月 2 日）。时间不进指纹，这里放过去的错，指纹核对兜不住；
- **补丁里有 JSON 表示不了的值**拒（`not_json_value`）：`undefined`、`NaN` 与无穷、`bigint`、函数、`Date`、`Map`、字节数组、类实例、循环引用、稀疏数组的空位——`JSON.stringify` 会把它们丢掉或改写成别的值；容器嵌套超过 1000 层（与 SQLite JSON 函数的嵌套上限同数）同样拒，再深核对与指纹的递归就会栈溢出。

序列化逐字段挑出交换格式的字段（单元可以是带着捕获期指纹的对象，那两列不上线），再按解析的规则把产物过一遍：`serializeCommitExchangeRecord()` 交得出来的，对面的 `parseCommitExchangeRecord()` 一定收得下，收回来与原记录逐字段相等。

### 内容指纹的规范化规则

JavaScript / TypeScript 的服务端直接用上一节的 `./exchange`；别的语言按这里的规则**自己复算**指纹并核对。实现只有一份（`change-unit.ts`，`./exchange` 交出的就是它），这一节的示例由单测逐字核对。

**摘要**：`hex(SHA-256(UTF-8(域串 + " " + 规范串)))`，小写 hex。两个域串：单元 `rxdb.commit.change-unit.v1`，提交 `rxdb.commit.content.v1`——`v1` 就是算法版本，换算法必换域串。

**原子** `atom(tag, text)` = `tag` + `text` 的长度 + `:` + `text`。**长度是 UTF-16 码元数**（JavaScript 的 `String.prototype.length`），不是 UTF-8 字节数，也不是码点数：`🙂` 记作 `s2:🙂`。空位写 `z`。

**值的规范串** `C(v)`：

| 值               | 规范串                                                                                                                               |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `null`           | `z`                                                                                                                                  |
| 字符串 `s`       | `atom('s', s)`                                                                                                                       |
| 有限数 `n`       | `atom('d', String(n))`：ECMAScript `Number.prototype.toString()` 的写法（如 `1.5`、`1e+21`），`-0` 写成 `0`                          |
| 非有限数         | `z`（JSON 里本就不存在）                                                                                                             |
| `true` / `false` | `b1` / `b0`                                                                                                                          |
| 数组             | `a` + 元素个数 + `:` + 依次拼接每个元素的 `C`                                                                                        |
| 对象             | `o` + 键数 + `:` + 按键排序（UTF-16 码元序，即 JavaScript 默认的 `sort()`）依次拼 `atom('k', 键) + C(值)`；值为 `undefined` 的键不算 |

**单元的规范串**：依次拼接 `atom('s', unitId)`、`transactionId` 为 `null` 时 `z` 否则 `atom('s', transactionId)`、`atom('s', namespace)`、`atom('s', entity)`、`atom('s', entityId)`、`atom('s', operation)`、`C(patch)`、`C(inversePatch)`、`atom('s', origin)`。

**提交的规范串**：依次拼接 `atom('s', kind)`、`p` + 父个数 + `:` + 依次 `atom('s', 父 id)`、`message` 为 `null` 时 `z` 否则 `atom('s', message)`、`authorId` 为 `null` 时 `z` 否则 `atom('s', authorId)`、`u` + 单元个数 + `:` + 依次 `atom('f', 单元指纹)`。`commitId`、`createdAt` 与本地幂等键**不在其中**；消息与作者取原样值。

**示例**：单元 `{ unitId: 'u1', transactionId: null, namespace: 'public', entity: 'Task', entityId: 't1', operation: 'insert', patch: { title: '草稿', done: false, n: 1.5 }, inversePatch: null, origin: 'local' }` 的规范串是

```text
s2:u1zs6:publics4:Tasks2:t1s6:inserto3:k4:doneb0k1:nd3:1.5k5:titles2:草稿zs5:local
```

单元指纹 `613a8d5cca23db9957f32007b498b1f864ef8d840fd14e0d5e60f95e4a5132a2`。含这一个单元、`kind: 'normal'`、`parentIds: ['p1']`、`message: '新建任务'`、`authorId: 'alice'` 的提交，规范串是

```text
s6:normalp1:s2:p1s4:新建任务s5:aliceu1:f64:613a8d5cca23db9957f32007b498b1f864ef8d840fd14e0d5e60f95e4a5132a2
```

提交指纹 `b70f7d4cd7d8bf73ee6853947958f79dedf7501be7c6b152777239710bd4bf54`。

## 多标签页共用主检出位

同一个库在几个标签页里同时打开时，它们共用**主检出位**：激活分支是库级状态，一个标签页切了分支，别的标签页的下一次写就落在新分支上（US-325）。

**平台保证的：**

- 切换进行中发起的写入不静默丢失、不串分支（US-323）：返回成功的保存一定落在某条分支上。
- 两条连接争写锁时等待而不是报错（US-241）：sqlite-wasm 主线程 + IndexedDB 上不报 `database is locked`。
- 实体变更经跨标签页网关转发，另一个标签页的活查询与 `status$` 跟着重读。

**平台不保证的：**

- **不广播激活分支的变化**：另一个标签页不知道分支已经换了。它在切换之后的保存落在新分支上，而它的界面以为自己还在旧分支——不加协调时这是已知代价。
- 另一个标签页在 `status()` 与 `commit()` 之间保存，会让这次 `commit()` 返回 `CommitConflict`（epic-006 非目标）。

**推荐的协调做法：Web Locks 互斥加广播后重读。**

```typescript
const lockName = `branch-switch:${dbName}`;
const channel = new BroadcastChannel(`branch-switch:${dbName}`);

// 切分支的一方：握住互斥锁切换，切完广播
await navigator.locks.request(lockName, async () => {
  await db.versionManager.switchBranch(target);
  channel.postMessage({ type: 'switched' });
});

// 保存的一方：握住同一把锁保存；收到广播就重读激活分支，不信消息内容
channel.onmessage = () => void db.versionManager.getCurrentBranch().then(branch => render(branch?.id));
await navigator.locks.request(lockName, () => entity.save());
```

浏览器级用例（`apps/dev-rx-angular-e2e/src/multi-tab-main-checkout.spec.ts`，承载页 `/multi-tab`）：同一浏览器上下文的两个标签页以 sqlite-wasm 主线程 + IndexedDB 开同一个库，甲在两条分支之间切 200 次，乙持续保存，每条保存按变更日志定位落在哪条分支上。

- **加上协调**：零写错分支、零丢失、零拒绝，存储不报错；乙不刷新即读到甲最后切到的分支。
- **不加协调**：用例记下写错分支、丢失、拒绝的条数（附件 `uncoordinated.json`）；断言没有返回成功却不在任何分支上的保存、存储不报 `database is locked`；写错分支只记数，那是上面写明的边界。

复验：`pnpm nx e2e dev-rx-angular-e2e -- src/multi-tab-main-checkout.spec.ts`。

## 只读检出位

不切换分支、不动工作树，以只读方式打开另一条分支或当前分支上一个可达提交的**完整数据**，用平常的查询与实体列表浏览（US-313）。`db.workingTree.checkouts` 把业务数据复制进一个独立的快照库，叠上从当前分支走到目标点的增量，再用第二个 Aiao 实例只读打开它。

| 视图     | 目标           | 看到的是                                                                                          |
| -------- | -------------- | ------------------------------------------------------------------------------------------------- |
| 分支视图 | `{ branchId }` | 那条分支此刻的数据，含它的未提交变更，与「切过去读到的数据」逐行一致                              |
| 提交视图 | `{ commitId }` | 当前分支上那次 `commit()` 刚完成时的已跟踪数据；提交要在 HEAD 的可达父链上，与 `restore()` 同口径 |

快照是**建立时刻**的数据，不实时；`view.refresh()` 按同一个目标重建一份。

### 配置快照库

快照库与主库是**同一种后端**、各用各的库名。插件选项 `worktrees.adapter` 给出快照实例的适配器工厂，存储位置按快照实例自己的 `db.config.dbName` 定（`wt-` 加一串散列，每个检出位一个）：

```typescript
import { AiaoRxAdapterSqlite } from '@aiao/rx-adapter-sqlite-wasm';
import { aiaoRxPluginTree } from '@aiao/rx-plugin-tree';

db.use(aiaoRxPluginWorkingTree, {
  worktrees: {
    // 主线程 IndexedDB：每个检出位一个独立的 IndexedDB 库，关闭时删得掉
    adapter: snapshot => new AiaoRxAdapterSqlite(snapshot, { vfs: 'idb' }),
    // 快照实例只装读侧要的插件：实体用到 TreeRepository 就要装树插件
    plugins: [aiaoRxPluginTree]
  }
});
```

:::warning
**不要照搬主库的适配器工厂。** 主库若跑在 Worker / SharedWorker 里、按外层库名或常量给 Worker 命名，Worker 里的客户端初始化过一次就直接复用，快照实例会悄悄连到主库上。连错了也写不坏主库：快照实例带一条只在快照库上登记的标记迁移，误打开已有的库时当场以 `adapter_mismatch` 失败。
:::

`plugins` 里不要装写侧插件（history / sync / workspace / working-tree / storage / search）。

### 打开、浏览、关闭

```typescript
const view = await db.workingTree.checkouts.open({ branchId: 'feature/x' }); // 或 { commitId }

const FeatureTodo = view.entityOf(Todo); // 主实例的实体类 → 快照实例上的对应类
const todos = await firstValueFrom(
  view.rx.entityManager.getRepository(FeatureTodo).findAll({ where: { combinator: 'and', rules: [] } })
);

await view.close(); // 断开只读实例，删快照库与登记
```

| 成员              | 说明                                                                                         |
| ----------------- | -------------------------------------------------------------------------------------------- |
| `view.rx`         | 只读的第二个实例；交给各端的 Provider，现有查询 hook 与 rx-model 的实体列表照用              |
| `view.entityOf()` | 主实例的实体类在快照实例上的对应类（同命名空间、同名）；快照里没有时抛 `incomplete_entities` |
| `view.refresh()`  | 按同一个目标重建快照，交回新视图，旧的随之关闭                                               |
| `view.close()`    | 断开、删快照库、撤销登记                                                                     |
| `view.release()`  | 只断开与放开锁，登记与快照库留着：持久归属的留给 `attach()`，会话归属的留给 `prune()`        |

`checkouts.list()` 读登记表，`checkouts.attach(id)` 再打开一个持久归属、已建完的检出位（不重建快照），`checkouts.prune()` 回收没人在用的。

### 只读，且不污染主实例

- **三层只读**：核心的 `readOnly` 让公开写入口抛 `AiaoRxReadOnlyError`；只读捕获钩子拦适配器层的批量写与 raw 写；引擎封印（SQLite `PRAGMA query_only`、PGlite 只读事务）兜住直接打到适配器的写。快照库与主库都不变。
- **实体类是克隆**：同一个实体类不能注册到两个实例，快照实例用 `cloneEntityClasses()` 克隆出来的类，主实例的实体缓存、NEW 事件、草稿缓存都碰不到它们。核心系统实体两个实例共用同一个类，`AiaoRxBranch.find()` 这类静态调用落到可写的主实例。
- **加密照旧**：加密字段按信封原样复制、不解密，建快照不调用密钥环。快照实例与主实例共用同一个密钥环（信封的 AAD 绑定库名），在快照实例上 `lock()` 也会锁住主库。

### 快照里有什么

复制的是主实例上的业务表；系统表（快照实例有自己的一套）、QueryCache 实体与只有远端一侧的实体不复制，全文搜索不装（搜索插件要往快照库写索引）。不记变更日志（`log: false`）的实体照常复制，但增量不碰它们：它们在快照里是**打开那一刻的内容**，不随检出的分支或提交。storage 的文件元数据就是这样；文件本身不进快照，按路径读到的是读取时的当前内容。界面上要标「不随版本」。

### 生命周期与回收

- 每个检出位一把**排他** Web Lock：写登记行之前拿下，关闭或放开时还。标签页关掉或崩掉，浏览器替它还锁：「锁没人持有」即「没人在用」。同一个检出位同一时刻只能在一处打开，`attach()` 拿不到锁即 `in_use`。
- `owner: 'session'`（默认）是会话归属，标签页没了就该回收；`owner: 'persistent'` 放开之后还在登记里，刷新页面后 `attach(id)` 原样打开。
- `prune()` 回收拿得到锁的会话归属检出位，以及没建完的（`building`）。删之前先用空实体集连一次快照库：标记迁移在不是快照库的已有库上当场失败，工厂配错、指到主库存储时报错而不是把主库删掉。启动清理：既有库连接时，插件在本来就有的引导事务里读一次登记表，确有孤儿（会话归属或没建完、且锁没人持有）才在连上之后跑一次 `prune()`。不无条件回收，是因为另一个连接的 `connect()` 要先拿系统迁移的排他锁、拿不到就失败，连上之后多开一笔事务会让恰好同时连接的标签页连不上。
- `attach()` 校验实体结构指纹：应用的实体结构变了报 `schema_mismatch`，要重新打开一个。

### 支持的后端

首批六个后端：PGlite、sqlite-wasm、wa-sqlite、sqlite（官方）、sqliteai、Electron。快照原语（读页、导入、接手密钥环、封印）与删库（`dropStorage()`）由适配器提供。按当前配置删不掉自己存储的后端由 `canDropStorage()` 答 `false`，`open()` 在建快照之前就以 `unsupported_adapter` 拒绝：sqlite-wasm 的 `fs-handle`、wa-sqlite 的 `AccessHandlePoolVFS`、PGlite 内存与 `idb://` 之外的数据目录、Electron PGlite。Tauri 等没有快照原语的适配器同样报 `unsupported_adapter`。

## 可写检出位

像 GitHub Desktop 3.6 的 worktree 那样，在另一条分支上读写、提交，主检出位的分支、工作树与业务表一处不动（US-314）。可写检出位是**同一个库里的一套影子表**：`checkouts.add()` 开出来，`mount()` 让主实例挂上它，此后的读写、捕获、提交都落在它持有的分支上。

```typescript
const { checkouts } = db.workingTree;

const worktree = await checkouts.add('feature/x', { name: 'feature-x' }); // 登记、持有分支、建表、播种；建好不挂
await checkouts.mount(worktree.id); // 主实例换挂：实体缓存清空、活查询重跑、撤销栈换到那条分支

const todo = new Todo();
todo.title = '在检出位里写';
await todo.save();
await db.workingTree.commit('在检出位里提交', await credentials()); // 提交进 feature/x 的历史

await checkouts.mountMain(); // 挂回主检出位
await checkouts.remove(worktree.id); // 删那套表、放开分支、删登记；未提交的改动留在分支上
```

| 方法                               | 说明                                                                                                                                                                      |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `add(branchId, { name?, owner? })` | 一笔事务里登记、持有分支、建表、播种（主表集的行原样复制，再叠上「主检出位所在分支 → 这条分支」的增量）；建好不挂，本上下文认领它。没给名字取分支 id，被占了加 `-2`、`-3` |
| `mount(id)`                        | 让主实例挂上它；没认领的先认领。应用升级改了实体结构、或插件建在表上的附属对象变了，就在这一笔事务里按新结构整套重建（见下）                                              |
| `mountMain()`                      | 挂回主检出位；认领照旧                                                                                                                                                    |
| `release(id)`                      | 交出认领：挂在它上面就先挂回主检出位，表、持有与登记都留着                                                                                                                |
| `remove(id)`                       | 挂在它上面就先挂回主检出位，再一笔事务删表、放开分支、删登记                                                                                                              |
| `rename(id, name)`                 | 改名（去首尾空白）；空名字报 `invalid_name`，与另一个可写检出位重名报 `name_taken`，主检出位与只读检出位改不了名（`not_found`）                                           |
| `list()` / `prune()`               | 只读与可写两类都列、都收，登记行的 `mode` 区分；`prune()` 还收没有登记行的孤儿表集，交回它的表集后缀                                                                      |

### 一条分支只能被一个检出位持有

主检出位正停在上面的分支、已被另一个可写检出位持有的分支，`add()` 都抛 `WorktreeBranchHeldError`（git：`already used by worktree`）；主检出位 `switchBranch()` 切到被持有的分支同样被拒。被持有的分支也删不掉：`removeBranch()` 抛 `WorktreeBranchHeldError`（git：`Cannot delete branch … checked out at …`），合并时带 `deleteSource` 遇到被持有的源分支，合并照常完成、源分支留着，`sourceDeleteError` 是这个错误。删掉那个检出位就都放开了。只读检出位不占分支。

### 挂在可写检出位上时

- 当前分支是它持有的分支：`status()`、`commit()`、撤销 / 重做、建分支的父分支都跟着它。
- **不同步**：只有主检出位同步，推拉同步的入口一进门就抛，QueryCache 的自动回推等挂回主检出位再跑，可推送计数是 0。检出位上的提交等那条分支回到主检出位、或合并进主线之后再进同步。
- **合并**：`mergeBranch()` 合进的是它持有的分支，落在这套影子表里、进它的工作树，主检出位一处不动。只有进这套表的实体（记变更日志的版本化实体）会合进来，QueryCache 同步的这类只在主检出位那套表里的实体不合：照合会改主检出位的表。`previewMerge()`、`compareBranches()` 同一口径。
- **QueryCache** 只有主检出位那一份：挂在检出位上读写的也是它，回填照旧不进变更日志、出站队列照旧按主检出位的分支算。
- **图**：边表与节点一样进这套影子表，邻居与路径查询只看这套表。节点与边只有一个进影子表时（例如节点走 QueryCache 同步、边没有），图查询直接拒绝。边实体随节点继承 `log: false`。
- **切分支**：`switchBranch()` 在检出位里切：放开原来持有的分支、持有目标分支，这套表按增量改过去，改动留在原分支（GitHub Desktop 的「Leave my changes」），登记行的 `branchId` 跟着走。目标被主检出位或另一个检出位持有时抛 `WorktreeBranchHeldError`，本地只有元数据的远端分支报 `branch_not_materialized`（先在主检出位上切过去一次）。每套表有自己的激活版本号：检出位里切分支只推进它自己的，主检出位手上的提交凭据照样有效。
- **多个标签页**：每个标签页挂自己的那一套，可以一个挂主检出位、一个挂可写检出位。实体事件带上写在哪套表上（`tableSetSuffix`，主表集不带），跨标签页转发之后，活查询与全文检索只合进挂着同一套表的那几个标签页；同一行在两套表里各有一份时，一边改它不会改到另一边的活查询与实体缓存。
- **草稿缓存**（`@aiao/rx-plugin-workspace`）按检出位分区：挂在检出位上新建的草稿只在这个检出位上看得到，换挂时先落盘再换成新挂那一套的草稿（见草稿缓存插件的文档）。换挂之前拿到的实体对象（含没存的草稿）在另一套表上保存抛 `WorktreeTableSetMismatchError`：照存的话主检出位上新建的实体会落进检出位的影子表。
- **全文检索**（`@aiao/rx-plugin-search`）每套表各有一份索引：`add()` 在建表的同一笔事务里给检出位的表建好并回填，搜的是挂着的那套表，换挂之后已有的搜索句柄自动重查。检出位开的时候还没装搜索插件的，挂上之后头一次搜时补建。删检出位时它的索引一起删。

插件要在每套影子表上各有一份附属对象（索引这类）时，声明 `worktreeTableSet`（核心的 `WorktreeTableSetHooks`）：`created(executor, tableSet)` 在 `add()` 建完表、播完种之后、同一笔事务里按 `use()` 的顺序调，抛错整笔回滚；`fingerprint(tableSet)` 交回附属对象的形状，并进检出位的指纹，变了检出位挂上时整套重建、`created` 随之重跑。

### 生命周期与回收

- 缺省**持久归属**（与 git、GitHub Desktop 一致）：重启之后还在，分支一直被占到 `remove()`；任何一处都能 `mount(id)` 再认领。`owner: 'session'` 的在认领它的标签页结束之后由 `prune()` 回收。
- 认领用检出位的 Web Lock：`add()` / `mount()` 拿下，`release()` / `remove()` 还掉；别处认领着时 `mount()` / `remove()` 报 `in_use`。
- `prune()` 与启动清理还回收**持有的分支已经不在了**的可写检出位。可写检出位的表在主库里，不配快照库也收得了。
- **孤儿表集**：登记行没了，这套表、分支上的持有键或它的激活态行却还在（外部删了登记行、旧版本留下的残局），分支因此一直删不掉。`prune()` 每套一笔事务删表、放开分支、删激活态行，交回它的表集后缀（`wt_…`）；启动清理在连接期的引导事务里一并找，有就在连上之后回收。只认检出位开出来的那种后缀，手工建的表集与名字恰好长成那样的表不碰。
- **结构变了自动重建**：开检出位时登记行记下这套表的指纹（成员实体的结构，并上插件建表集钩子的指纹）。之后 `mount()` 发现不符，就在挂载的那一笔事务里删表、按「主检出位所在分支 → 持有分支」的增量重新播种、重跑插件的建表集钩子，再记下新指纹；持有的分支不变，未提交的改动随播种回来，读到的与切过去逐行一致。任何一步失败整笔回滚，抛 `WorktreeUnavailableError`（`schema_rebuild_failed`，`cause` 是原始错误），检出位原样。
- 关掉检出位时未提交的改动不会丢：检出位里的写都记进了那条分支的变更日志，切过去照样读得到（git 删 worktree 会丢，这里不会）。

### 已知限制

- 自动重建叠不上新结构的增量：列改了名、新加了没有常量默认值的必填列（默认值是当前时间的也算），重建整笔失败（`schema_rebuild_failed`），检出位原样留着、挂不上。这种必填列在每条分支上回填完之前，`add()` 也会失败。新加密的列在旧变更里是明文，重建照搬；主检出位上不记日志的写（拉取回填这类）会混进重建出来的副本。
- 后来加的必填加密字段带着常量默认值时，那条分支上有加字段之前新建、主检出位所在分支还没有的行，`add()` 和 `open()` 都打不开它，报「要原样写下信封，拿到的却是明文」。数据没有丢。解锁后在主检出位上切到那条分支，给这些行的这个字段填上值保存，再切回来，就打得开了。要填的值恰好等于默认值的，先改成别的值保存，再改回来保存：存原值不算改动。
- 实体用整数自增主键时，两套表各自递增，跨套可能分出相同的 id（播种时已对齐序列）。
- 远端分支要先在主检出位上切过去一次、把数据物化到本地，才能开检出位或在检出位里切过去。
- 检出位是本地概念，不保证降级：当前版本打开过的库在系统 schema 10，0.0.29 及更早的客户端在建连时就被拒绝（`UnsupportedAiaoRxSystemVersionError`）。

PGlite 与 SQLite 系（wa-sqlite、sqlite-wasm、sqlite、sqliteai、Electron）都支持，一致性套件同一份。适配器没有建删表集的槽位（`createWorktreeTableSet` / `dropWorktreeTableSet`）时 `add()` 报 `unsupported_adapter`。

## 未认领能力守卫

`enable()` 过的库会在 `rx_migration` 里留下一行能力水位（`__rx_capability__:workingTree:1:@aiao/rx-plugin-working-tree`）。**没装本包的客户端再打开这个库时，核心拒绝连接**并把该装的包名原样报出来：

```
这个数据库启用了当前进程未认领的 AiaoRX 能力，缺少对应插件时写入不受该能力管辖，因此拒绝连接：
  - workingTree v1 —— 安装 @aiao/rx-plugin-working-tree
```

这道守卫是本包从核心抽出来之后的核心收益：它接替了原先靠抬升 `RX_SYSTEM_SCHEMA_VERSION` 来锁旧客户端的做法，且**对第三方插件同样有效**——包名是插件自己写进水位行的，核心不需要认识它。

## 系统表

十三张，顺序即建表顺序：

`CommitCapabilityState`、`WorkingTreeActivationState`、`Commit`、`CommitChangeSet`、`CommitBranchRef`、
`WorkingTreeState`、`WorkingTreeEntry`、`WorkingTreeRestoreSession`、`WorkingTreeMaterializationStage`、
`WorkingTreeMaterializationPage`、`Worktree`（只读检出位登记表，`rx_worktree`）、`CommitForkPoint`
（提交的分叉点，`rx_commit_fork_point`）、`CommitShallow`（已知的浅边界，`rx_commit_shallow`）。都不记变更日志。
既有库连接时由核心补建缺的贡献表，不需要迁移。

它们经 `registerSystemEntities()` 进入核心的系统表身份集，因此 `isSystemEntity()` 认得它们——`@aiao/rx-adapter-http` 等跨包消费者不会把它们当接入方数据推上远端。

## 框架绑定

三端 `useWorkingTree()` **同名、同字段、同方法签名**，只有状态容器形态不同（`Signal` / 渲染快照 / `ComputedRef`）。任一端加减成员，三端 spec 都会红。

### Angular

```typescript
import { Component } from '@angular/core';
import { useWorkingTree } from '@aiao/rx-plugin-working-tree-angular';

@Component({
  selector: 'app-commit-bar',
  template: `
    @switch (tree.statusState().phase) {
      @case ('loading') {
        <span>读取中…</span>
      }
      @case ('empty') {
        <span>没有未提交的改动</span>
      }
      @case ('success') {
        <span>{{ tree.statusState().value.entryCount }} 条未提交</span>
      }
    }
    <button [disabled]="tree.commitState().phase === 'loading'" (click)="save()">提交</button>
  `
})
export class CommitBar {
  readonly tree = useWorkingTree();

  async save(): Promise<void> {
    const status = await this.tree.status();
    const result = await this.tree.commit('保存', {
      expectedBranch: {
        branchId: status.branchId,
        activationRevision: status.activationRevision
      },
      expectedHeadRevision: status.headRevision,
      expectedWorkingTreeRevision: status.workingTreeRevision,
      authorId: 'alice',
      operationId: crypto.randomUUID()
    });
    if (!result.ok) console.warn('别人先提交了，重试即可', result.conflict);
  }
}
```

`useWorkingTree()` **必须在 Angular 注入上下文中调用**——它经 `useAiaoRx()` 取库，因此上游要有 `provideAiaoRx()`。二十二格状态各自装进 `Signal`：模板只读了 `statusState` 时，一次 `diff()` 的相位变化不会让它重新求值。

### React

```tsx
import { useWorkingTree } from '@aiao/rx-plugin-working-tree-react';

export function CommitBar() {
  const tree = useWorkingTree();

  const save = async () => {
    const status = await tree.status();
    const result = await tree.commit('保存', {
      expectedBranch: {
        branchId: status.branchId,
        activationRevision: status.activationRevision
      },
      expectedHeadRevision: status.headRevision,
      expectedWorkingTreeRevision: status.workingTreeRevision,
      authorId: 'alice',
      operationId: crypto.randomUUID()
    });
    if (!result.ok) console.warn('别人先提交了，重试即可', result.conflict);
  };

  return (
    <div>
      {tree.statusState.phase === 'empty' && <span>没有未提交的改动</span>}
      {tree.statusState.phase === 'success' && <span>{tree.statusState.value.entryCount} 条未提交</span>}
      <button disabled={tree.commitState.phase === 'loading'} onClick={() => void save()}>
        提交
      </button>
    </div>
  );
}
```

`useWorkingTree()` 经 `useAiaoRx()` 取库，因此组件树里必须有 `AiaoRxProvider`。二十二个状态字段是**普通只读值**（`Readonly<WorkingTreeAsyncStates>`），可以直接解构；二十二个方法**引用稳定**，可以安全放进 `useEffect` / `useMemo` 的依赖数组。

### Vue

```vue
<script lang="ts" setup>
import { useWorkingTree } from '@aiao/rx-plugin-working-tree-vue';

const tree = useWorkingTree();

const save = async (): Promise<void> => {
  const status = await tree.status();
  const result = await tree.commit('保存', {
    expectedBranch: {
      branchId: status.branchId,
      activationRevision: status.activationRevision
    },
    expectedHeadRevision: status.headRevision,
    expectedWorkingTreeRevision: status.workingTreeRevision,
    authorId: 'alice',
    operationId: crypto.randomUUID()
  });
  if (!result.ok) console.warn('别人先提交了，重试即可', result.conflict);
};
</script>

<template>
  <span v-if="tree.statusState.value.phase === 'empty'">没有未提交的改动</span>
  <span v-else-if="tree.statusState.value.phase === 'success'">
    {{ tree.statusState.value.value.entryCount }} 条未提交
  </span>
  <button :disabled="tree.commitState.value.phase === 'loading'" @click="save">提交</button>
</template>
```

`useWorkingTree()` 经 `useAiaoRx()` 取库，因此上游要有 `provideAiaoRx()`。二十二格状态各自装进 `ComputedRef`：模板只读了 `statusState` 时，一次 `diff()` 的相位变化不会让它重新求值。

### 二十二格异步状态

三端共享同一份状态契约（`WorkingTreeAsyncStates`，定义在插件包而不是三个框架包里）：

| 字段                          | 类型                                               | 说明                                                                               |
| ----------------------------- | -------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `isEnabledState`              | 命令态 `<boolean>`                                 | `isEnabled()` 的状态                                                               |
| `enableState`                 | 命令态 `<CommitCapabilityInfo>`                    | `enable()` 的状态                                                                  |
| `enableIfEmptyState`          | 命令态 `<WorkingTreeEnableIfEmptyResult>`          | `enableIfEmpty()` 的状态；**没有 empty** —— `not_empty` 是结果                     |
| `statusState`                 | 查询态 `<WorkingTreeStatus>`                       | `status()` 的状态；**空即没有未提交变更**                                          |
| `diffState`                   | 查询态 `<WorkingTreeDiff>`                         | `diff()` 的状态；**空即没有可展示的改动**                                          |
| `listCommitsState`            | 查询态 `<CommitLogPage>`                           | `listCommits()` 的状态；**空即还没有历史**                                         |
| `commitChangesState`          | 查询态 `<CommitChangeSetPage>`                     | `commitChanges()` 的状态；**空即这个提交没有变更单元**（基线节点）                 |
| `commitState`                 | 命令态 `<CommitResult>`                            | `commit()` 的状态；**没有 empty**                                                  |
| `discardState`                | 命令态 `<WorkingTreeDiscardResult>`                | `discard()` 的状态；**没有 empty**                                                 |
| `restoreState`                | 命令态 `<WorkingTreeRestoreResult>`                | `restore()` 的状态；**没有 empty** —— 各种被拒成因与 `restoredCount: 0` 都是结果   |
| `restoreSessionState`         | 查询态 `<WorkingTreeRestoreSessionInfo \| null>`   | `restoreSession()` 的状态；**空即当前分支没有未结束的恢复会话**，且带着那个 `null` |
| `switchBranchState`           | 命令态 `<void>`                                    | `switchBranch()` 的状态；**没有 empty** —— 切到当前分支是成功的 no-op              |
| `checkBranchFromCommitState`  | 命令态 `<WorkingTreeBranchFromCommitCheck>`        | `checkBranchFromCommit()` 的状态；**没有 empty** —— 能建与各种被拒成因都是结果     |
| `createBranchFromCommitState` | 命令态 `<WorkingTreeCreateBranchFromCommitResult>` | `createBranchFromCommit()` 的状态；**没有 empty** —— 建好了与各种被拒成因都是结果  |
| `importCommitsState`          | 命令态 `<CommitImportResult>`                      | `importCommits()` 的状态；**没有 empty** —— 被拒的十种成因与 no-op 都是结果        |
| `exportCommitsState`          | 查询态 `<CommitExportPage>`                        | `exportCommits()` 的状态；**空即那个提交之后没有新提交**，且带着那一页             |
| `createBranchState`           | 命令态 `<WorkingTreeBranch>`                       | `createBranch()` 的状态；**没有 empty**                                            |
| `removeBranchState`           | 命令态 `<void>`                                    | `removeBranch()` 的状态；**没有 empty**                                            |
| `compareBranchesState`        | 命令态 `<WorkingTreeBranchComparison>`             | `compareBranches()` 的状态；没有差异也是结果，**没有 empty**                       |
| `branchesState`               | 查询态 `<readonly WorkingTreeBranch[]>`            | `listBranches()` 的状态；读过一次之后随分支命令更新                                |
| `importCommitsToBranchState`  | 命令态 `<CommitImportResult>`                      | `importCommitsToBranch()` 的状态；**没有 empty** —— 被拒与 no-op 都是结果          |
| `branchSummaryState`          | 命令态 `<WorkingTreeBranchSummary>`                | `branchSummary()` 的状态；**没有 empty**                                           |

查询态五相：`idle → loading → success / empty / error`；命令态四相（无 `empty`）。三条判别细节：

- **`switchBranch()` 的被拒反过来走 `error`**：`requireClean` 撞上脏工作树、激活代际过期，都是异常而不是返回值——那一刻分支根本没切，没有结果可交给调用方。
- **`commit()` 的 CAS 冲突走 `success`**（`CommitResult.ok === false` 的冲突也是成功出口），**不是 `error`**——冲突是并发编辑的正常出口，不是错误。
- **`empty` 是 `success` 的细化，`value` 照样在**：一次空的 `status()` 里三个 revision 仍可读，不用为了拿它们再查一次。

错误态保留 `error`（`Error` 实例原样透传，`instanceof` 与 `code` 都在），重试就是再调一次对应方法。

### 行为约定（三端一致）

- **创建入口本身一次 IO 都不发**：二十二格状态初值全是 `idle`，只有真调了方法才去读库。
- **`statusState` 只在命令之后更新**：经本入口的命令之后重读。要随每次写入（含别的标签页、直接走 `entity.save()` 的写入）自动更新，用三端同名的 `useWorkingTreeStatus()`：订阅核心的 `status$`，返回一格查询状态（Angular `Signal`、React 渲染值、Vue `ComputedRef`），订阅即 `loading`，干净工作树是 `empty`，有未提交是 `success`，流以错误结束是 `error`；组件销毁时退订。
- **分支汇总（US-330）**：`branchSummary(baseBranchId)` 与 `db.workingTree.branchSummary()` 同签名，结果进 `branchSummaryState`。
- 拿不到数据库时**抛错**，而不是返回一份「一切干净」的默认值。
- `commit()` / `discard()` / `restore()` / `checkBranchFromCommit()` / `createBranchFromCommit()` / `importCommits()` 的被拒走返回值（`result.ok === false`），不是异常；`switchBranch()` 的被拒**走异常**。
- `createBranchFromCommit()` 不切换，也不重读 `status()`：当前分支的工作树一格都没动，切过去那一步的 `switchBranch()` 会重读。
- `enable()` / `discard()` / `restore()` / `switchBranch()` 成功之后自动重读一次 `status()`——`switchBranch()` 重读回来的那份摘要属于**另一条**分支；`importCommits()` 无论成败都重读（HEAD 快进过，或面板上的凭据已经过期），`exportCommits()` 只读、不重读。
- `switchBranch()` 挂在历史插件（`@aiao/rx-plugin-history`）的 `versionManager` 上而不是 `workingTree` 上，因此三端入口取的是整个 `AiaoRx`，不是只取 `db.workingTree`。
- **分支命令（US-106）**：`createBranch(branchId, fromChangeId?)`、`removeBranch(branchId)`、`compareBranches(from, to)` 与 `VersionManager` 上的同名方法签名、结果一致；`listBranches()` 读本地全部分支，读过一次之后，经同一个入口建分支、删分支、切分支、导入、从提交建分支都会重读，`branchesState` 跟着更新。没读过就不重读，切分支不多发查询。
- 类型与错误类一律从 `@aiao/rx-plugin-working-tree` 直接 import，绑定包**不重定义、也不再导出**。

### 检出位：`useWorktrees()`

三端 `useWorktrees()` 同名同 API，命令与 `db.workingTree.checkouts` 上的同名方法签名一致，一个命令一格状态，同一格后发的请求胜出：

| 命令                                    | 状态格                              | 落定之后重读登记表                                          |
| --------------------------------------- | ----------------------------------- | ----------------------------------------------------------- |
| `list()`                                | `listState`（没有登记行是 `empty`） | —                                                           |
| `open(target, options?)` / `attach(id)` | `openState` / `attachState`         | 是；视图的 `close()` / `release()` / `refresh()` 之后也重读 |
| `prune()`                               | `pruneState`                        | 是                                                          |
| `add(branchId, { name?, owner? })`      | `addState`（建好的登记行）          | 是                                                          |
| `mount(id)`                             | `mountState`                        | 是（挂载写访问时间，重建时还写指纹）                        |
| `mountMain()` / `release(id)`           | `mountMainState` / `releaseState`   | 否（不写登记表）                                            |
| `remove(id)`                            | `removeState`                       | 是                                                          |
| `rename(id, name)`                      | `renameState`（改名之后的登记行）   | 是                                                          |

另有 `mounted`：本实例此刻挂的那套表（`db.worktreeTableSet$`，换挂收尾、实体缓存清空之后才变；重建之后是同后缀的新实例），React 是渲染快照、Angular 是 `Signal`、Vue 是 `ComputedRef`。

- `mounted.isMain` 即挂在主检出位；可写检出位的登记行里 `tableSetSuffix === mounted.suffix` 的那一行就是挂着的（登记行有只读、可写两种，按 `mode` 区分）。
- 当前分支是 `activeKey === mounted.holderKey` 的那一条。不要再拿 `activated` 认：它只说主检出位停在哪条分支上，挂在可写检出位上时持有分支的 `activated` 是假。
- 换挂之后 `useWorkingTree()` 的二十二格**不会自己重读**（它的状态只在命令之后更新，见上；`useWorkingTreeStatus()` 会跟着重读）。要跟着换的组件订阅 `mounted` 再重读：React `useEffect(() => …, [worktrees.mounted])`、Angular `effect()` 读 `worktrees.mounted()`、Vue `watch(worktrees.mounted, …)`，跳过第一次的初值。
- `mounted` 从流取初值，订阅时流没交出当前那一套就抛；Angular 在注入器销毁、Vue 在作用域销毁、React 在卸载时退订。Vue 的 `useWorktrees()` 要在 `setup()` 或 `effectScope` 里调。

打开只读检出位得到的视图把 `view.rx` 交给各端现成的 Provider，里面的查询 hook 与 rx-model 的实体列表照用（只读实例上列表不出写控件）：

- React：`<AiaoRxProvider db={view.rx}>…</AiaoRxProvider>`
- Vue：在子组件里 `provideAiaoRx(view.rx)`；视图放 `shallowRef`，Aiao 实例的私有字段过不了深层响应式代理
- Angular：子组件注入器里 `{ provide: AiaoRx, useValue: view.rx }`，比如经 `NgComponentOutlet` 的 `injector`

`useWorktrees()` 本身要在嵌套的 Provider **之外**调用：快照实例没装工作树插件。可写检出位挂在主实例上，没有这层嵌套。

## 错误类型

| 错误                                  | 出现时机                                                                                                                 | 出路                                                  |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------- |
| `WorkingTreeCapabilityDisabledError`  | 库还没启用提交能力就调用受管成员（`code: 'commit_capability_disabled'`）                                                 | 先 `db.workingTree.enable()`                          |
| `UnsupportedAiaoRxSystemVersionError` | 库启用了能力，但能力版本三元组与本进程不符                                                                               | 升客户端或跑迁移                                      |
| `CommitValidationError`               | 提交消息为空、或工作树是干净的（`empty_commit`）                                                                         | 检查入参与 `status()`                                 |
| `CommitGraphCorruptedError`           | 当前分支的提交图已损坏（FR-051）                                                                                         | 诊断数据现场                                          |
| `WorkingTreeEntryCountMismatchError`  | 冗余列与实际条目行数对不上——库里两份真相对不上                                                                           | 诊断数据现场                                          |
| `WorkingTreeDirtyError`               | `switchBranch(..., { requireClean: true })` 撞上非空工作树（`code: 'working_tree_dirty'`，带 `branchId` / `entryCount`） | 先 `commit()` 或 `discard()`，或不传 `requireClean`   |
| `StaleActiveBranchError`              | `expectedActivationRevision` 与库里的激活代际对不上（`code: 'stale_active_branch'`，带 `expected` / `actual` 两个令牌）  | 重读 `status()` 再切                                  |
| `WorktreeUnavailableError`            | 检出位打不开（`reason`：没配快照库、后端不支持、分支不存在、提交不可达或只在侧枝上、有进行中的恢复、`in_use` 等十七种）  | 按 `reason` 处理；提交视图的拒绝与 `restore()` 同口径 |
| `WorktreeBranchHeldError`（核心）     | 开可写检出位或主检出位切分支时，分支已被另一个检出位持有（`code: 'worktree_branch_held'`，带 `branchId` / `holderKey`）  | 换一条分支，或先删掉持有它的检出位                    |
| `AiaoRxReadOnlyError`（核心）         | 在只读检出位的实例上写                                                                                                   | 回主实例写                                            |

## 一致性套件

`@aiao/rx-plugin-working-tree/testing` 导出跨后端一致性套件（capture + commit + worktree），六个适配器包（electron / sqlite / sqlite-wasm / pglite / sqliteai / wa-sqlite）各引三条。新增适配器时接上这三条，才能拿到「捕获不漏、提交不错、只读检出位与切过去读到的一致」的跨后端保证。

只读检出位套件的上下文比另外两套多一个可选的 `createDatabaseWithPersistentSnapshots`：只有「持久归属的检出位放开之后原样再打开」那条用例要求快照库落在持久存储上。快照库开在持久存储上很贵的后端（比如 OPFS 只能在专用 Worker 里开、一个快照库一个 Worker），`createDatabase` 给内存档快照、这一项给持久档；不给就用 `createDatabase`，那时它的快照库要落在持久存储上。

## 相关文档

- [数据协作](../../collaboration/README.md)——分支、同步、撤销重做的工作流视角
- [版本与 API 稳定性策略](../../versioning.md)
- API 参考：`api/rx-plugin-working-tree`（本包）、`api/rx-plugin-working-tree-angular` / `-react` / `-vue`（绑定包）
