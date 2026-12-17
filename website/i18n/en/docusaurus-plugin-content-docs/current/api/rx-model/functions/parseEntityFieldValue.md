# parseEntityFieldValue()

```ts
function parseEntityFieldValue(type, raw): unknown;
```

Defined in: [rx-model/src/entity-value.utils.ts:121](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-value.utils.ts#L121)

将原始值解析为指定字段类型的目标值

## Parameters

| Parameter | Type      | Description |
| --------- | --------- | ----------- |
| `type`    | `string`  | 字段类型    |
| `raw`     | `unknown` | 原始值      |

## Returns

`unknown`

解析后的值

## Remarks

空值（null / undefined / 空字符串）统一返回 null，未识别的类型原样返回
