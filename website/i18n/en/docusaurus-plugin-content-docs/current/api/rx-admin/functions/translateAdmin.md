# translateAdmin()

```ts
function translateAdmin(i18n, key, params?): string;
```

Defined in: [rx-admin/src/i18n/index.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/i18n/index.ts#L38)

翻译外壳文案。

## Parameters

| Parameter | Type                                   | Description |
| --------- | -------------------------------------- | ----------- |
| `i18n`    | [`I18n`](/api/rx-i18n/classes/I18n.md) | 运行时。    |
| `key`     | `string`                               | 文案键。    |
| `params?` | `Record`&lt;`string`, `unknown`&gt;    | ICU 参数。  |

## Returns

`string`

译文；键缺失时返回键本身。
