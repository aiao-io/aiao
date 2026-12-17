# findNodeByValue()

```ts
function findNodeByValue(nodes, value): FieldTreeNode | undefined;
```

Defined in: packages/rx-model/dist/query-builder/utils/field-tree.d.ts:88

在树中查找节点

## Parameters

| Parameter | Type                                                                   | Description            |
| --------- | ---------------------------------------------------------------------- | ---------------------- |
| `nodes`   | [`FieldTreeNode`](/api/rx-model-angular/interfaces/FieldTreeNode.md)[] | 树节点列表             |
| `value`   | `string`                                                               | 要查找的值（完整路径） |

## Returns

[`FieldTreeNode`](/api/rx-model-angular/interfaces/FieldTreeNode.md) \| `undefined`

找到的节点或 undefined

## Example

```ts
const node = findNodeByValue(tree, 'orders.items.productName');
console.log(node?.displayName); // '商品名称'
```
