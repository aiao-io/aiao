# SwitchVersionSqlItem

Defined in: [rx-adapter-sqlite-core/src/version/switch-result.utils.ts:84](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/version/switch-result.utils.ts#L84)

版本切换中某一类操作（删除/插入/更新）的 SQL 集合及其变更记录。

## Properties

### beforeInserts? \{#beforeinserts\}

```ts
beforeInserts?: boolean;
```

Defined in: [rx-adapter-sqlite-core/src/version/switch-result.utils.ts:95](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/version/switch-result.utils.ts#L95)

更新项是否排在全部插入之前执行（声明了区间排他的实体，US-030 AC#14）。
语句已按「收窄类在前」排好，见核心 `orderExclusionUpdates`。

---

### changes \{#changes\}

```ts
changes: Map<AiaoRxEntityId, SwitchVersionChangeData>;
```

Defined in: [rx-adapter-sqlite-core/src/version/switch-result.utils.ts:90](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/version/switch-result.utils.ts#L90)

---

### ids \{#ids\}

```ts
ids: Set<AiaoRxEntityId>;
```

Defined in: [rx-adapter-sqlite-core/src/version/switch-result.utils.ts:86](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/version/switch-result.utils.ts#L86)

---

### metadata \{#metadata\}

```ts
metadata: EntityMetadata;
```

Defined in: [rx-adapter-sqlite-core/src/version/switch-result.utils.ts:85](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/version/switch-result.utils.ts#L85)

---

### selectStatements? \{#selectstatements\}

```ts
selectStatements?: SqliteStatement[];
```

Defined in: [rx-adapter-sqlite-core/src/version/switch-result.utils.ts:88](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/version/switch-result.utils.ts#L88)

---

### statements \{#statements\}

```ts
statements: SqliteStatement[];
```

Defined in: [rx-adapter-sqlite-core/src/version/switch-result.utils.ts:87](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/version/switch-result.utils.ts#L87)

---

### successResults? \{#successresults\}

```ts
successResults?: SqliteSuccessResult;
```

Defined in: [rx-adapter-sqlite-core/src/version/switch-result.utils.ts:89](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/version/switch-result.utils.ts#L89)
