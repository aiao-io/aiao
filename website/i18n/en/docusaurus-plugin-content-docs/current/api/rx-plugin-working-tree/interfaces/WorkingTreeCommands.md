# WorkingTreeCommands

Defined in: [rx-plugin-working-tree/src/working-tree/working-tree-commands.ts:84](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/working-tree-commands.ts#L84)

三端入口对外暴露的十六个命令；签名与 [WorkingTreeManager](/api/rx-plugin-working-tree/classes/WorkingTreeManager.md)
（以及 `switchBranch` 那一个 [VersionManager](/api/rx-plugin-history/interfaces/VersionManager.md)）上的同名方法一致。

## Remarks

**签名不做框架化改写**：入参与返回值用的都是核心那一份类型（§1「共享同一份核心类型，
不各自重定义」）。`commit()` 在这里同样是「两个位置参数、CAS 落败走返回值」，
没有为了「好用」而省掉三个捕获位的重载——省掉它就等于让入口内部自己读一次 revision，
而内部读到的恒等于当前值，CAS 永远命中（FR-031 当场失效）。

## Properties

### checkBranchFromCommit \{#checkbranchfromcommit\}

```ts
readonly checkBranchFromCommit: (commitId) => Promise<WorkingTreeBranchFromCommitCheck>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/working-tree-commands.ts:113](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/working-tree-commands.ts#L113)

判一个可达提交能不能拿来建分支；三种被拒成因走返回值，不是异常

#### Parameters

| Parameter  | Type     |
| ---------- | -------- |
| `commitId` | `string` |

#### Returns

`Promise`&lt;[`WorkingTreeBranchFromCommitCheck`](/api/rx-plugin-working-tree/type-aliases/WorkingTreeBranchFromCommitCheck.md)&gt;

---

### commit \{#commit\}

```ts
readonly commit: (message, options) => Promise<CommitResult>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/working-tree-commands.ts:100](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/working-tree-commands.ts#L100)

提交工作树里的全部未提交单元；**没有「空成功」**，零变更时原样抛 `empty_commit`

#### Parameters

| Parameter | Type                                                                       |
| --------- | -------------------------------------------------------------------------- |
| `message` | `string`                                                                   |
| `options` | [`CommitOptions`](/api/rx-plugin-working-tree/interfaces/CommitOptions.md) |

#### Returns

`Promise`&lt;[`CommitResult`](/api/rx-plugin-working-tree/type-aliases/CommitResult.md)&gt;

---

### commitChanges \{#commitchanges\}

```ts
readonly commitChanges: (commitId) => Promise<CommitChangeSetPage>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/working-tree-commands.ts:98](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/working-tree-commands.ts#L98)

一个 commit 的全部变更单元；基线节点的零单元是 `empty` 相位

#### Parameters

| Parameter  | Type     |
| ---------- | -------- |
| `commitId` | `string` |

#### Returns

`Promise`&lt;[`CommitChangeSetPage`](/api/rx-plugin-working-tree/interfaces/CommitChangeSetPage.md)&gt;

---

### createBranchFromCommit \{#createbranchfromcommit\}

```ts
readonly createBranchFromCommit: (branchId, commitId) => Promise<WorkingTreeCreateBranchFromCommitResult>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/working-tree-commands.ts:115](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/working-tree-commands.ts#L115)

从一个可达提交建分支，不切换；三种被拒成因走返回值，不是异常

#### Parameters

| Parameter  | Type     |
| ---------- | -------- |
| `branchId` | `string` |
| `commitId` | `string` |

#### Returns

`Promise`&lt;[`WorkingTreeCreateBranchFromCommitResult`](/api/rx-plugin-working-tree/type-aliases/WorkingTreeCreateBranchFromCommitResult.md)&gt;

---

### diff \{#diff\}

```ts
readonly diff: (options?) => Promise<WorkingTreeDiff>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/working-tree-commands.ts:94](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/working-tree-commands.ts#L94)

当前分支相对 HEAD 的未提交改动；零条目是 `empty` 相位

#### Parameters

| Parameter  | Type                                                                                         |
| ---------- | -------------------------------------------------------------------------------------------- |
| `options?` | [`WorkingTreeDiffOptions`](/api/rx-plugin-working-tree/interfaces/WorkingTreeDiffOptions.md) |

#### Returns

`Promise`&lt;[`WorkingTreeDiff`](/api/rx-plugin-working-tree/interfaces/WorkingTreeDiff.md)&gt;

---

### discard \{#discard\}

```ts
readonly discard: (options) => Promise<WorkingTreeDiscardResult>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/working-tree-commands.ts:102](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/working-tree-commands.ts#L102)

把工作树整体退回 HEAD；`discardedCount: 0` 是 no-op，不是 empty

#### Parameters

| Parameter | Type                                                                                         |
| --------- | -------------------------------------------------------------------------------------------- |
| `options` | [`WorkingTreeCredentials`](/api/rx-plugin-working-tree/interfaces/WorkingTreeCredentials.md) |

#### Returns

`Promise`&lt;[`WorkingTreeDiscardResult`](/api/rx-plugin-working-tree/type-aliases/WorkingTreeDiscardResult.md)&gt;

---

### enable \{#enable\}

```ts
readonly enable: () => Promise<CommitCapabilityInfo>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/working-tree-commands.ts:88](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/working-tree-commands.ts#L88)

启用提交能力；成功后顺带重读一次 status

#### Returns

`Promise`&lt;[`CommitCapabilityInfo`](/api/rx-plugin-working-tree/interfaces/CommitCapabilityInfo.md)&gt;

---

### enableIfEmpty \{#enableifempty\}

```ts
readonly enableIfEmpty: () => Promise<WorkingTreeEnableIfEmptyResult>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/working-tree-commands.ts:90](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/working-tree-commands.ts#L90)

库为空时自动启用、有内容时跳过；三种结局后都顺带重读一次 status

#### Returns

`Promise`&lt;[`WorkingTreeEnableIfEmptyResult`](/api/rx-plugin-working-tree/type-aliases/WorkingTreeEnableIfEmptyResult.md)&gt;

---

### exportCommits \{#exportcommits\}

```ts
readonly exportCommits: (options?) => Promise<CommitExportPage>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/working-tree-commands.ts:125](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/working-tree-commands.ts#L125)

列出某个提交之后的提交供上传；那之后没有新提交是 `empty` 相位（US-319）

#### Parameters

| Parameter  | Type                                                                                   |
| ---------- | -------------------------------------------------------------------------------------- |
| `options?` | [`CommitExportOptions`](/api/rx-plugin-working-tree/interfaces/CommitExportOptions.md) |

#### Returns

`Promise`&lt;[`CommitExportPage`](/api/rx-plugin-working-tree/interfaces/CommitExportPage.md)&gt;

---

### importCommits \{#importcommits\}

```ts
readonly importCommits: (commits, options) => Promise<CommitImportResult>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/working-tree-commands.ts:120](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/working-tree-commands.ts#L120)

导入一段远端提交并快进分支头；被拒走返回值，不是异常。无论结果都重读一次 status（US-319）

#### Parameters

| Parameter | Type                                                                                                |
| --------- | --------------------------------------------------------------------------------------------------- |
| `commits` | readonly [`CommitExchangeRecord`](/api/rx-plugin-working-tree/interfaces/CommitExchangeRecord.md)[] |
| `options` | [`WorkingTreeCredentials`](/api/rx-plugin-working-tree/interfaces/WorkingTreeCredentials.md)        |

#### Returns

`Promise`&lt;[`CommitImportResult`](/api/rx-plugin-working-tree/type-aliases/CommitImportResult.md)&gt;

---

### isEnabled \{#isenabled\}

```ts
readonly isEnabled: () => Promise<boolean>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/working-tree-commands.ts:86](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/working-tree-commands.ts#L86)

这个库启没启用提交能力；`boolean` 没有空形态，因此走命令状态

#### Returns

`Promise`&lt;`boolean`&gt;

---

### listCommits \{#listcommits\}

```ts
readonly listCommits: (options?) => Promise<CommitLogPage>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/working-tree-commands.ts:96](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/working-tree-commands.ts#L96)

当前分支的可达提交历史；空历史是 `empty` 相位

#### Parameters

| Parameter  | Type                                                                             |
| ---------- | -------------------------------------------------------------------------------- |
| `options?` | [`CommitLogOptions`](/api/rx-plugin-working-tree/interfaces/CommitLogOptions.md) |

#### Returns

`Promise`&lt;[`CommitLogPage`](/api/rx-plugin-working-tree/interfaces/CommitLogPage.md)&gt;

---

### restore \{#restore\}

```ts
readonly restore: (target, options) => Promise<WorkingTreeRestoreResult>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/working-tree-commands.ts:104](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/working-tree-commands.ts#L104)

把一个可达历史 commit 的内容写回工作树；五个被拒成因走返回值，不是异常

#### Parameters

| Parameter | Type                                                                                             |
| --------- | ------------------------------------------------------------------------------------------------ |
| `target`  | [`WorkingTreeRestoreTarget`](/api/rx-plugin-working-tree/interfaces/WorkingTreeRestoreTarget.md) |
| `options` | [`WorkingTreeCredentials`](/api/rx-plugin-working-tree/interfaces/WorkingTreeCredentials.md)     |

#### Returns

`Promise`&lt;[`WorkingTreeRestoreResult`](/api/rx-plugin-working-tree/type-aliases/WorkingTreeRestoreResult.md)&gt;

---

### restoreSession \{#restoresession\}

```ts
readonly restoreSession: () => Promise<
  | WorkingTreeRestoreSessionInfo
  | null>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/working-tree-commands.ts:109](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/working-tree-commands.ts#L109)

当前分支那个未结束的恢复会话；没有就是 `null`，落在 `empty` 相位

#### Returns

`Promise`&lt;
\| [`WorkingTreeRestoreSessionInfo`](/api/rx-plugin-working-tree/interfaces/WorkingTreeRestoreSessionInfo.md)
\| `null`&gt;

---

### status \{#status\}

```ts
readonly status: () => Promise<WorkingTreeStatus>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/working-tree-commands.ts:92](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/working-tree-commands.ts#L92)

当前分支的工作树摘要；干净工作树是 `empty` 相位

#### Returns

`Promise`&lt;[`WorkingTreeStatus`](/api/rx-plugin-working-tree/interfaces/WorkingTreeStatus.md)&gt;

---

### switchBranch \{#switchbranch\}

```ts
readonly switchBranch: (branchId, options?) => Promise<void>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/working-tree-commands.ts:111](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/working-tree-commands.ts#L111)

切到另一条分支；成功后顺带重读一次 status。被 `requireClean` 拒掉时**抛** `WorkingTreeDirtyError`

#### Parameters

| Parameter  | Type                                                                                         |
| ---------- | -------------------------------------------------------------------------------------------- |
| `branchId` | `string`                                                                                     |
| `options?` | [`AiaoRxBranchSwitchPreconditions`](/api/rx/type-aliases/AiaoRxBranchSwitchPreconditions.md) |

#### Returns

`Promise`&lt;`void`&gt;
