# SearchBackend

Defined in: [rx-plugin-search/src/backend/search-backend.ts:54](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/backend/search-backend.ts#L54)

一种全文搜索后端的完整实现。

## Properties

### capabilities \{#capabilities\}

```ts
readonly capabilities: SearchBackendCapabilities;
```

Defined in: [rx-plugin-search/src/backend/search-backend.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/backend/search-backend.ts#L58)

后端声明的能力

---

### id \{#id\}

```ts
readonly id: SearchBackendId;
```

Defined in: [rx-plugin-search/src/backend/search-backend.ts:56](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/backend/search-backend.ts#L56)

后端标识

## Methods

### assertCapabilities() \{#assertcapabilities\}

```ts
assertCapabilities(executor, adapter): Promise<void>;
```

Defined in: [rx-plugin-search/src/backend/search-backend.ts:90](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/backend/search-backend.ts#L90)

对着**活连接**实测后端所需的存储能力，缺失即抛。

这是两层守卫的第二层：第一层（注册表）只能判断 adapter 属于哪个引擎家族，
判断不了这个具体构建有没有编进 FTS5、有没有注册 `rx_fts_bigram` 这类自定义函数。

#### Parameters

| Parameter  | Type                                                                           | Description                       |
| ---------- | ------------------------------------------------------------------------------ | --------------------------------- |
| `executor` | [`RuntimeSqlExecutor`](/api/rx-plugin-search/interfaces/RuntimeSqlExecutor.md) | 引导期 SQL 执行器                 |
| `adapter`  | `string`                                                                       | 当前 adapter 名（仅用于错误归因） |

#### Returns

`Promise`&lt;`void`&gt;

#### Throws

能力缺失时，带可判别的原因

---

### bindPlan() \{#bindplan\}

```ts
bindPlan(
   plan,
   metadata,
   tableSet
): Promise<FtsInstallPlan>;
```

Defined in: [rx-plugin-search/src/backend/search-backend.ts:116](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/backend/search-backend.ts#L116)

把计划绑到一套业务表上（US-314 B2.5）：物理位置按适配器的表名解析器换成那套表的。

#### Parameters

| Parameter  | Type                                                                   | Description                                  |
| ---------- | ---------------------------------------------------------------------- | -------------------------------------------- |
| `plan`     | [`FtsInstallPlan`](/api/rx-plugin-search/interfaces/FtsInstallPlan.md) | 由实体元数据推导出的安装计划                 |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md)             | 计划所属实体的元数据                         |
| `tableSet` | [`WorktreeTableSet`](/api/rx/classes/WorktreeTableSet.md)              | 要绑的那套表；不是它成员的实体照旧落在主表集 |

#### Returns

`Promise`&lt;[`FtsInstallPlan`](/api/rx-plugin-search/interfaces/FtsInstallPlan.md)&gt;

绑好的计划：FTS5 换 `sqlTableName`，pg-tsvector 换 `schema`

#### Remarks

安装与查询都只认绑过的计划。物理命名归适配器所有，后端不自己拼：拼错一处，影子表上的全文索引就建到、查到主表上。

---

### compile() \{#compile\}

```ts
compile(query): CompiledQuery | null;
```

Defined in: [rx-plugin-search/src/backend/search-backend.ts:69](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/backend/search-backend.ts#L69)

把用户输入编译为该后端的匹配表达式。

在**构造期**就必须可用：`isSearchableQuery` 与结果池缓存键都依赖它，
二者都早于 `install()` 完成即可被调用。

#### Parameters

| Parameter | Type     | Description |
| --------- | -------- | ----------- |
| `query`   | `string` | 原始输入    |

#### Returns

`CompiledQuery` \| `null`

编译结果；归一化后为空时返回 `null`（不视为错误）

---

### createEngine() \{#createengine\}

```ts
createEngine(executor): SearchEngine;
```

Defined in: [rx-plugin-search/src/backend/search-backend.ts:135](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/backend/search-backend.ts#L135)

绑定查询执行器，产出与后端无关的 [SearchEngine](/api/rx-plugin-search/interfaces/SearchEngine.md)。

#### Parameters

| Parameter  | Type                                                               | Description       |
| ---------- | ------------------------------------------------------------------ | ----------------- |
| `executor` | [`FtsExecutor`](/api/rx-plugin-search/type-aliases/FtsExecutor.md) | 查询期 SQL 执行器 |

#### Returns

[`SearchEngine`](/api/rx-plugin-search/interfaces/SearchEngine.md)

---

### install() \{#install\}

```ts
install(
   plan,
   executor,
   migrationStore
): Promise<InstallFtsResult>;
```

Defined in: [rx-plugin-search/src/backend/search-backend.ts:99](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/backend/search-backend.ts#L99)

安装单个实体的全文索引；幂等，且中断后可判定（US-703 AC#4 / AC#7）。

#### Parameters

| Parameter        | Type                                                                               | Description                  |
| ---------------- | ---------------------------------------------------------------------------------- | ---------------------------- |
| `plan`           | [`FtsInstallPlan`](/api/rx-plugin-search/interfaces/FtsInstallPlan.md)             | 由实体元数据推导出的安装计划 |
| `executor`       | [`RuntimeSqlExecutor`](/api/rx-plugin-search/interfaces/RuntimeSqlExecutor.md)     | 引导期 SQL 执行器            |
| `migrationStore` | [`MigrationRecordStore`](/api/rx-plugin-search/interfaces/MigrationRecordStore.md) | 迁移记录读写                 |

#### Returns

`Promise`&lt;[`InstallFtsResult`](/api/rx-plugin-search/interfaces/InstallFtsResult.md)&gt;

---

### installForTableSet() \{#installfortableset\}

```ts
installForTableSet(plan, executor): Promise<InstallFtsResult>;
```

Defined in: [rx-plugin-search/src/backend/search-backend.ts:128](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/backend/search-backend.ts#L128)

给一套可写检出位的影子表装全文索引并回填（US-314 B2.5）；幂等，不写迁移记录。

#### Parameters

| Parameter  | Type                                                                           | Description                                                   |
| ---------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| `plan`     | [`FtsInstallPlan`](/api/rx-plugin-search/interfaces/FtsInstallPlan.md)         | 已经绑到那套表上的计划（[SearchBackend.bindPlan](#bindplan)） |
| `executor` | [`RuntimeSqlExecutor`](/api/rx-plugin-search/interfaces/RuntimeSqlExecutor.md) | 建表集或补建那笔事务的执行器                                  |

#### Returns

`Promise`&lt;[`InstallFtsResult`](/api/rx-plugin-search/interfaces/InstallFtsResult.md)&gt;

#### Remarks

迁移记录只记主表集：签名漂移在主表集那次 [SearchBackend.install](#install) 就报了。影子表随检出位建、随检出位删，
结构齐全就跳过，缺了就补齐。

---

### installMigrationPrefix() \{#installmigrationprefix\}

```ts
installMigrationPrefix(tableName): string;
```

Defined in: [rx-plugin-search/src/backend/search-backend.ts:78](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/backend/search-backend.ts#L78)

该后端在 `rx_migration` 表中使用的 install 记录前缀。

两套后端各占一个命名空间，避免同名记录被互相误读为「已安装」。

#### Parameters

| Parameter   | Type     | Description |
| ----------- | -------- | ----------- |
| `tableName` | `string` | 物理表名    |

#### Returns

`string`
