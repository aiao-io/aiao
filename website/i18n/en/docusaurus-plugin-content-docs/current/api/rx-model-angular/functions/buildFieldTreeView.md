# buildFieldTreeView()

```ts
function buildFieldTreeView(nodes, search): object;
```

Defined in: packages/rx-model/dist/query-builder/utils/field-tree.d.ts:144

为字段选择器裁剪树；命中子项时保留并展开祖先路径。

## Parameters

| Parameter | Type                                                                   |
| --------- | ---------------------------------------------------------------------- |
| `nodes`   | [`FieldTreeNode`](/api/rx-model-angular/interfaces/FieldTreeNode.md)[] |
| `search`  | `string`                                                               |

## Returns

`object`

### byId

```ts
byId: Map<string, FieldTreeViewItem>;
```

### expanded

```ts
expanded: string[];
```

### items

```ts
items: FieldTreeViewItem[];
```
