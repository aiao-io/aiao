# diffPreferences()

```ts
function diffPreferences(current, base): DeepPartial<AdminPreferences> | null;
```

Defined in: [rx-admin/src/preferences/merge.ts:75](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/merge.ts#L75)

计算相对基线的结构化差异。

## Parameters

| Parameter | Type                                                               | Description |
| --------- | ------------------------------------------------------------------ | ----------- |
| `current` | [`AdminPreferences`](/api/rx-admin/interfaces/AdminPreferences.md) | 当前偏好。  |
| `base`    | [`AdminPreferences`](/api/rx-admin/interfaces/AdminPreferences.md) | 基线偏好。  |

## Returns

\| [`DeepPartial`](/api/rx-admin/type-aliases/DeepPartial.md)&lt;[`AdminPreferences`](/api/rx-admin/interfaces/AdminPreferences.md)&gt;
\| `null`

差异；无差异返回 `null`。
