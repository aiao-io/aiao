# getOptionGroupChildren()

```ts
function getOptionGroupChildren(maxDepth?): string[];
```

Defined in: packages/rx-model/dist/query-builder/utils/field-tree.d.ts:117

获取 CascadeSelect 的 optionGroupChildren 配置

## Parameters

| Parameter   | Type     | Description       |
| ----------- | -------- | ----------------- |
| `maxDepth?` | `number` | 最大深度，默认 10 |

## Returns

`string`[]

children 属性名数组

## Description

CascadeSelect 需要知道每一层的子节点属性名。
由于我们统一使用 'children'，返回重复的 ['children', 'children', ...]
深度根据最大嵌套层级决定。
