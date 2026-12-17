---
sidebar_label: 'FixedRowDragOptions⟨Id⟩'
---

# FixedRowDragOptions`<Id>`

Defined in: [utils/src/@browser/fixed-row-drag.ts:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/fixed-row-drag.ts#L27)

[FixedRowDrag](/api/utils/classes/FixedRowDrag.md) 的构造参数。

## Type Parameters

| Type Parameter                      |
| ----------------------------------- |
| <a id="type-parameter-id"></a> `Id` |

## Properties

### ids \{#ids\}

```ts
ids: () => readonly Id[];
```

Defined in: [utils/src/@browser/fixed-row-drag.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/fixed-row-drag.ts#L38)

列表当前的 id 序列（与渲染顺序一致）。起拖时取快照；拖拽中每帧、每次指针移动与松手时复核，
一旦与快照不同（插入、删除、切组、重排）就取消会话、不回调 `onDrop`

#### Returns

readonly `Id`[]

---

### listElement \{#listelement\}

```ts
listElement: () => HTMLElement;
```

Defined in: [utils/src/@browser/fixed-row-drag.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/fixed-row-drag.ts#L33)

列表本体（全部行的总高度容器）；落点按指针相对它顶边的偏移换算

#### Returns

`HTMLElement`

---

### onChange \{#onchange\}

```ts
onChange: (state) => void;
```

Defined in: [utils/src/@browser/fixed-row-drag.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/fixed-row-drag.ts#L40)

落点变化时回调；拖拽结束（松手或取消）时回调 `null`

#### Parameters

| Parameter | Type                                                                        |
| --------- | --------------------------------------------------------------------------- |
| `state`   | [`FixedRowDragState`](/api/utils/interfaces/FixedRowDragState.md) \| `null` |

#### Returns

`void`

---

### onDrop \{#ondrop\}

```ts
onDrop: (drop) => void;
```

Defined in: [utils/src/@browser/fixed-row-drag.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/fixed-row-drag.ts#L42)

松手且列表未变时回调落点

#### Parameters

| Parameter | Type                                                                |
| --------- | ------------------------------------------------------------------- |
| `drop`    | [`FixedRowDrop`](/api/utils/interfaces/FixedRowDrop.md)&lt;`Id`&gt; |

#### Returns

`void`

---

### rowHeight \{#rowheight\}

```ts
rowHeight: number;
```

Defined in: [utils/src/@browser/fixed-row-drag.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/fixed-row-drag.ts#L29)

行高（px），必须是正有限数；虚拟列表的 itemSize

---

### scrollElement \{#scrollelement\}

```ts
scrollElement: () => HTMLElement;
```

Defined in: [utils/src/@browser/fixed-row-drag.ts:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/fixed-row-drag.ts#L31)

滚动容器；贴近它的上下沿时自动滚动。传函数是因为框架里元素引用常常晚于控制器创建

#### Returns

`HTMLElement`
