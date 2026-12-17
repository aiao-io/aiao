# SearchEngineQuery

Defined in: [rx-plugin-search/src/core/search-engine.ts:39](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/search-engine.ts#L39)

`createSearchEngine().search(...)` 入参。

## Properties

### compiled \{#compiled\}

```ts
readonly compiled: CompiledQuery | null;
```

Defined in: [rx-plugin-search/src/core/search-engine.ts:61](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/search-engine.ts#L61)

已编译查询；`null` 直接返回空数组

---

### entity \{#entity\}

```ts
readonly entity: string;
```

Defined in: [rx-plugin-search/src/core/search-engine.ts:53](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/search-engine.ts#L53)

业务实体名（面向展示）

---

### fields \{#fields\}

```ts
readonly fields: readonly string[];
```

Defined in: [rx-plugin-search/src/core/search-engine.ts:57](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/search-engine.ts#L57)

参与搜索的字段列表；顺序 = FTS5 列声明顺序（列索引从 0 起）

---

### fieldSpecs? \{#fieldspecs\}

```ts
readonly fieldSpecs?: readonly FtsField[];
```

Defined in: [rx-plugin-search/src/core/search-engine.ts:59](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/search-engine.ts#L59)

字段元数据，用于构造 array/scalar 安全 snippet

---

### offset \{#offset\}

```ts
readonly offset: number;
```

Defined in: [rx-plugin-search/src/core/search-engine.ts:65](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/search-engine.ts#L65)

内存 over-fetch 偏移。每字段子查询取 `offset + pageSize` 行，SQL OFFSET 固定为 0

---

### pageSize \{#pagesize\}

```ts
readonly pageSize: number;
```

Defined in: [rx-plugin-search/src/core/search-engine.ts:63](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/search-engine.ts#L63)

单页结果数上限

---

### primaryKey \{#primarykey\}

```ts
readonly primaryKey: string;
```

Defined in: [rx-plugin-search/src/core/search-engine.ts:55](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/search-engine.ts#L55)

业务表主键列名（= FTS5 rowid）

---

### schema? \{#schema\}

```ts
readonly schema?: string;
```

Defined in: [rx-plugin-search/src/core/search-engine.ts:51](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/search-engine.ts#L51)

PostgreSQL schema 名（= 实体的 `namespace`）；SQLite 后端忽略。

与 [SearchEngineQuery.sqlTable](#sqltable) 是同一个 namespace 的两种落法，
不能互相替代：pg 适配器建的是 `"<namespace>"."<table>"`，
sqlite 适配器建的是 `<namespace>$<table>`。

---

### snippetLength? \{#snippetlength\}

```ts
readonly snippetLength?: number;
```

Defined in: [rx-plugin-search/src/core/search-engine.ts:67](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/search-engine.ts#L67)

snippet 长度（字符），默认 120

---

### sqlTable? \{#sqltable\}

```ts
readonly sqlTable?: string;
```

Defined in: [rx-plugin-search/src/core/search-engine.ts:43](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/search-engine.ts#L43)

SQLite 物理表名（含 namespace 前缀）

---

### table \{#table\}

```ts
readonly table: string;
```

Defined in: [rx-plugin-search/src/core/search-engine.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/search-engine.ts#L41)

业务表名
