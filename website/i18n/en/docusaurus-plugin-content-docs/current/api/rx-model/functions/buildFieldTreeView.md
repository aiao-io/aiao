# buildFieldTreeView()

```ts
function buildFieldTreeView(nodes, search): object;
```

Defined in: [rx-model/src/query-builder/utils/field-tree.ts:416](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/utils/field-tree.ts#L416)

为字段选择器裁剪树；命中子项时保留并展开祖先路径。

## Parameters

| Parameter | Type                                                           |
| --------- | -------------------------------------------------------------- |
| `nodes`   | [`FieldTreeNode`](/api/rx-model/interfaces/FieldTreeNode.md)[] |
| `search`  | `string`                                                       |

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
