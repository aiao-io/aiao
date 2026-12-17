# Oo1Capi

Defined in: [rx-adapter-sqlite-core/src/oo1-types.ts:62](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/oo1-types.ts#L62)

`sqlite3.capi` 的最小契约：这里只保留注册更新钩子所需的那一部分。

## Methods

### sqlite3\_update\_hook() \{#sqlite3_update_hook\}

```ts
sqlite3_update_hook(
   db,
   xUpdate,
   userCtx
): number;
```

Defined in: [rx-adapter-sqlite-core/src/oo1-types.ts:63](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/oo1-types.ts#L63)

#### Parameters

| Parameter | Type                                                                               |
| --------- | ---------------------------------------------------------------------------------- |
| `db`      | `number` \| [`Oo1Database`](/api/rx-adapter-sqlite-core/interfaces/Oo1Database.md) |
| `xUpdate` | (`userCtx`, `op`, `dbName`, `tableName`, `newRowId`) => `void`                     |
| `userCtx` | `number`                                                                           |

#### Returns

`number`
