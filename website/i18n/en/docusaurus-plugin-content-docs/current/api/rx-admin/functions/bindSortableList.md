# bindSortableList()

```ts
function bindSortableList(list, options): () => void;
```

Defined in: [rx-admin/src/sortable/sortable-list.ts:151](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/sortable/sortable-list.ts#L151)

给列表绑定拖放排序：页签栏与偏好里的部件列表共用，两处的拖动效果因此一致。

## Parameters

| Parameter | Type                                                                     | Description                                |
| --------- | ------------------------------------------------------------------------ | ------------------------------------------ |
| `list`    | `HTMLElement`                                                            | 直接包含可拖项的列表元素，顺序与数据一致。 |
| `options` | [`SortableListOptions`](/api/rx-admin/interfaces/SortableListOptions.md) | 方向、数据快照与提交。                     |

## Returns

解绑侦听器并清理预览的函数。

() => `void`

## Remarks

预览只移动 DOM：被拖项在原位留下虚线占位（列表带 `data-reordering`、被拖项带 `data-reorder-placeholder`，样式在 `admin.css`），
夹在起止之间的相邻项按 `--admin-reorder-offset` 滑动让位；放下时才经 [SortableListOptions.onReorder](/api/rx-admin/interfaces/SortableListOptions.md#onreorder) 提交到存储。
列表元素的 `gap` 必须是真实的 CSS 间距（不能用外边距），相邻项让位的距离才算得准。
