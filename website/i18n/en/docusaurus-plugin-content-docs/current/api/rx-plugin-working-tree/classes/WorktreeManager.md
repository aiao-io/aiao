# WorktreeManager

Defined in: [rx-plugin-working-tree/src/checkout/worktree-manager.ts:151](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-manager.ts#L151)

检出位的入口：`rx.workingTree.checkouts`。

## Constructors

### Constructor

```ts
new WorktreeManager(
   rx,
   runEnabled,
   options
): WorktreeManager;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-manager.ts:167](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-manager.ts#L167)

由工作树门面构造，一个 AiaoRx 实例一个。

#### Parameters

| Parameter    | Type                                                                                                 | Description                          |
| ------------ | ---------------------------------------------------------------------------------------------------- | ------------------------------------ |
| `rx`         | [`AiaoRx`](/api/rx/classes/AiaoRx.md)                                                                | 主实例                               |
| `runEnabled` | [`WorktreeTransactionRunner`](/api/rx-plugin-working-tree/type-aliases/WorktreeTransactionRunner.md) | 门面的受管事务；主库事务都经它的门禁 |
| `options`    | [`WorktreeOptions`](/api/rx-plugin-working-tree/interfaces/WorktreeOptions.md) \| `undefined`        | 插件的 `worktrees` 选项              |

#### Returns

`WorktreeManager`

## Methods

### add() \{#add\}

```ts
add(branchId, options?): Promise<Worktree>;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-manager.ts:328](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-manager.ts#L328)

开一个可写检出位：登记、持有分支、建那套影子表、播种，一笔主库事务做完；建好不挂，本上下文认领它。

#### Parameters

| Parameter  | Type                                                                                 | Description                                                                           |
| ---------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| `branchId` | `string`                                                                             | 要在检出位里检出的分支；本地要有完整数据                                              |
| `options?` | [`WorktreeAddOptions`](/api/rx-plugin-working-tree/interfaces/WorktreeAddOptions.md) | 见 [WorktreeAddOptions](/api/rx-plugin-working-tree/interfaces/WorktreeAddOptions.md) |

#### Returns

`Promise`&lt;[`Worktree`](/api/rx-plugin-working-tree/classes/Worktree.md)&gt;

登记行

#### Throws

[WorktreeUnavailableError](/api/rx-plugin-working-tree/classes/WorktreeUnavailableError.md) `unsupported_adapter`：主库适配器建不了表集；`branch_not_found` /
`branch_not_materialized`；`invalid_name` / `name_taken`：给的名字是空的或已被另一个可写检出位用了；
运行时没有 Web Locks（`locks_unavailable`）

#### Throws

WorktreeBranchHeldError 分支已被持有：主检出位正停在它上面，或另一个可写检出位持有它（git：`already used by worktree`）

#### Remarks

播种 = 主表集的行原样复制，再叠上「主检出位所在分支 → 这条分支」的增量，与切过去读到的逐行一致；都不记进变更日志。
不推进激活态：主检出位的工作树、当前分支与 `activationRevision` 一处不动；这套表自己的激活态行在同一笔事务里建
（检出位里切分支只推进它，B2.2）。没给名字时取分支 id，被占了就加 `-2`、`-3`。
GitHub Desktop 建完会切过去，对应 [WorktreeManager.mount](#mount)。

---

### attach() \{#attach\}

```ts
attach(id): Promise<WorktreeView>;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-manager.ts:231](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-manager.ts#L231)

再打开一个持久归属的检出位，不重建快照。

#### Parameters

| Parameter | Type     | Description                                         |
| --------- | -------- | --------------------------------------------------- |
| `id`      | `string` | 检出位 id（[WorktreeManager.list](#list) 里那一行） |

#### Returns

`Promise`&lt;[`WorktreeView`](/api/rx-plugin-working-tree/interfaces/WorktreeView.md)&gt;

打开着的视图

#### Throws

[WorktreeUnavailableError](/api/rx-plugin-working-tree/classes/WorktreeUnavailableError.md) `in_use`：它正在别处打开着；`not_found`：没有这个持久、已建完的检出位，
或者登记行还在、快照库却已经不在了（此时连带回收登记行）；`schema_mismatch`：建它之后应用的实体结构变了，要重新打开一个

---

### dispose() \{#dispose\}

```ts
dispose(): Promise<void>;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-manager.ts:183](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-manager.ts#L183)

**`Internal`**

等待在飞命令完成并归还全部可写检出位认领锁；适配器断连后调用。

#### Returns

`Promise`&lt;`void`&gt;

---

### list() \{#list\}

```ts
list(): Promise<Worktree[]>;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-manager.ts:285](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-manager.ts#L285)

本库登记着的全部检出位，按登记时间排序。

#### Returns

`Promise`&lt;[`Worktree`](/api/rx-plugin-working-tree/classes/Worktree.md)[]&gt;

登记行

---

### mount() \{#mount\}

```ts
mount(id): Promise<void>;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-manager.ts:347](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-manager.ts#L347)

让主实例挂上一个可写检出位：此后读写都落在那套影子表上，捕获、提交记在它持有的分支上。

#### Parameters

| Parameter | Type     | Description                                         |
| --------- | -------- | --------------------------------------------------- |
| `id`      | `string` | 检出位 id（[WorktreeManager.list](#list) 里那一行） |

#### Returns

`Promise`&lt;`void`&gt;

#### Throws

[WorktreeUnavailableError](/api/rx-plugin-working-tree/classes/WorktreeUnavailableError.md) `in_use`：它被别处认领着；`not_found`：不是已建好的可写检出位，或它持有的分支已经不在了；
`schema_rebuild_failed`：指纹不符、按新结构重建失败（整笔回滚，检出位原样；`cause` 是原始错误）

#### Remarks

没认领的先认领（拿下它的锁），挂不上就还掉。换挂换的是整个实例：实体缓存清空、活查询全部重跑、撤销栈跟着换到那条分支。
已经挂在它上面、又不用重建时什么也不做。

登记行记着开它时这套表的指纹（成员实体的结构并上插件建表集钩子的指纹，`AiaoRx.worktreeTableSetFingerprint`）。
应用升级改了实体、或插件建在表上的附属对象变了，指纹就不符：在挂载的这笔事务里按新结构整套重建（US-314 B2.6），
见 `#rebuild`。

---

### mountMain() \{#mountmain\}

```ts
mountMain(): Promise<void>;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-manager.ts:352](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-manager.ts#L352)

让主实例挂回主检出位；认领着的可写检出位照旧认领着。

#### Returns

`Promise`&lt;`void`&gt;

---

### open() \{#open\}

```ts
open(target, options?): Promise<WorktreeView>;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-manager.ts:201](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-manager.ts#L201)

以只读方式打开另一条分支，或当前分支上一个可达提交的完整数据；不切换分支、不动工作树。

#### Parameters

| Parameter  | Type                                                                                   | Description                                                                             |
| ---------- | -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `target`   | [`WorktreeTarget`](/api/rx-plugin-working-tree/type-aliases/WorktreeTarget.md)         | `{ branchId }` 分支视图，`{ commitId }` 提交视图                                        |
| `options?` | [`WorktreeOpenOptions`](/api/rx-plugin-working-tree/interfaces/WorktreeOpenOptions.md) | 见 [WorktreeOpenOptions](/api/rx-plugin-working-tree/interfaces/WorktreeOpenOptions.md) |

#### Returns

`Promise`&lt;[`WorktreeView`](/api/rx-plugin-working-tree/interfaces/WorktreeView.md)&gt;

打开着的视图；用完 [WorktreeView.close](/api/rx-plugin-working-tree/interfaces/WorktreeView.md#close)

#### Throws

[WorktreeUnavailableError](/api/rx-plugin-working-tree/classes/WorktreeUnavailableError.md) 没配置快照库、后端不支持、运行时没有 Web Locks；分支不存在或本地只有
metadata；提交不可达、路径上有认不出的实体、或有进行中的恢复（与 `restore()` 同一口径）

---

### prune() \{#prune\}

```ts
prune(): Promise<readonly string[]>;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-manager.ts:307](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-manager.ts#L307)

回收没人在用的检出位：会话归属的，没建完的（`building`），以及持有的分支已经不在了的可写检出位。持久归属且已建完的留着。
还回收没有登记行的孤儿表集（US-314 B2.6）：影子表、分支上的持有键或激活态行还在，登记行却没了。

#### Returns

`Promise`&lt;readonly `string`[]&gt;

回收掉的检出位 id；孤儿表集没有 id，交回它的表集后缀（`wt_…`）

#### Throws

AggregateError 有检出位没回收掉；其余的照常回收

#### Remarks

只碰拿得到锁的：别的标签页（或本页）正打开着、认领着的检出位，锁在它们手里。删库之前先用空实体集连一次快照库，
标记迁移在不是快照库的已有库上会当场失败——工厂配错、指到了主库存储时，这里报错而不是把主库删掉。
没配快照库时只读检出位跳过（它们的库连不上）；可写检出位的表在主库里，照常回收。
连接期判定有孤儿（判据同上、且锁没人持有）时，插件在连上之后跑一次，见 `worktree-startup-reclaim.ts`。

---

### release() \{#release\}

```ts
release(id): Promise<void>;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-manager.ts:364](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-manager.ts#L364)

交出对一个可写检出位的认领：挂在它上面就先挂回主检出位，再还锁。表集、持有键与登记行都留着。

#### Parameters

| Parameter | Type     | Description                             |
| --------- | -------- | --------------------------------------- |
| `id`      | `string` | 检出位 id；本上下文没认领它时什么也不做 |

#### Returns

`Promise`&lt;`void`&gt;

#### Remarks

持久归属的之后任何一处都能再 [WorktreeManager.mount](#mount)；会话归属的留给 `prune()` 回收。

---

### remove() \{#remove\}

```ts
remove(id): Promise<void>;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-manager.ts:377](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-manager.ts#L377)

删掉一个可写检出位：挂在它上面就先挂回主检出位，再一笔事务删表集、放开持有的分支、删登记行。

#### Parameters

| Parameter | Type     | Description                           |
| --------- | -------- | ------------------------------------- |
| `id`      | `string` | 检出位 id；登记行已经不在时什么也不做 |

#### Returns

`Promise`&lt;`void`&gt;

#### Throws

[WorktreeUnavailableError](/api/rx-plugin-working-tree/classes/WorktreeUnavailableError.md) `in_use`：它被别处认领着；`not_found`：它是只读检出位（用视图的 `close()`）

#### Remarks

未提交的改动留在分支上：检出位里的写都记进了那条分支的变更日志，之后切过去照样读得到（git 删 worktree 时它们会丢，这里不会）。

---

### rename() \{#rename\}

```ts
rename(id, name): Promise<Worktree>;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-manager.ts:392](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-manager.ts#L392)

给一个可写检出位改名（GitHub Desktop 的 Rename…）。

#### Parameters

| Parameter | Type     | Description                                                |
| --------- | -------- | ---------------------------------------------------------- |
| `id`      | `string` | 检出位 id                                                  |
| `name`    | `string` | 新名字：去掉首尾空白后不能为空，不能与另一个可写检出位重名 |

#### Returns

`Promise`&lt;[`Worktree`](/api/rx-plugin-working-tree/classes/Worktree.md)&gt;

改名之后的登记行

#### Throws

[WorktreeUnavailableError](/api/rx-plugin-working-tree/classes/WorktreeUnavailableError.md) `invalid_name` / `name_taken`；`not_found`：没有这个检出位，或它是只读检出位

#### Remarks

主检出位没有登记行，改不了名。名字只是给人看的标签：表集、持有键与锁都按 id 走，改名不碰它们，也不用认领。

---

### stop() \{#stop\}

```ts
stop(): void;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-manager.ts:177](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-manager.ts#L177)

**`Internal`**

停止检出位命令并取消尚未执行的任务；由实例销毁入口调用。

#### Returns

`void`
