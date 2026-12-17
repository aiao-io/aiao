# JoinContext

Defined in: [rx-adapter-sqlite-core/src/query/join\_sql.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/query/join_sql.ts#L32)

JOIN 规划过程中的共享上下文：别名表、关系别名与字段别名映射。

## Properties

### baseAlias \{#basealias\}

```ts
baseAlias: string;
```

Defined in: [rx-adapter-sqlite-core/src/query/join\_sql.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/query/join_sql.ts#L40)

查询根表的别名

#### Remarks

主查询是主表别名 `_`，EXISTS 子查询是 `child`，递归 CTE 的递归成员是 `children`。
关系路径的第一跳挂到这个别名上，否则子查询里的 JOIN 会引用外层的表（SQLC-010）。

---

### fieldAliasMap \{#fieldaliasmap\}

```ts
fieldAliasMap: Map<string, string>;
```

Defined in: [rx-adapter-sqlite-core/src/query/join\_sql.ts:43](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/query/join_sql.ts#L43)

---

### joinMap \{#joinmap\}

```ts
joinMap: Map<Readonly<EntityMetadataType>, JoinOptions[]>;
```

Defined in: [rx-adapter-sqlite-core/src/query/join\_sql.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/query/join_sql.ts#L41)

---

### relationAliasMap \{#relationaliasmap\}

```ts
relationAliasMap: Map<string, string>;
```

Defined in: [rx-adapter-sqlite-core/src/query/join\_sql.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/query/join_sql.ts#L44)

---

### usedAliases \{#usedaliases\}

```ts
usedAliases: Set<string>;
```

Defined in: [rx-adapter-sqlite-core/src/query/join\_sql.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/query/join_sql.ts#L42)
