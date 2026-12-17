# getAiaoRxIdentityDatabaseName()

```ts
function getAiaoRxIdentityDatabaseName(baseName, identity, options?): string;
```

Defined in: [rx/src/system/identity-binding.ts:149](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/identity-binding.ts#L149)

按身份算本地库名

## Parameters

| Parameter           | Type                                                     | Description                                                                                                                                                       |
| ------------------- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `baseName`          | `string`                                                 | 应用自己的库名（用户可读的逻辑名）                                                                                                                                |
| `identity`          | [`AiaoRxIdentity`](/api/rx/interfaces/AiaoRxIdentity.md) | 应用声明的身份                                                                                                                                                    |
| `options?`          | \{ `maxBytes?`: `number`; \}                             | `maxBytes`：本地后端对库名（`rx.config.dbName`，含 `@0_1` 后缀）的 UTF-8 字节上限， 例如 wa-sqlite 的 `WA_SQLITE_MAX_DATABASE_NAME_BYTES`；给了就在打开库之前校验 |
| `options.maxBytes?` | `number`                                                 | -                                                                                                                                                                 |

## Returns

`string`

`<baseName>-<身份键前 16 位>`：同一个身份恒得同一个名字，不同身份或不同后端互不相同，名字里不含用户 id 原文

## Throws

[AiaoRxError](/api/rx/classes/AiaoRxError.md) 基础名为空、身份声明不合法，或连同后缀超出 `maxBytes`（报错写明上限、实际长度与基础名最多多长）

## Remarks

名字比基础名多 17 个字节，后端看到的库名再多 `@0_1` 4 个字节。wa-sqlite 内置 VFS 的上限 49 字节，所以基础名要留在 28 字节以内。
超限时各后端在打开库那一刻报的错并不都说得清原因（sqlite-wasm 的 IndexedDB 文件系统只报打不开），给出 `maxBytes` 让它在算名字时就说清楚。

## Example

```ts
const identity = { scope: new URL(supabaseUrl).origin, subject: session?.user.id ?? RX_ANONYMOUS_SUBJECT };
const rx = new AiaoRx({
  dbName: getAiaoRxIdentityDatabaseName('todo', identity),
  identity,
  entities: [Todo],
  sync: `{ type: SyncType.Full, local: { adapter: 'wa-sqlite' }, remote: { adapter: 'supabase' } }`
});
```
