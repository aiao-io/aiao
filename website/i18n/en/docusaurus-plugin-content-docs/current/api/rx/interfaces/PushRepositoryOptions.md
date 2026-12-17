# PushRepositoryOptions

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:461](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L461)

推送仓库选项

## Properties

### batchSize? \{#batchsize\}

```ts
batchSize?: number;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:466](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L466)

单批次推送的最大变更数

#### Default

```ts
1000;
```

---

### includeRelated? \{#includerelated\}

```ts
includeRelated?: boolean;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:482](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L482)

是否包含关联实体（级联同步）

为 true 时：

- 连同目标所在的连通分量一起推：它引用的父实体、引用它的子实体，以及沿外键能连到的其余实体
- 跨仓顺序只由外键决定：删除子先父后，新建与修改父先子后
- 示例：推送 Post 时会先推它引用的 User，推送 User 时会一并推引用它的 Post

为 false 时：

- 仅同步指定的仓库
- 可能导致远程数据不完整

#### Default

```ts
true;
```
