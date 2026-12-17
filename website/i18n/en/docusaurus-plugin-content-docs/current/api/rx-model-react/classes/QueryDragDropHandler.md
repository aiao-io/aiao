# QueryDragDropHandler

Defined in: [rx-model-react/src/query-builder/query-group/query-group.tsx:54](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-group/query-group.tsx#L54)

拖拽状态管理器（Angular 侧同款类；signal → 订阅模型，React 侧经 useSyncExternalStore 消费）。

## Remarks

Angular 的构造函数直接收 `moveItemFn`；React 侧服务实例在 effect 期就绪，
拖拽管理器又必须在首次渲染创建（React Compiler 规则禁止在渲染期创建读取 ref 的闭包），
因此 `moveItemFn` 改为可选构造参数 + `setMoveItemFn` 后期绑定 —— 行为等价。

## Constructors

### Constructor

```ts
new QueryDragDropHandler(moveItemFn?): QueryDragDropHandler;
```

Defined in: [rx-model-react/src/query-builder/query-group/query-group.tsx:59](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-group/query-group.tsx#L59)

#### Parameters

| Parameter     | Type                                                 |
| ------------- | ---------------------------------------------------- |
| `moveItemFn?` | (`itemId`, `targetGroupId`, `targetIndex`) => `void` |

#### Returns

`QueryDragDropHandler`

## Methods

### drop() \{#drop\}

```ts
drop(
   itemId,
   targetGroupId,
   targetIndex
): void;
```

Defined in: [rx-model-react/src/query-builder/query-group/query-group.tsx:99](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-group/query-group.tsx#L99)

放置：调用 moveItemFn 并复位；moveItemFn 抛错（如循环嵌套被服务层拒绝）时静默复位。

#### Parameters

| Parameter       | Type     |
| --------------- | -------- |
| `itemId`        | `string` |
| `targetGroupId` | `string` |
| `targetIndex`   | `number` |

#### Returns

`void`

---

### end() \{#end\}

```ts
end(): void;
```

Defined in: [rx-model-react/src/query-builder/query-group/query-group.tsx:109](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-group/query-group.tsx#L109)

结束拖拽（复位状态）。

#### Returns

`void`

---

### getState() \{#getstate\}

```ts
getState(): QueryDragDropState;
```

Defined in: [rx-model-react/src/query-builder/query-group/query-group.tsx:69](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-group/query-group.tsx#L69)

当前状态快照。

#### Returns

[`QueryDragDropState`](/api/rx-model-react/interfaces/QueryDragDropState.md)

---

### leave() \{#leave\}

```ts
leave(): void;
```

Defined in: [rx-model-react/src/query-builder/query-group/query-group.tsx:94](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-group/query-group.tsx#L94)

清掉目标但保留被拖项。

#### Returns

`void`

---

### over() \{#over\}

```ts
over(
   targetItemId,
   dropMode,
   isValid,
   depth
): void;
```

Defined in: [rx-model-react/src/query-builder/query-group/query-group.tsx:87](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-group/query-group.tsx#L87)

记录目标与放置模式（更深层的 over 优先：浅层事件不覆盖深层目标）。

#### Parameters

| Parameter      | Type                                                                 |
| -------------- | -------------------------------------------------------------------- |
| `targetItemId` | `string`                                                             |
| `dropMode`     | [`QueryDropMode`](/api/rx-model-react/type-aliases/QueryDropMode.md) |
| `isValid`      | `boolean`                                                            |
| `depth`        | `number`                                                             |

#### Returns

`void`

---

### reset() \{#reset\}

```ts
reset(): void;
```

Defined in: [rx-model-react/src/query-builder/query-group/query-group.tsx:113](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-group/query-group.tsx#L113)

#### Returns

`void`

---

### setMoveItemFn() \{#setmoveitemfn\}

```ts
setMoveItemFn(moveItemFn): void;
```

Defined in: [rx-model-react/src/query-builder/query-group/query-group.tsx:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-group/query-group.tsx#L64)

绑定 / 替换 moveItem 实现。

#### Parameters

| Parameter    | Type                                                 |
| ------------ | ---------------------------------------------------- |
| `moveItemFn` | (`itemId`, `targetGroupId`, `targetIndex`) => `void` |

#### Returns

`void`

---

### start() \{#start\}

```ts
start(itemId, draggedItemHeight?): void;
```

Defined in: [rx-model-react/src/query-builder/query-group/query-group.tsx:82](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-group/query-group.tsx#L82)

记录被拖项。

#### Parameters

| Parameter            | Type     |
| -------------------- | -------- |
| `itemId`             | `string` |
| `draggedItemHeight?` | `number` |

#### Returns

`void`

---

### subscribe() \{#subscribe\}

```ts
subscribe(listener): () => void;
```

Defined in: [rx-model-react/src/query-builder/query-group/query-group.tsx:74](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-group/query-group.tsx#L74)

订阅状态变更（useSyncExternalStore 的 subscribe）。

#### Parameters

| Parameter  | Type         |
| ---------- | ------------ |
| `listener` | () => `void` |

#### Returns

() => `void`
