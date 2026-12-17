# QueryCacheLocalAdapter

Defined in: [rx/src/repository/query-cache.interface.ts:49](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-cache.interface.ts#L49)

QueryCache 适配器接口（本地）

## Methods

### deleteByIds() \{#deletebyids\}

```ts
deleteByIds(entityName, ids): Observable<void>;
```

Defined in: [rx/src/repository/query-cache.interface.ts:55](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-cache.interface.ts#L55)

批量删除数据

#### Parameters

| Parameter    | Type       |
| ------------ | ---------- |
| `entityName` | `string`   |
| `ids`        | `string`[] |

#### Returns

`Observable`&lt;`void`&gt;

---

### ~~findAll()?~~ \{#findall\}

```ts
findAll ? <T>entityName : Observable<T[]>;
```

Defined in: [rx/src/repository/query-cache.interface.ts:71](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-cache.interface.ts#L71)

获取所有本地缓存数据

#### Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

#### Parameters

| Parameter    | Type     |
| ------------ | -------- |
| `entityName` | `string` |

#### Returns

`Observable`&lt;`T`[]&gt;

#### Deprecated

同 [QueryCacheLocalAdapter.findByIds](#findbyids)。SWR 的缓存首发现在由
[QueryCacheLocalReader](/api/rx/interfaces/QueryCacheLocalReader.md) 按 `where` 下推读取，不再「全表进内存再 JS 过滤」。

---

### ~~findByIds()?~~ \{#findbyids\}

```ts
findByIds ? <T>(entityName, ids) : Observable<T[]>;
```

Defined in: [rx/src/repository/query-cache.interface.ts:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-cache.interface.ts#L64)

按 ID 获取完整数据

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

#### Deprecated

本地读已改走 [QueryCacheLocalReader](/api/rx/interfaces/QueryCacheLocalReader.md)（US-020 D8）。
该 duck 不再被 `QueryCacheEngine` 调用：它返回的是裸行不是实体实例，
且「适配器没实现就当查不到」的降级会把缓存故障伪装成「远端没有数据」。
保留仅为不破坏已实现它的适配器，下一个大版本移除。

---

### getMetadataByIds() \{#getmetadatabyids\}

```ts
getMetadataByIds(entityName, ids): Observable<Map<string, string>>;
```

Defined in: [rx/src/repository/query-cache.interface.ts:51](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-cache.interface.ts#L51)

获取指定 ID 的本地元数据

#### Parameters

| Parameter    | Type       |
| ------------ | ---------- |
| `entityName` | `string`   |
| `ids`        | `string`[] |

#### Returns

`Observable`&lt;`Map`&lt;`string`, `string`&gt;&gt;

---

### upsertMany() \{#upsertmany\}

```ts
upsertMany<T>(entityName, data): Observable<void>;
```

Defined in: [rx/src/repository/query-cache.interface.ts:53](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-cache.interface.ts#L53)

批量写入/更新数据

#### Type Parameters

| Type Parameter                      |
| ----------------------------------- |
| <a id="type-parameter-t-2"></a> `T` |

#### Parameters

| Parameter    | Type     |
| ------------ | -------- |
| `entityName` | `string` |
| `data`       | `T`[]    |

#### Returns

`Observable`&lt;`void`&gt;
