# flattenFieldTree()

```ts
function flattenFieldTree(nodes, separator?, prefix?): object[];
```

Defined in: packages/rx-model/dist/query-builder/utils/field-tree.d.ts:71

将字段树展平为选项列表

## Parameters

| Parameter    | Type                                                                   | Description              |
| ------------ | ---------------------------------------------------------------------- | ------------------------ |
| `nodes`      | [`FieldTreeNode`](/api/rx-model-angular/interfaces/FieldTreeNode.md)[] | 字段树节点               |
| `separator?` | `string`                                                               | 层级分隔符（默认 ' › '） |
| `prefix?`    | `string`                                                               | 前缀路径（递归用）       |

## Returns

`object`[]

展平的选项列表
