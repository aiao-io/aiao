# TrustedWriteIntent

```ts
const TrustedWriteIntent: object;
```

Defined in: [rx/src/trusted-write/trusted-write-intent.ts:60](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/trusted-write/trusted-write-intent.ts#L60)

受信路径声明的写意图

## Type Declaration

### branch\_materialization \{#branch_materialization\}

```ts
readonly branch_materialization: "branch_materialization" = 'branch_materialization';
```

切分支时把目标分支的状态物化到业务表（#1 普通切换 / #10 #11 metadata-only 接管）；投影重写，不产生单元

### merge\_per\_change \{#merge_per_change\}

```ts
readonly merge_per_change: "merge_per_change" = 'merge_per_change';
```

合并分支的逐条策略（#5）

### merge\_squash \{#merge_squash\}

```ts
readonly merge_squash: "merge_squash" = 'merge_squash';
```

合并分支的压缩策略（#6）；与逐条策略各占一行

### redo\_invalidation \{#redo_invalidation\}

```ts
readonly redo_invalidation: "redo_invalidation" = 'redo_invalidation';
```

新写入使 redo 栈失效时的标记重写（#3）；投影重写，不产生单元

### remote\_commit\_import \{#remote_commit_import\}

```ts
readonly remote_commit_import: "remote_commit_import" = 'remote_commit_import';
```

导入远端提交：把第一父链上新到的每个提交的 ChangeSet 依次叠到业务表上，分支头随之快进（#17，US-319）；投影重写，不产生单元

#### Remarks

与 `remote_sync`（#7~#9 / #12）不是同一个意图，虽然写进来的都是远端数据：同步拉取写的是**不进提交历史**的远端状态，
产生 `origin='remote_sync'` 的工作树单元、关着触发器写以免回推；导入写的是**已经是提交**的远端历史——HEAD 随之前移，
业务表等于新 HEAD，工作树保持 clean，所以不产生单元，入口是投影重写。

与 `working_tree_projection`（#15 / #16）入口相同、意图不同：那两行是命令改完逻辑工作树之后让业务表跟上条目，
这一行是让业务表跟上新的 HEAD，工作树一条都不动。合成一个意图，登记表就说不清「HEAD 会不会动」。

触发器开着写（`mergeChanges(…, false)`），与 #15 / #16 同一条理由：导入是当前分支上的一次新写入，切分支按变更日志撤投影、
按日志重放，分支对比与合并预览读的也是日志——关掉的话，切走再切回来，导入的数据不会跟着分支走。代价是这些日志行
对通用实体同步而言就是待推送的本地变更：导入命令因此拒绝写任何走 changelog 推送的实体（`needsPush()` 为真的那些），
「导入与通用实体同步同时用在同一批实体上」不受支持。

### remote\_sync \{#remote_sync\}

```ts
readonly remote_sync: "remote_sync" = 'remote_sync';
```

同步机制写入本地业务投影（#7/#8/#9/#12）；产生 `origin='remote_sync'` 的单元

### restore\_entity \{#restore_entity\}

```ts
readonly restore_entity: "restore_entity" = 'restore_entity';
```

把某个实体恢复到历史状态（#2）；用户发起，必须产生单元

### undo\_redo \{#undo_redo\}

```ts
readonly undo_redo: "undo_redo" = 'undo_redo';
```

应用 undo / redo 历史（#4）；用户发起，必须产生单元

### working\_tree\_projection \{#working_tree_projection\}

```ts
readonly working_tree_projection: "working_tree_projection" = 'working_tree_projection';
```

工作树命令改完逻辑工作树之后，把业务投影对齐成 HEAD + 条目（#15 discard 退回 HEAD / #16 restore 写成目标提交的
数据，US-320）；投影重写，不产生单元

#### Remarks

一个意图两行，与 `branch_materialization` 横跨 #1 / #10 / #11 同理：意图回答「为什么写」——命令自己维护条目、
业务表跟着条目走——「在哪写」由文件与符号两列回答。拆成 `discard` / `restore` 两个意图，等于把文件名再抄进意图一列。

它与 `restore_entity`（#2）不是一回事：那一条是用户发起的一次领域重算，回写本身**就是**那次编辑，必须落成单元；
这里的条目由命令自己算好写下，回写再被捕获一次就是同一批改动记两遍。

触发器开着写（`mergeChanges(…, false)`）：回写是当前分支上的一次新写入，变更日志要跟着它走，切分支、同步与撤销栈
才与业务表一致。分支物化（#1 / #11）关触发器，是因为它重放的是日志里已有的变更——两者入口相同、触发器相反。

## Remarks

与 [WriteEntrance](/api/rx/type-aliases/WriteEntrance.md) 是两个维度，不能合并：意图是**调用点自报的身份**（登记表的一列），
入口是**矩阵给出的分类**。两者多对一——#7/#8/#9/#12 四行都报 `remote_sync`，却分别落 `remote_entity_apply`
与 `cleanup_expired` 两个入口。压成一个枚举之后，登记表就没法表达「同一个意图在两个地方」，
而那正是漂移扫描要比对的东西。
