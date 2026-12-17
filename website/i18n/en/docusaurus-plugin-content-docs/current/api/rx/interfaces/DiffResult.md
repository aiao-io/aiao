# DiffResult

Defined in: [rx/src/repository/diff-metadata.ts:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/diff-metadata.ts#L31)

Diff 结果，包含分类后的实体 ID

## Properties

### freshIds \{#freshids\}

```ts
freshIds: string[];
```

Defined in: [rx/src/repository/diff-metadata.ts:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/diff-metadata.ts#L37)

两者都存在且本地是最新——跳过拉取

---

### missingIds \{#missingids\}

```ts
missingIds: string[];
```

Defined in: [rx/src/repository/diff-metadata.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/diff-metadata.ts#L33)

存在于远程但本地不存在——需要拉取

---

### orphanIds \{#orphanids\}

```ts
orphanIds: string[];
```

Defined in: [rx/src/repository/diff-metadata.ts:39](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/diff-metadata.ts#L39)

存在于本地但不在远程结果集中——可能已被删除或不在过滤范围内

---

### staleIds \{#staleids\}

```ts
staleIds: string[];
```

Defined in: [rx/src/repository/diff-metadata.ts:35](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/diff-metadata.ts#L35)

两者都存在但本地已过期——需要更新
