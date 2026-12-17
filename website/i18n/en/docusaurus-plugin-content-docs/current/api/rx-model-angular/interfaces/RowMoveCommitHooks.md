# RowMoveCommitHooks

Defined in: packages/rx-model/dist/entity-list/manual-order-list.d.ts:68

行拖放落库时与界面交互的钩子

## Properties

### enabled \{#enabled\}

```ts
readonly enabled: boolean;
```

Defined in: packages/rx-model/dist/entity-list/manual-order-list.d.ts:70

放下这一刻列表是否允许拖拽排序（[canReorderEntityList](/api/rx-model-angular/functions/canReorderEntityList.md) 的结论）

## Methods

### reorder() \{#reorder\}

```ts
reorder(move): Promise<unknown>;
```

Defined in: packages/rx-model/dist/entity-list/manual-order-list.d.ts:72

落库重排，通常是 `repository.reorder(move.id, { prevId, nextId })`

#### Parameters

| Parameter | Type                                                               |
| --------- | ------------------------------------------------------------------ |
| `move`    | [`RowMoveEvent`](/api/rx-model-angular/interfaces/RowMoveEvent.md) |

#### Returns

`Promise`&lt;`unknown`&gt;

---

### restore() \{#restore\}

```ts
restore(): void;
```

Defined in: packages/rx-model/dist/entity-list/manual-order-list.d.ts:74

把表格行恢复成最近一次已提交的顺序

#### Returns

`void`

---

### setError() \{#seterror\}

```ts
setError(error): void;
```

Defined in: packages/rx-model/dist/entity-list/manual-order-list.d.ts:78

显示（或用 `null` 清除）落库错误

#### Parameters

| Parameter | Type      |
| --------- | --------- |
| `error`   | `unknown` |

#### Returns

`void`

---

### setPending() \{#setpending\}

```ts
setPending(pending): void;
```

Defined in: packages/rx-model/dist/entity-list/manual-order-list.d.ts:76

重排进行中状态变化

#### Parameters

| Parameter | Type      |
| --------- | --------- |
| `pending` | `boolean` |

#### Returns

`void`
