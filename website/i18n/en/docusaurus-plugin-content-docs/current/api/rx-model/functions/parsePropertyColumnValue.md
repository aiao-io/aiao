# parsePropertyColumnValue()

```ts
function parsePropertyColumnValue(type, raw): unknown;
```

Defined in: [rx-model/src/entity-table/columns/column-utils.ts:547](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/columns/column-utils.ts#L547)

将 input-editor 输入的字符串值解析回属性原始类型

在 cellChanged 事件处理器中调用此函数，将用户输入转成正确的 JS 类型后再保存。

## Parameters

| Parameter | Type      | Description        |
| --------- | --------- | ------------------ |
| `type`    | `string`  | 属性类型           |
| `raw`     | `unknown` | 编辑器输入的原始值 |

## Returns

`unknown`

解析后的属性值
