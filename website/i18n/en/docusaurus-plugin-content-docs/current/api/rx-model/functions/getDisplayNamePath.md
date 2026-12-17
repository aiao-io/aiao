# getDisplayNamePath()

```ts
function getDisplayNamePath(tree, value): string;
```

Defined in: [rx-model/src/query-builder/utils/field-tree.ts:380](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/utils/field-tree.ts#L380)

获取完整的 displayName 路径

## Parameters

| Parameter | Type                                                           | Description                       |
| --------- | -------------------------------------------------------------- | --------------------------------- |
| `tree`    | [`FieldTreeNode`](/api/rx-model/interfaces/FieldTreeNode.md)[] | 字段树                            |
| `value`   | `string`                                                       | 字段路径（如 `orders.createdAt`） |

## Returns

`string`

显示名路径（如 `订单.创建时间`）

## Description

给定字段路径（如 `orders.createdAt`），返回完整的显示名路径（如 `订单.创建时间`）。
通过遍历树结构，将每一级的 displayName 拼接起来。

## Example

```ts
const displayPath = getDisplayNamePath(tree, 'orders.createdAt');
console.log(displayPath); // '订单.创建时间'
```
