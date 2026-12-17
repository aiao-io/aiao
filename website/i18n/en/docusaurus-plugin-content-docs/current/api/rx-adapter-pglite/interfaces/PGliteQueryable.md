# PGliteQueryable

Defined in: [rx-adapter-pglite/src/backup/pglite-backup-compat.ts:25](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/backup/pglite-backup-compat.ts#L25)

能执行只读查询的最小接口：PGlite 实例与 [IPGliteClient](/api/rx-adapter-pglite/interfaces/IPGliteClient.md) 都满足。

## Methods

### query() \{#query\}

```ts
query<T>(query, params?): Promise<Results<T>>;
```

Defined in: [rx-adapter-pglite/src/backup/pglite-backup-compat.ts:26](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/backup/pglite-backup-compat.ts#L26)

#### Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

#### Parameters

| Parameter | Type        |
| --------- | ----------- |
| `query`   | `string`    |
| `params?` | `unknown`[] |

#### Returns

`Promise`&lt;`Results`&lt;`T`&gt;&gt;
