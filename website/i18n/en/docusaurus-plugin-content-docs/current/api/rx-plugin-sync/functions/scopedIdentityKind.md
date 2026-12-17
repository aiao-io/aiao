# scopedIdentityKind()

```ts
function scopedIdentityKind(identity): ScopedIdentityKind;
```

Defined in: [rx-plugin-sync/src/scoped-sync.ts:270](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.ts#L270)

身份的种类

## Parameters

| Parameter  | Type                                                     | Description |
| ---------- | -------------------------------------------------------- | ----------- |
| `identity` | [`AiaoRxIdentity`](/api/rx/interfaces/AiaoRxIdentity.md) | 调用者身份  |

## Returns

[`ScopedIdentityKind`](/api/rx-plugin-sync/type-aliases/ScopedIdentityKind.md)

subject 为 `RX_ANONYMOUS_SUBJECT` 时是 `anon`，否则是 `user`
