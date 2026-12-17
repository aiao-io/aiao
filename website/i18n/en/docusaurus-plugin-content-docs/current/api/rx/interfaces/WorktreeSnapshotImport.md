# WorktreeSnapshotImport

Defined in: [rx/src/worktree-snapshot.interface.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/worktree-snapshot.interface.ts#L42)

一次快照导入：复制的表，与叠在复制出来的行上的增量。

## Properties

### actions \{#actions\}

```ts
readonly actions: SwitchVersionActions;
```

Defined in: [rx/src/worktree-snapshot.interface.ts:51](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/worktree-snapshot.interface.ts#L51)

从主库当前 active 分支走到目标点的增量。

#### Remarks

补丁是变更日志里的存储形态，加密列是信封；只含快照实例上有的实体。

---

### tables \{#tables\}

```ts
readonly tables: readonly WorktreeSnapshotTable[];
```

Defined in: [rx/src/worktree-snapshot.interface.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/worktree-snapshot.interface.ts#L44)

要复制的表
