# SortableListSink

Defined in: [rx-admin/src/sortable/sortable-list.ts:19](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/sortable/sortable-list.ts#L19)

[bindSortableList](/api/rx-admin/functions/bindSortableList.md) 的「拖过去」目标：另一个列表，被拖项拖到它上面放下时不是排序而是转移（如部件拖进「已隐藏」列表）。

## Properties

### accept? \{#accept\}

```ts
readonly accept?: (key) => boolean;
```

Defined in: [rx-admin/src/sortable/sortable-list.ts:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/sortable/sortable-list.ts#L31)

被拖项是否允许移进目标列表，开始拖动时对键判断一次；拒绝时目标列表不高亮、放下仍按排序处理。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `key`     | `string` |

#### Returns

`boolean`

---

### itemSelector? \{#itemselector\}

```ts
readonly itemSelector?: string;
```

Defined in: [rx-admin/src/sortable/sortable-list.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/sortable/sortable-list.ts#L29)

目标列表里参与排位的行选择器，单个复合选择器，匹配列表的直接子元素；缺省与 [SortableListOptions.itemSelector](/api/rx-admin/interfaces/SortableListOptions.md#itemselector) 相同。
空态占位行这类不参与排位的行要排除。

---

### list \{#list\}

```ts
readonly list: () => HTMLElement | null;
```

Defined in: [rx-admin/src/sortable/sortable-list.ts:24](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/sortable/sortable-list.ts#L24)

目标列表元素，每次拖动时读取（目标列表可能随渲染重建）。

#### Returns

`HTMLElement` \| `null`

目标列表；不存在时不接收转移。

---

### onTransfer \{#ontransfer\}

```ts
readonly onTransfer: (key, index) => void;
```

Defined in: [rx-admin/src/sortable/sortable-list.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/sortable/sortable-list.ts#L33)

转移的提交：`key` 为被拖项，`index` 为落入目标列表后的下标（在目标行的相对位置）。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `key`     | `string` |
| `index`   | `number` |

#### Returns

`void`
