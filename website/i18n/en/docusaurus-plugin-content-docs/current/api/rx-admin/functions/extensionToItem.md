# extensionToItem()

```ts
function extensionToItem(extension): PreferenceItem;
```

Defined in: [rx-admin/src/preferences/schema/extension.ts:59](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/schema/extension.ts#L59)

把扩展声明转成偏好项，渲染在「拓展」页签。

## Parameters

| Parameter   | Type                                                                     | Description |
| ----------- | ------------------------------------------------------------------------ | ----------- |
| `extension` | [`PreferenceExtension`](/api/rx-admin/interfaces/PreferenceExtension.md) | 扩展声明。  |

## Returns

[`PreferenceItem`](/api/rx-admin/interfaces/PreferenceItem.md)

偏好项。
