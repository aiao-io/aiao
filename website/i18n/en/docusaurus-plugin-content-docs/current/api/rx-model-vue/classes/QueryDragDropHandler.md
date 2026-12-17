# QueryDragDropHandler

Defined in: [rx-model-vue/src/query-builder/query-group/query-drag-drop.ts:35](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-vue/src/query-builder/query-group/query-drag-drop.ts#L35)

拖拽状态机：记录被拖项、目标项与放置模式，`drop` 时调用移动函数并复位。

## Constructors

### Constructor

```ts
new QueryDragDropHandler(moveItemFn): QueryDragDropHandler;
```

Defined in: [rx-model-vue/src/query-builder/query-group/query-drag-drop.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-vue/src/query-builder/query-group/query-drag-drop.ts#L44)

#### Parameters

| Parameter    | Type                                                 |
| ------------ | ---------------------------------------------------- |
| `moveItemFn` | (`itemId`, `targetGroupId`, `targetIndex`) => `void` |

#### Returns

`QueryDragDropHandler`

## Properties

### state \{#state\}

```ts
readonly state: Ref<QueryDragDropState>;
```

Defined in: [rx-model-vue/src/query-builder/query-group/query-drag-drop.ts:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-vue/src/query-builder/query-group/query-drag-drop.ts#L37)

当前拖拽状态（响应式）

## Methods

### drop() \{#drop\}

```ts
drop(
   itemId,
   targetGroupId,
   targetIndex
): void;
```

Defined in: [rx-model-vue/src/query-builder/query-group/query-drag-drop.ts:71](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-vue/src/query-builder/query-group/query-drag-drop.ts#L71)

放置：调用移动函数（服务层拒绝如循环嵌套时静默忽略）并复位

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

Defined in: [rx-model-vue/src/query-builder/query-group/query-drag-drop.ts:81](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-vue/src/query-builder/query-group/query-drag-drop.ts#L81)

拖拽结束（未放置）：复位

#### Returns

`void`

---

### leave() \{#leave\}

```ts
leave(): void;
```

Defined in: [rx-model-vue/src/query-builder/query-group/query-drag-drop.ts:65](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-vue/src/query-builder/query-group/query-drag-drop.ts#L65)

离开目标：清掉目标但保留被拖项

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

Defined in: [rx-model-vue/src/query-builder/query-group/query-drag-drop.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-vue/src/query-builder/query-group/query-drag-drop.ts#L58)

拖拽经过目标：记录目标与放置模式；更深层的目标优先

#### Parameters

| Parameter      | Type                                                               |
| -------------- | ------------------------------------------------------------------ |
| `targetItemId` | `string`                                                           |
| `dropMode`     | [`QueryDropMode`](/api/rx-model-vue/type-aliases/QueryDropMode.md) |
| `isValid`      | `boolean`                                                          |
| `depth`        | `number`                                                           |

#### Returns

`void`

---

### start() \{#start\}

```ts
start(itemId, draggedItemHeight?): void;
```

Defined in: [rx-model-vue/src/query-builder/query-group/query-drag-drop.ts:47](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-vue/src/query-builder/query-group/query-drag-drop.ts#L47)

开始拖拽：记录被拖项

#### Parameters

| Parameter            | Type     |
| -------------------- | -------- |
| `itemId`             | `string` |
| `draggedItemHeight?` | `number` |

#### Returns

`void`
