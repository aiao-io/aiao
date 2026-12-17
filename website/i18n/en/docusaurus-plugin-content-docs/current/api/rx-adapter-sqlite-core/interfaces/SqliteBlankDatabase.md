# SqliteBlankDatabase

Defined in: [rx-adapter-sqlite-core/src/sqlite-core.types.ts:86](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-core.types.ts#L86)

[SqliteClientLike.describeBlankDatabase](/api/rx-adapter-sqlite-core/interfaces/SqliteClientLike.md#describeblankdatabase) 的结果。

## Properties

### description \{#description\}

```ts
readonly description: string;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-core.types.ts:92](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-core.types.ts#L92)

全部行的描述；没有对象时为空串。结构与行的描述都相同即内容相同。

---

### objects \{#objects\}

```ts
readonly objects: readonly string[];
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-core.types.ts:88](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-core.types.ts#L88)

用户对象的 `type:name`（不含 `sqlite_` 开头的内部对象），按字典序。

---

### shape \{#shape\}

```ts
readonly shape: string;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-core.types.ts:90](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-core.types.ts#L90)

结构与每张表行数的描述；没有对象时为空串。恢复先比它，相同才去读目标的行。
