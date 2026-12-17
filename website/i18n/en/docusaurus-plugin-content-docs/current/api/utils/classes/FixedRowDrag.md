---
sidebar_label: 'FixedRowDrag⟨Id⟩'
---

# FixedRowDrag`<Id>`

Defined in: [utils/src/@browser/fixed-row-drag.ts:73](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/fixed-row-drag.ts#L73)

等高行虚拟列表的指针拖拽内核。

虚拟滚动下视口外的行不在 DOM 里，落点不能靠「指针下是哪个元素」，只能按
`floor((clientY - 列表顶边) / rowHeight)` 换算下标。指针停在滚动容器上下沿一行高的
范围内时逐帧滚动，并随滚动重算落点，拖到视口外的位置不需要松手再滚。

下标只在列表不变时才指向同一行：会话绑定起拖时的 id 序列，列表在拖拽中变了就取消，
不把旧下标套到新列表上（那会移动别的行或越界）。

监听挂在 `window` 上（pointermove / pointerup / pointercancel / Escape），只在拖拽期间存在；
用完调 [FixedRowDrag.dispose](#dispose)。依赖 `window` 与 `requestAnimationFrame`，只能在浏览器使用。

## Example

```ts
const drag = new FixedRowDrag({
  rowHeight: 48,
  scrollElement: () => main,
  listElement: () => list,
  ids: () => rows.map(row => row.id),
  onChange: state => (dragState = state),
  onDrop: ({ id, ids, fromIndex, toIndex }) => save(id, reorderTargetForMove(ids, fromIndex, toIndex))
});
handle.addEventListener('pointerdown', event => drag.start(event, index));
```

## Type Parameters

| Type Parameter                      | Default type |
| ----------------------------------- | ------------ |
| <a id="type-parameter-id"></a> `Id` | `unknown`    |

## Constructors

### Constructor

```ts
new FixedRowDrag<Id>(options): FixedRowDrag<Id>;
```

Defined in: [utils/src/@browser/fixed-row-drag.ts:85](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/fixed-row-drag.ts#L85)

#### Parameters

| Parameter | Type                                                                              |
| --------- | --------------------------------------------------------------------------------- |
| `options` | [`FixedRowDragOptions`](/api/utils/interfaces/FixedRowDragOptions.md)&lt;`Id`&gt; |

#### Returns

`FixedRowDrag`&lt;`Id`&gt;

## Accessors

### dragging \{#dragging\}

#### Get Signature

```ts
get dragging(): boolean;
```

Defined in: [utils/src/@browser/fixed-row-drag.ts:81](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/fixed-row-drag.ts#L81)

是否正在拖拽

##### Returns

`boolean`

## Methods

### cancel() \{#cancel\}

```ts
cancel(): void;
```

Defined in: [utils/src/@browser/fixed-row-drag.ts:115](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/fixed-row-drag.ts#L115)

取消当前拖拽，不回调 `onDrop`

#### Returns

`void`

---

### dispose() \{#dispose\}

```ts
dispose(): void;
```

Defined in: [utils/src/@browser/fixed-row-drag.ts:121](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/fixed-row-drag.ts#L121)

释放监听；与 [FixedRowDrag.cancel](#cancel) 等价，供组件销毁时调用

#### Returns

`void`

---

### start() \{#start\}

```ts
start(event, fromIndex): void;
```

Defined in: [utils/src/@browser/fixed-row-drag.ts:97](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/fixed-row-drag.ts#L97)

从第 `fromIndex` 行开始拖拽，并对当前 id 序列取快照。

非主键按下、或已在拖拽中时忽略；`fromIndex` 不在当前 id 序列的下标范围内抛 `RangeError`。

#### Parameters

| Parameter   | Type           |
| ----------- | -------------- |
| `event`     | `PointerEvent` |
| `fromIndex` | `number`       |

#### Returns

`void`
