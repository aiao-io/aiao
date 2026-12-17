# modelText()

```ts
function modelText(key, params?, i18n?): string;
```

Defined in: [rx-model/src/i18n.ts:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/i18n.ts#L27)

读取组件目录，应用配置的目录优先。

## Parameters

| Parameter | Type                                                 | Default value      |
| --------- | ---------------------------------------------------- | ------------------ |
| `key`     | `string`                                             | `undefined`        |
| `params?` | `Record`&lt;`string`, `unknown`&gt;                  | `undefined`        |
| `i18n?`   | [`ModelI18n`](/api/rx-model/interfaces/ModelI18n.md) | `defaultModelI18n` |

## Returns

`string`
