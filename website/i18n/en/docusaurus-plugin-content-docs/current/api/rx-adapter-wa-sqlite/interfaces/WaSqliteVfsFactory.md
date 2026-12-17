# WaSqliteVfsFactory

Defined in: [rx-adapter-wa-sqlite/src/sqlite-load.utils.ts:19](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-wa-sqlite/src/sqlite-load.utils.ts#L19)

上游 example VFS 模块暴露的最小工厂结构。

## Methods

### create() \{#create\}

```ts
create(
   name,
   module,
   options?
): SQLiteVFS | Promise<SQLiteVFS>;
```

Defined in: [rx-adapter-wa-sqlite/src/sqlite-load.utils.ts:20](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-wa-sqlite/src/sqlite-load.utils.ts#L20)

#### Parameters

| Parameter  | Type      |
| ---------- | --------- |
| `name`     | `string`  |
| `module`   | `unknown` |
| `options?` | `unknown` |

#### Returns

`SQLiteVFS` \| `Promise`&lt;`SQLiteVFS`&gt;
