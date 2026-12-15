# getCSSVariableValue()

```ts
function getCSSVariableValue(name, fallback, style?): string;
```

Defined in: packages/rx-model/dist/entity-table/vtable/table-theme.d.ts:41

读取单个 CSS 变量值，为空时回退到默认值

## Parameters

| Parameter  | Type                                                      | Description                        |
| ---------- | --------------------------------------------------------- | ---------------------------------- |
| `name`     | `string`                                                  | CSS 变量名                         |
| `fallback` | `string`                                                  | 变量缺失或为空时的回退值           |
| `style?`   | `Pick`&lt;`CSSStyleDeclaration`, `"getPropertyValue"`&gt; | 样式来源，默认取文档根元素计算样式 |

## Returns

`string`

变量值（已去除首尾空白）；无效或为空时返回 fallback
