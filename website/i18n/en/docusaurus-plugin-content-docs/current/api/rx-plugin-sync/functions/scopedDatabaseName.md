# scopedDatabaseName()

```ts
function scopedDatabaseName(baseName, identity): string;
```

Defined in: [rx-plugin-sync/src/scoped-sync.ts:320](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.ts#L320)

按身份算本地库名

## Parameters

| Parameter  | Type                                                     | Description                      |
| ---------- | -------------------------------------------------------- | -------------------------------- |
| `baseName` | `string`                                                 | 应用自己的库名，首尾空白会被去掉 |
| `identity` | [`AiaoRxIdentity`](/api/rx/interfaces/AiaoRxIdentity.md) | 调用者身份                       |

## Returns

`string`

与 `getAiaoRxIdentityDatabaseName()` 相同的结果

## Throws

AiaoRxError 基础名为空
