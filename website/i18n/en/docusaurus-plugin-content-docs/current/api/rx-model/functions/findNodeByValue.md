# findNodeByValue()

```ts
function findNodeByValue(nodes, value): FieldTreeNode | undefined;
```

Defined in: [rx-model/src/query-builder/utils/field-tree.ts:303](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/utils/field-tree.ts#L303)

在树中查找节点

## Parameters

| Parameter | Type                                                           | Description            |
| --------- | -------------------------------------------------------------- | ---------------------- |
| `nodes`   | [`FieldTreeNode`](/api/rx-model/interfaces/FieldTreeNode.md)[] | 树节点列表             |
| `value`   | `string`                                                       | 要查找的值（完整路径） |

## Returns

[`FieldTreeNode`](/api/rx-model/interfaces/FieldTreeNode.md) \| `undefined`

找到的节点或 undefined

## Example

```ts
const node = findNodeByValue(tree, 'orders.items.productName');
console.log(node?.displayName); // '商品名称'
```
