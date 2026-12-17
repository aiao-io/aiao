# WorkingTreeResource

Defined in: [rx-plugin-working-tree-angular/src/use-working-tree.ts:71](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-working-tree.ts#L71)

[useWorkingTree](/api/rx-plugin-working-tree-angular/functions/useWorkingTree.md) 的返回值。

## Remarks

十六个状态字段与核心的 `WorkingTreeAsyncStates` 一一对应，只是每一项各自装进 `Signal`：
模板只读了 `statusState` 时，一次 `diff()` 的相位变化不会让它重新求值。十六个方法的签名
与插件包 `WorkingTreeManager`（`switchBranch` 那一个是 `VersionManager`）上的同名方法完全
一致 —— 入参与返回值用的都是 `@aiao/rx-plugin-working-tree` 那一份类型，
本包**不重定义**（tri-framework-api.md §1）。

三端等价实现：React `useWorkingTree()`（渲染快照）、Vue `useWorkingTree()`
（`ComputedRef`），字段名、方法名与语义完全一致，只是容器形态不同。入口绑定创建时注入的库：
注入器里的库不会换，换库就是重建组件（React 版在 Provider 换库时自己回到初态）。

`restore()` 的五个被拒成因走**返回值**而不是异常，`restoreState` 因此也**没有 empty**：
「被拒」与「一条都没恢复」都是结果，不是「没有结果」。`restoreSessionState` 的空则只有一个
含义 —— 当前分支没有未结束的恢复会话；`conflicted` 的会话照样**不是**空，它仍占着唯一索引、
仍拦着下一次恢复。

`switchBranch(branchId, options?)` 的 `WorkingTreeSwitchBranchOptions` 由 T123 接进来：
不传第二参时与今天逐字节一致（无条件切换），`{ requireClean: true }` 在工作树非空时**抛**
`WorkingTreeDirtyError` —— 被拒不是返回值，因为那一刻分支根本没切。

`importCommits(commits, options)` / `exportCommits(options?)` 由 US-319 接进来：导入的十种被拒成因
（`not_fast_forward`、`fingerprint_mismatch`、`precondition_mismatch` 等）走**返回值**，`importCommitsState` 因此**没有 empty**，成功与否
都重读一次 status（HEAD 快进过，或面板上那份凭据已经过期）；`exportCommitsState` 的空只有一个含义——那个提交之后
这条分支上没有新提交，上传逻辑据此跳过一轮。导入的提交不经 `commits$` 发事件。

## Properties

### checkBranchFromCommit \{#checkbranchfromcommit\}

```ts
readonly checkBranchFromCommit: (commitId) => Promise<WorkingTreeBranchFromCommitCheck>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-working-tree.ts:133](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-working-tree.ts#L133)

判一个可达提交能不能拿来建分支；三种被拒成因走返回值，不是异常。

#### Parameters

| Parameter  | Type     |
| ---------- | -------- |
| `commitId` | `string` |

#### Returns

`Promise`&lt;[`WorkingTreeBranchFromCommitCheck`](/api/rx-plugin-working-tree/type-aliases/WorkingTreeBranchFromCommitCheck.md)&gt;

---

### checkBranchFromCommitState \{#checkbranchfromcommitstate\}

```ts
readonly checkBranchFromCommitState: Signal<WorkingTreeCommandState<WorkingTreeBranchFromCommitCheck>>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-working-tree.ts:97](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-working-tree.ts#L97)

上一次 `checkBranchFromCommit()` 的相位；**没有 empty** —— 能建与三种被拒成因都是结果

---

### commit \{#commit\}

```ts
readonly commit: (message, options) => Promise<CommitResult>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-working-tree.ts:120](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-working-tree.ts#L120)

提交工作树里的**全部**未提交单元；CAS 落败走返回值，不是异常。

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

Defined in: [rx-plugin-working-tree-angular/src/use-working-tree.ts:118](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-working-tree.ts#L118)

读一个 commit 的全部变更单元。

#### Parameters

| Parameter  | Type     |
| ---------- | -------- |
| `commitId` | `string` |

#### Returns

`Promise`&lt;[`CommitChangeSetPage`](/api/rx-plugin-working-tree/interfaces/CommitChangeSetPage.md)&gt;

---

### commitChangesState \{#commitchangesstate\}

```ts
readonly commitChangesState: Signal<WorkingTreeQueryState<CommitChangeSetPage>>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-working-tree.ts:85](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-working-tree.ts#L85)

单个 commit 变更集的相位；零变更单元（基线节点）是 `empty`

---

### commitState \{#commitstate\}

```ts
readonly commitState: Signal<WorkingTreeCommandState<CommitResult>>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-working-tree.ts:87](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-working-tree.ts#L87)

上一次 `commit()` 的相位；**没有 empty** —— 零未提交变更是 `empty_commit` 错误

---

### createBranchFromCommit \{#createbranchfromcommit\}

```ts
readonly createBranchFromCommit: (branchId, commitId) => Promise<WorkingTreeCreateBranchFromCommitResult>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-working-tree.ts:135](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-working-tree.ts#L135)

从一个可达提交建分支，不切换、不重读 status；三种被拒成因走返回值，不是异常。

#### Parameters

| Parameter  | Type     |
| ---------- | -------- |
| `branchId` | `string` |
| `commitId` | `string` |

#### Returns

`Promise`&lt;[`WorkingTreeCreateBranchFromCommitResult`](/api/rx-plugin-working-tree/type-aliases/WorkingTreeCreateBranchFromCommitResult.md)&gt;

---

### createBranchFromCommitState \{#createbranchfromcommitstate\}

```ts
readonly createBranchFromCommitState: Signal<WorkingTreeCommandState<WorkingTreeCreateBranchFromCommitResult>>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-working-tree.ts:99](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-working-tree.ts#L99)

上一次 `createBranchFromCommit()` 的相位；**没有 empty** —— 建好了与三种被拒成因都是结果

---

### diff \{#diff\}

```ts
readonly diff: (options?) => Promise<WorkingTreeDiff>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-working-tree.ts:114](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-working-tree.ts#L114)

读当前分支相对 HEAD 的未提交改动。

#### Parameters

| Parameter  | Type                                                                                         |
| ---------- | -------------------------------------------------------------------------------------------- |
| `options?` | [`WorkingTreeDiffOptions`](/api/rx-plugin-working-tree/interfaces/WorkingTreeDiffOptions.md) |

#### Returns

`Promise`&lt;[`WorkingTreeDiff`](/api/rx-plugin-working-tree/interfaces/WorkingTreeDiff.md)&gt;

---

### diffState \{#diffstate\}

```ts
readonly diffState: Signal<WorkingTreeQueryState<WorkingTreeDiff>>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-working-tree.ts:81](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-working-tree.ts#L81)

未提交改动的相位；零条目是 `empty`

---

### discard \{#discard\}

```ts
readonly discard: (options) => Promise<WorkingTreeDiscardResult>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-working-tree.ts:122](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-working-tree.ts#L122)

把工作树整体退回 HEAD；成功后自动重读一次 status。

#### Parameters

| Parameter | Type                                                                                         |
| --------- | -------------------------------------------------------------------------------------------- |
| `options` | [`WorkingTreeCredentials`](/api/rx-plugin-working-tree/interfaces/WorkingTreeCredentials.md) |

#### Returns

`Promise`&lt;[`WorkingTreeDiscardResult`](/api/rx-plugin-working-tree/type-aliases/WorkingTreeDiscardResult.md)&gt;

---

### discardState \{#discardstate\}

```ts
readonly discardState: Signal<WorkingTreeCommandState<WorkingTreeDiscardResult>>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-working-tree.ts:89](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-working-tree.ts#L89)

上一次 `discard()` 的相位；**没有 empty** —— `discardedCount: 0` 是成功的 no-op

---

### enable \{#enable\}

```ts
readonly enable: () => Promise<CommitCapabilityInfo>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-working-tree.ts:108](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-working-tree.ts#L108)

启用提交能力；成功后自动重读一次 status。

#### Returns

`Promise`&lt;[`CommitCapabilityInfo`](/api/rx-plugin-working-tree/interfaces/CommitCapabilityInfo.md)&gt;

---

### enableIfEmpty \{#enableifempty\}

```ts
readonly enableIfEmpty: () => Promise<WorkingTreeEnableIfEmptyResult>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-working-tree.ts:110](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-working-tree.ts#L110)

库为空时自动启用、有内容时跳过；三种结局后都自动重读一次 status。

#### Returns

`Promise`&lt;[`WorkingTreeEnableIfEmptyResult`](/api/rx-plugin-working-tree/type-aliases/WorkingTreeEnableIfEmptyResult.md)&gt;

---

### enableIfEmptyState \{#enableifemptystate\}

```ts
readonly enableIfEmptyState: Signal<WorkingTreeCommandState<WorkingTreeEnableIfEmptyResult>>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-working-tree.ts:77](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-working-tree.ts#L77)

上一次 `enableIfEmpty()` 的相位；**没有 empty** —— `not_empty` 是结果，不是「没有内容」

---

### enableState \{#enablestate\}

```ts
readonly enableState: Signal<WorkingTreeCommandState<CommitCapabilityInfo>>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-working-tree.ts:75](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-working-tree.ts#L75)

上一次 `enable()` 的相位

---

### exportCommits \{#exportcommits\}

```ts
readonly exportCommits: (options?) => Promise<CommitExportPage>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-working-tree.ts:145](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-working-tree.ts#L145)

列出某个提交之后的提交供上传，父先于子、落库形态（US-319）。

#### Parameters

| Parameter  | Type                                                                                   |
| ---------- | -------------------------------------------------------------------------------------- |
| `options?` | [`CommitExportOptions`](/api/rx-plugin-working-tree/interfaces/CommitExportOptions.md) |

#### Returns

`Promise`&lt;[`CommitExportPage`](/api/rx-plugin-working-tree/interfaces/CommitExportPage.md)&gt;

---

### exportCommitsState \{#exportcommitsstate\}

```ts
readonly exportCommitsState: Signal<WorkingTreeQueryState<CommitExportPage>>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-working-tree.ts:103](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-working-tree.ts#L103)

上一次 `exportCommits()` 的相位；那个提交之后没有新提交是 `empty`，**带着**那一页（US-319）

---

### importCommits \{#importcommits\}

```ts
readonly importCommits: (commits, options) => Promise<CommitImportResult>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-working-tree.ts:140](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-working-tree.ts#L140)

导入一段远端提交并快进分支头；被拒走返回值，不是异常。无论结果都重读一次 status（US-319）。

#### Parameters

| Parameter | Type                                                                                                |
| --------- | --------------------------------------------------------------------------------------------------- |
| `commits` | readonly [`CommitExchangeRecord`](/api/rx-plugin-working-tree/interfaces/CommitExchangeRecord.md)[] |
| `options` | [`WorkingTreeCredentials`](/api/rx-plugin-working-tree/interfaces/WorkingTreeCredentials.md)        |

#### Returns

`Promise`&lt;[`CommitImportResult`](/api/rx-plugin-working-tree/type-aliases/CommitImportResult.md)&gt;

---

### importCommitsState \{#importcommitsstate\}

```ts
readonly importCommitsState: Signal<WorkingTreeCommandState<CommitImportResult>>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-working-tree.ts:101](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-working-tree.ts#L101)

上一次 `importCommits()` 的相位；**没有 empty** —— 被拒的各种成因与 no-op 都是结果（US-319）

---

### isEnabled \{#isenabled\}

```ts
readonly isEnabled: () => Promise<boolean>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-working-tree.ts:106](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-working-tree.ts#L106)

读取这个库启没启用提交能力。

#### Returns

`Promise`&lt;`boolean`&gt;

---

### isEnabledState \{#isenabledstate\}

```ts
readonly isEnabledState: Signal<WorkingTreeCommandState<boolean>>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-working-tree.ts:73](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-working-tree.ts#L73)

这个库启没启用提交能力；`boolean` 没有空形态，因此**没有 empty 相位**

---

### listCommits \{#listcommits\}

```ts
readonly listCommits: (options?) => Promise<CommitLogPage>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-working-tree.ts:116](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-working-tree.ts#L116)

读当前分支的可达提交历史。

#### Parameters

| Parameter  | Type                                                                             |
| ---------- | -------------------------------------------------------------------------------- |
| `options?` | [`CommitLogOptions`](/api/rx-plugin-working-tree/interfaces/CommitLogOptions.md) |

#### Returns

`Promise`&lt;[`CommitLogPage`](/api/rx-plugin-working-tree/interfaces/CommitLogPage.md)&gt;

---

### listCommitsState \{#listcommitsstate\}

```ts
readonly listCommitsState: Signal<WorkingTreeQueryState<CommitLogPage>>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-working-tree.ts:83](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-working-tree.ts#L83)

提交历史的相位；空历史是 `empty`

---

### restore \{#restore\}

```ts
readonly restore: (target, options) => Promise<WorkingTreeRestoreResult>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-working-tree.ts:124](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-working-tree.ts#L124)

把一个可达历史 commit 的内容写回工作树；被拒走返回值，不是异常。成功与否都重读 status。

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

Defined in: [rx-plugin-working-tree-angular/src/use-working-tree.ts:129](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-working-tree.ts#L129)

读当前分支那个未结束的恢复会话；没有就是 `null`。

#### Returns

`Promise`&lt;
\| [`WorkingTreeRestoreSessionInfo`](/api/rx-plugin-working-tree/interfaces/WorkingTreeRestoreSessionInfo.md)
\| `null`&gt;

---

### restoreSessionState \{#restoresessionstate\}

```ts
readonly restoreSessionState: Signal<WorkingTreeQueryState<
  | WorkingTreeRestoreSessionInfo
  | null>>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-working-tree.ts:93](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-working-tree.ts#L93)

未结束恢复会话的相位；没有会话是 `empty`，**带着**那个 `null`

---

### restoreState \{#restorestate\}

```ts
readonly restoreState: Signal<WorkingTreeCommandState<WorkingTreeRestoreResult>>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-working-tree.ts:91](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-working-tree.ts#L91)

上一次 `restore()` 的相位；**没有 empty** —— 五个被拒成因与 `restoredCount: 0` 都是结果

---

### status \{#status\}

```ts
readonly status: () => Promise<WorkingTreeStatus>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-working-tree.ts:112](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-working-tree.ts#L112)

读当前分支的工作树摘要。

#### Returns

`Promise`&lt;[`WorkingTreeStatus`](/api/rx-plugin-working-tree/interfaces/WorkingTreeStatus.md)&gt;

---

### statusState \{#statusstate\}

```ts
readonly statusState: Signal<WorkingTreeQueryState<WorkingTreeStatus>>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-working-tree.ts:79](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-working-tree.ts#L79)

工作树摘要的相位；干净工作树是 `empty`，**带着**那份 status

---

### switchBranch \{#switchbranch\}

```ts
readonly switchBranch: (branchId, options?) => Promise<void>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-working-tree.ts:131](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-working-tree.ts#L131)

切到另一条分支；被 `requireClean` 拒掉时抛 `WorkingTreeDirtyError`。成功后自动重读一次 status。

#### Parameters

| Parameter  | Type                                                                                         |
| ---------- | -------------------------------------------------------------------------------------------- |
| `branchId` | `string`                                                                                     |
| `options?` | [`AiaoRxBranchSwitchPreconditions`](/api/rx/type-aliases/AiaoRxBranchSwitchPreconditions.md) |

#### Returns

`Promise`&lt;`void`&gt;

---

### switchBranchState \{#switchbranchstate\}

```ts
readonly switchBranchState: Signal<WorkingTreeCommandState<void>>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-working-tree.ts:95](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-working-tree.ts#L95)

上一次 `switchBranch()` 的相位；**没有 empty** —— 切到当前分支是成功的 no-op
