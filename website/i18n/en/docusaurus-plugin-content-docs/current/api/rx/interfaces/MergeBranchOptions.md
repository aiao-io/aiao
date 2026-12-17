# MergeBranchOptions

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:660](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L660)

分支合并选项

## Properties

### deleteSource? \{#deletesource\}

```ts
deleteSource?: boolean;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:671](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L671)

合并后是否删除源分支

#### Default

```ts
false;
```

---

### strategy? \{#strategy\}

```ts
strategy?: MergeStrategy;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:665](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L665)

合并策略

#### Default

```ts
'squash';
```
