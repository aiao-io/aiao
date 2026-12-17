# detectPlatform()

```ts
function detectPlatform(source): ShortcutPlatform;
```

Defined in: [rx-admin/src/shortcuts/combo.ts:164](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/shortcuts/combo.ts#L164)

判断运行平台。

## Parameters

| Parameter | Type                                                                          | Description                                   |
| --------- | ----------------------------------------------------------------------------- | --------------------------------------------- |
| `source`  | [`PlatformSource`](/api/rx-admin/interfaces/PlatformSource.md) \| `undefined` | `navigator`；缺省（SSR / 测试）视为 `other`。 |

## Returns

[`ShortcutPlatform`](/api/rx-admin/type-aliases/ShortcutPlatform.md)

`mac`（含 iOS）或 `other`。
