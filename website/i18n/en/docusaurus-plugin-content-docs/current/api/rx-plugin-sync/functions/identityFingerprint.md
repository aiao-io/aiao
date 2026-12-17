# identityFingerprint()

```ts
function identityFingerprint(identity): string;
```

Defined in: [rx-plugin-sync/src/scoped-sync.ts:307](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.ts#L307)

身份指纹：对「后端标识 + 身份」取 SHA-256

## Parameters

| Parameter  | Type                                                     | Description |
| ---------- | -------------------------------------------------------- | ----------- |
| `identity` | [`AiaoRxIdentity`](/api/rx/interfaces/AiaoRxIdentity.md) | 调用者身份  |

## Returns

`string`

64 位小写十六进制，与核心算的身份键同一算法；不含 subject 原文
