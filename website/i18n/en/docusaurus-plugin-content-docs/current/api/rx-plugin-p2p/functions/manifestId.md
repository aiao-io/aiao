# manifestId()

```ts
function manifestId(contentHash, holderId): string;
```

Defined in: [rx-plugin-p2p/src/manifest.ts:51](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/manifest.ts#L51)

创建清单主键，保证同一内容和持有者的写入幂等。

## Parameters

| Parameter     | Type     |
| ------------- | -------- |
| `contentHash` | `string` |
| `holderId`    | `string` |

## Returns

`string`
