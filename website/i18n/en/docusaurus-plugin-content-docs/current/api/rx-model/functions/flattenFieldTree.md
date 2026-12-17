# flattenFieldTree()

```ts
function flattenFieldTree(nodes, separator?, prefix?): object[];
```

Defined in: [rx-model/src/query-builder/utils/field-tree.ts:263](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/utils/field-tree.ts#L263)

将字段树展平为选项列表

## Parameters

| Parameter    | Type                                                           | Default value | Description              |
| ------------ | -------------------------------------------------------------- | ------------- | ------------------------ |
| `nodes`      | [`FieldTreeNode`](/api/rx-model/interfaces/FieldTreeNode.md)[] | `undefined`   | 字段树节点               |
| `separator?` | `string`                                                       | `' › '`       | 层级分隔符（默认 ' › '） |
| `prefix?`    | `string`                                                       | `''`          | 前缀路径（递归用）       |

## Returns

`object`[]

展平的选项列表
