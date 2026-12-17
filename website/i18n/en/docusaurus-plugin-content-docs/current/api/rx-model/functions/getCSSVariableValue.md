# getCSSVariableValue()

```ts
function getCSSVariableValue(name, fallback, style?): string;
```

Defined in: [rx-model/src/entity-table/vtable/table-theme.ts:66](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/table-theme.ts#L66)

读取单个 CSS 变量值，为空时回退到默认值

## Parameters

| Parameter  | Type                                                                     | Description                        |
| ---------- | ------------------------------------------------------------------------ | ---------------------------------- |
| `name`     | `string`                                                                 | CSS 变量名                         |
| `fallback` | `string`                                                                 | 变量缺失或为空时的回退值           |
| `style?`   | `Pick`&lt;`CSSStyleDeclaration`, `"getPropertyValue"`&gt; \| `undefined` | 样式来源，默认取文档根元素计算样式 |

## Returns

`string`

变量值（已去除首尾空白）；无效或为空时返回 fallback
