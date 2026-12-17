# WorkingTreeAsyncStates

Defined in: [rx-plugin-working-tree/src/working-tree/async-state.ts:145](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/async-state.ts#L145)

三端入口持有的全部状态，一项能力一个字段。

## Remarks

键集是 US-306 阶段 C 收口的六项，加上 T110 补进来的 `restore()` / `restoreSession()`，
再加 T123 补进来的 `switchBranch()`，加上 commit 明细侧的 `commitChanges()`，
与 auto-enable 补进来的 `enableIfEmpty()`——tri-framework-api.md §3 清单十二项到齐；US-314 阶段 A 又补进
从提交建分支的 `checkBranchFromCommit()` / `createBranchFromCommit()`，共十四项；US-319 补进导入远端提交的
`importCommits()` 与导出侧的 `exportCommits()`，共十六项。

`importCommitsState` 走**命令**状态：被拒的十种成因与「同一批再导入一次」的 no-op 都是结果，不是「没有内容」。
`exportCommitsState` 走**查询**状态：一页空的导出就是「那个提交之后没有新提交」，正是上传逻辑要分开处理的那个空。

`switchBranchState` 走**命令**状态而不是查询：切分支没有「空」这一形态，成功就是切过去了
（`VersionManager.switchBranch()` 返回 `void`），被 `requireClean` 拒掉则是一次
`WorkingTreeDirtyError`，落在 `error` 相位。切到当前分支是一次 no-op **成功**，
与 `discard()` 的 `discardedCount: 0` 同形，不是「这里没有内容」。

做成一个记录而不是十六个独立容器：三端的响应式原语都按「一次写入触发一次通知」工作，
十六个容器就是十六条通知路径，而一次 `commit()` 会同时改 `commitState` 与 `statusState`
（命令成功后刷新摘要）——两条路径先后到达时，UI 会看到「提交成功了但摘要还是旧的」
这一帧。

## Properties

### checkBranchFromCommitState \{#checkbranchfromcommitstate\}

```ts
readonly checkBranchFromCommitState: WorkingTreeCommandState<WorkingTreeBranchFromCommitCheck>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/async-state.ts:183](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/async-state.ts#L183)

`checkBranchFromCommit()` 的状态；**没有 empty** —— 能建与三种被拒成因都是结果

---

### commitChangesState \{#commitchangesstate\}

```ts
readonly commitChangesState: WorkingTreeQueryState<CommitChangeSetPage>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/async-state.ts:165](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/async-state.ts#L165)

`commitChanges()` 的状态；空即「这个 commit 没有任何变更单元」（基线节点）

---

### commitState \{#commitstate\}

```ts
readonly commitState: WorkingTreeCommandState<CommitResult>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/async-state.ts:168](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/async-state.ts#L168)

`commit()` 的状态；**没有 empty**

---

### createBranchFromCommitState \{#createbranchfromcommitstate\}

```ts
readonly createBranchFromCommitState: WorkingTreeCommandState<WorkingTreeCreateBranchFromCommitResult>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/async-state.ts:186](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/async-state.ts#L186)

`createBranchFromCommit()` 的状态；**没有 empty** —— 建好了与三种被拒成因都是结果

---

### diffState \{#diffstate\}

```ts
readonly diffState: WorkingTreeQueryState<WorkingTreeDiff>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/async-state.ts:159](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/async-state.ts#L159)

`diff()` 的状态；空即「没有可展示的改动」

---

### discardState \{#discardstate\}

```ts
readonly discardState: WorkingTreeCommandState<WorkingTreeDiscardResult>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/async-state.ts:171](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/async-state.ts#L171)

`discard()` 的状态；**没有 empty**

---

### enableIfEmptyState \{#enableifemptystate\}

```ts
readonly enableIfEmptyState: WorkingTreeCommandState<WorkingTreeEnableIfEmptyResult>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/async-state.ts:153](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/async-state.ts#L153)

`enableIfEmpty()` 的状态；**没有 empty** —— `not_empty` 是结果，不是「没有内容」

---

### enableState \{#enablestate\}

```ts
readonly enableState: WorkingTreeCommandState<CommitCapabilityInfo>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/async-state.ts:150](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/async-state.ts#L150)

`enable()` 的状态

---

### exportCommitsState \{#exportcommitsstate\}

```ts
readonly exportCommitsState: WorkingTreeQueryState<CommitExportPage>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/async-state.ts:192](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/async-state.ts#L192)

`exportCommits()` 的状态；空即「那个提交之后这条分支上没有新提交」（US-319）

---

### importCommitsState \{#importcommitsstate\}

```ts
readonly importCommitsState: WorkingTreeCommandState<CommitImportResult>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/async-state.ts:189](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/async-state.ts#L189)

`importCommits()` 的状态；**没有 empty** —— 被拒的各种成因与 no-op 都是结果（US-319）

---

### isEnabledState \{#isenabledstate\}

```ts
readonly isEnabledState: WorkingTreeCommandState<boolean>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/async-state.ts:147](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/async-state.ts#L147)

`isEnabled()` 的状态

---

### listCommitsState \{#listcommitsstate\}

```ts
readonly listCommitsState: WorkingTreeQueryState<CommitLogPage>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/async-state.ts:162](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/async-state.ts#L162)

`listCommits()` 的状态；空即「这个分支还没有历史」

---

### restoreSessionState \{#restoresessionstate\}

```ts
readonly restoreSessionState: WorkingTreeQueryState<
  | WorkingTreeRestoreSessionInfo
  | null>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/async-state.ts:177](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/async-state.ts#L177)

`restoreSession()` 的状态；空即「当前分支没有未结束的恢复会话」

---

### restoreState \{#restorestate\}

```ts
readonly restoreState: WorkingTreeCommandState<WorkingTreeRestoreResult>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/async-state.ts:174](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/async-state.ts#L174)

`restore()` 的状态；**没有 empty** —— 五个被拒成因与 `restoredCount: 0` 都是结果

---

### statusState \{#statusstate\}

```ts
readonly statusState: WorkingTreeQueryState<WorkingTreeStatus>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/async-state.ts:156](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/async-state.ts#L156)

`status()` 的状态；空即「没有未提交变更」

---

### switchBranchState \{#switchbranchstate\}

```ts
readonly switchBranchState: WorkingTreeCommandState<void>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/async-state.ts:180](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/async-state.ts#L180)

`switchBranch()` 的状态；**没有 empty** —— 切换只有「切过去了」与「被拒/出错」两种结局
