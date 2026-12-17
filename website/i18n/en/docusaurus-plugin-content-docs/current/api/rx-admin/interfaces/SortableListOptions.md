# SortableListOptions

Defined in: [rx-admin/src/sortable/sortable-list.ts:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/sortable/sortable-list.ts#L37)

[bindSortableList](/api/rx-admin/functions/bindSortableList.md) 的选项。

## Properties

### axis \{#axis\}

```ts
readonly axis: SortableAxis;
```

Defined in: [rx-admin/src/sortable/sortable-list.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/sortable/sortable-list.ts#L41)

排列方向。

---

### enabled \{#enabled\}

```ts
readonly enabled: () => boolean;
```

Defined in: [rx-admin/src/sortable/sortable-list.ts:53](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/sortable/sortable-list.ts#L53)

当前是否允许拖动排序，每次开始拖动时读取。

#### Returns

`boolean`

---

### groups? \{#groups\}

```ts
readonly groups?: () => readonly unknown[];
```

Defined in: [rx-admin/src/sortable/sortable-list.ts:57](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/sortable/sortable-list.ts#L57)

每一项所在的分组，顺序与 DOM 一致：只能在同组内移动，如固定页签与普通页签。缺省全部同组。

#### Returns

readonly `unknown`[]

---

### itemSelector \{#itemselector\}

```ts
readonly itemSelector: string;
```

Defined in: [rx-admin/src/sortable/sortable-list.ts:39](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/sortable/sortable-list.ts#L39)

可拖项的选择器，单个复合选择器，匹配列表的直接子元素。

---

### keys \{#keys\}

```ts
readonly keys: () => readonly string[];
```

Defined in: [rx-admin/src/sortable/sortable-list.ts:55](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/sortable/sortable-list.ts#L55)

此刻每一项的键，顺序与 DOM 一致；开始拖动时取快照，数量必须与可拖项一致，否则不开始拖动。

#### Returns

readonly `string`[]

---

### onReorder \{#onreorder\}

```ts
readonly onReorder: (move) => void;
```

Defined in: [rx-admin/src/sortable/sortable-list.ts:59](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/sortable/sortable-list.ts#L59)

放下后提交；起止下标相同不调用。

#### Parameters

| Parameter | Type                                                       |
| --------- | ---------------------------------------------------------- |
| `move`    | [`SortableMove`](/api/rx-admin/interfaces/SortableMove.md) |

#### Returns

`void`

---

### sink? \{#sink\}

```ts
readonly sink?: SortableListSink;
```

Defined in: [rx-admin/src/sortable/sortable-list.ts:51](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/sortable/sortable-list.ts#L51)

另一个列表作为「拖过去」的目标：被拖项拖到它上面放下时不再排序，而是经 [SortableListSink.onTransfer](/api/rx-admin/interfaces/SortableListSink.md#ontransfer) 转移过去
（如偏好里把部件拖进「已隐藏」列表隐藏）。转移进行时目标列表带 `data-reorder-sink`（高亮样式在 `admin.css`）。

---

### watch? \{#watch\}

```ts
readonly watch?: (cancel) => () => void;
```

Defined in: [rx-admin/src/sortable/sortable-list.ts:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/sortable/sortable-list.ts#L64)

订阅「拖动应当终止」的外部信号（数据变了、偏好关闭了排序）：调用传入的 `cancel` 撤销预览并忽略后续放下。

#### Parameters

| Parameter | Type         |
| --------- | ------------ |
| `cancel`  | () => `void` |

#### Returns

取消订阅的函数。

() => `void`

---

### zone? \{#zone\}

```ts
readonly zone?: HTMLElement;
```

Defined in: [rx-admin/src/sortable/sortable-list.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/sortable/sortable-list.ts#L46)

接收放下的区域，必须包含列表；缺省就是列表自己。纵向列表把指针拖到最上或最下时常常越出列表，
区域放宽到列表的外层容器，在边缘外一点放手也照常提交；落点仍按指针相对列表的位置计算。
