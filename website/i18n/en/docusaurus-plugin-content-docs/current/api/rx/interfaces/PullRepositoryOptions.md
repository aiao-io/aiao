# PullRepositoryOptions

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:401](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L401)

拉取仓库选项

## Properties

### conflictResolver? \{#conflictresolver\}

```ts
conflictResolver?: ConflictResolver;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:455](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L455)

Repository 级 pull 过程中使用的冲突解决器。

当前运行时仅支持自动的 KEEP_LOCAL 和 KEEP_REMOTE 解决策略。
MERGE 和 DEFER 作为待办项暂未实现。

---

### fetchAll? \{#fetchall\}

```ts
fetchAll?: boolean;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:415](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L415)

是否多次请求拉取所有变更

#### Remarks

不开时只拉一页、以 `hasMore` 告知还有剩余；分区实体每个分区各拉一页，按区快照同样一页一停，进度逐页落库，下一次接着拉。

#### Default

```ts
false;
```

---

### filter? \{#filter\}

```ts
filter?: RuleGroup;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:447](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L447)

行级过滤条件（用于 SyncType.Filter）

设置后只拉取满足条件的实体对应的变更；条件作用在实体表而非 AiaoRxChange 表。

#### Example

```ts
// 只拉取最近 30 天的数据
filter: {
  combinator: 'and',
  rules: [{ field: 'updatedAt', operator: '>=', value: thirtyDaysAgo }]
}
```

---

### includeRelated? \{#includerelated\}

```ts
includeRelated?: boolean;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:431](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L431)

是否包含关联实体（级联同步）

为 true 时：

- 自动拉取所有父实体（外键引用）
- 按拓扑顺序：父 -\> 子
- 示例：拉取 Post 时会自动拉取 User

为 false 时：

- 仅同步指定的仓库
- 如果父实体未同步，可能导致外键约束错误

#### Default

```ts
true;
```

---

### limit? \{#limit\}

```ts
limit?: number;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:406](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L406)

单次请求拉取的最大变更数；必须是正整数，否则 `pullRepository` 直接抛 `AiaoRxError`，一个请求都不发

#### Default

```ts
1000;
```
