# PullOptions

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:155](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L155)

Pull 操作选项

## Properties

### conflictResolver? \{#conflictresolver\}

```ts
conflictResolver?: ConflictResolver;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:190](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L190)

冲突解决器

拉取时检测到本地未同步变更与远端变更针对同一实体即调用。
不传则用 [LWWConflictResolver](/api/rx/classes/LWWConflictResolver.md)。

#### Remarks

批量路径与逐仓库路径都会透传，两条路径对同一份冲突给出同样的结果。
运行时可自动应用的解决结果只有 `KEEP_LOCAL` 与 `KEEP_REMOTE`，
详见 [ConflictResolution](/api/rx/type-aliases/ConflictResolution.md)。

---

### fetchAll? \{#fetchall\}

```ts
fetchAll?: boolean;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:169](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L169)

是否自动处理分页，拉取所有数据

#### Remarks

不开时只拉一页、以 `hasMore` 告知还有剩余；分区实体每个分区各拉一页，按区快照同样一页一停，进度逐页落库，下一次接着拉。

#### Default

```ts
false;
```

---

### limit? \{#limit\}

```ts
limit?: number;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:160](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L160)

单次拉取的最大数量；必须是正整数，否则拉取入口直接抛 `AiaoRxError`，一个请求都不发

#### Default

```ts
1000;
```

---

### repositoryFilter? \{#repositoryfilter\}

```ts
repositoryFilter?: (string | RepositoryIdentifier)[];
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:177](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L177)

可选的实体过滤列表（用于 repository-level sync）
只拉取指定实体的变更

#### Examples

```ts
['Todo', 'User'];
```

```ts
[{ namespace: 'public', entity: 'Todo' }];
```
