# QueryCacheRemoteAdapter

Defined in: [rx/src/repository/query-cache.interface.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-cache.interface.ts#L33)

QueryCache 适配器接口（远程）

## Methods

### create()? \{#create\}

```ts
create ? <T>(entityName, data) : Observable<T>;
```

Defined in: [rx/src/repository/query-cache.interface.ts:39](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-cache.interface.ts#L39)

创建实体（可选 - 写操作需要）

#### Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

#### Parameters

| Parameter    | Type     |
| ------------ | -------- |
| `entityName` | `string` |
| `data`       | `T`      |

#### Returns

`Observable`&lt;`T`&gt;

---

### delete()? \{#delete\}

```ts
delete?(entityName, ids): Observable<void>;
```

Defined in: [rx/src/repository/query-cache.interface.ts:43](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-cache.interface.ts#L43)

删除实体（可选 - 写操作需要）

#### Parameters

| Parameter    | Type                   |
| ------------ | ---------------------- |
| `entityName` | `string`               |
| `ids`        | `string` \| `string`[] |

#### Returns

`Observable`&lt;`void`&gt;

---

### fetchMetadata() \{#fetchmetadata\}

```ts
fetchMetadata<TEntity>(entityName, query): Observable<QueryCacheEntityMetadata[]>;
```

Defined in: [rx/src/repository/query-cache.interface.ts:35](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-cache.interface.ts#L35)

获取满足查询条件的实体元数据

#### Type Parameters

| Type Parameter                                |
| --------------------------------------------- |
| <a id="type-parameter-tentity"></a> `TEntity` |

#### Parameters

| Parameter    | Type                                                              |
| ------------ | ----------------------------------------------------------------- |
| `entityName` | `string`                                                          |
| `query`      | [`RuleGroup`](/api/rx/type-aliases/RuleGroup.md)&lt;`TEntity`&gt; |

#### Returns

`Observable`&lt;[`QueryCacheEntityMetadata`](/api/rx/interfaces/QueryCacheEntityMetadata.md)[]&gt;

---

### findByIds() \{#findbyids\}

```ts
findByIds<T>(entityName, ids): Observable<T[]>;
```

Defined in: [rx/src/repository/query-cache.interface.ts:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-cache.interface.ts#L37)

按 ID 批量获取完整数据

#### Type Parameters

| Type Parameter                      |
| ----------------------------------- |
| <a id="type-parameter-t-1"></a> `T` |

#### Parameters

| Parameter    | Type       |
| ------------ | ---------- |
| `entityName` | `string`   |
| `ids`        | `string`[] |

#### Returns

`Observable`&lt;`T`[]&gt;

---

### update()? \{#update\}

```ts
update ? <T>(entityName, id, data) : Observable<T>;
```

Defined in: [rx/src/repository/query-cache.interface.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-cache.interface.ts#L41)

更新实体（可选 - 写操作需要）

#### Type Parameters

| Type Parameter                      |
| ----------------------------------- |
| <a id="type-parameter-t-2"></a> `T` |

#### Parameters

| Parameter    | Type                 |
| ------------ | -------------------- |
| `entityName` | `string`             |
| `id`         | `string`             |
| `data`       | `Partial`&lt;`T`&gt; |

#### Returns

`Observable`&lt;`T`&gt;
