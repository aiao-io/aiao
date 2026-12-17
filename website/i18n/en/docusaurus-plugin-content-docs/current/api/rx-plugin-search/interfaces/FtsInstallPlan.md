# FtsInstallPlan

Defined in: [rx-plugin-search/src/core/fts5-installer.ts:19](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/fts5-installer.ts#L19)

单个 entity 的 FTS5 安装计划

## Properties

### fields \{#fields\}

```ts
readonly fields: readonly FtsField[];
```

Defined in: [rx-plugin-search/src/core/fts5-installer.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/fts5-installer.ts#L48)

已抽取的可搜索字段列表

---

### primaryKey \{#primarykey\}

```ts
readonly primaryKey: string;
```

Defined in: [rx-plugin-search/src/core/fts5-installer.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/fts5-installer.ts#L46)

原表主键列名（external-content 模式 `content_rowid`）

---

### schema? \{#schema\}

```ts
readonly schema?: string;
```

Defined in: [rx-plugin-search/src/core/fts5-installer.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/fts5-installer.ts#L44)

PostgreSQL 里这张表所在的 schema（未加引号）；省略时不限定，交给 `search_path`。

#### Remarks

两套后端把 namespace 落到了**不同的东西**上，所以这里必须与
[FtsInstallPlan.sqlTableName](#sqltablename) 并存，不能二选一：
SQLite 没有 schema，适配器把 namespace 拼进表名（`public$article`）；
PostgreSQL 适配器则建真正的 schema，表是 `"public"."article"`。
pg 后端此前照搬 `sqlTableName`，于是所有 DDL 与查询都指向一张不存在的
`"public$article"`，真库上一律 42P01。

只由 pg-tsvector 的 `SearchBackend.bindPlan` 经适配器的表名解析器填：主表集是 namespace 本身，
可写检出位的影子表是 `<namespace>$<后缀>`（US-314 B2.5）。拿 namespace 直接当 schema，影子表永远找不到。

---

### signature \{#signature\}

```ts
readonly signature: string;
```

Defined in: [rx-plugin-search/src/core/fts5-installer.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/fts5-installer.ts#L50)

schema 签名（用于运行时漂移检测）

---

### sqlTableName? \{#sqltablename\}

```ts
readonly sqlTableName?: string;
```

Defined in: [rx-plugin-search/src/core/fts5-installer.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/fts5-installer.ts#L29)

SQLite 物理表名（含 namespace 前缀，如 `public$article`）。

#### Remarks

extractFtsPlanFromMetadata 给的是主表集的；可写检出位的影子表由 `SearchBackend.bindPlan`
按适配器的表名解析器换成那套表的（`public$article$wt_x`，US-314 B2.5）。

---

### tableName \{#tablename\}

```ts
readonly tableName: string;
```

Defined in: [rx-plugin-search/src/core/fts5-installer.ts:21](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/fts5-installer.ts#L21)

原表表名（FTS5 external-content 表 `_fts_<tableName>` 引用）
