# RowMoveCommitHooks

Defined in: [rx-model/src/entity-list/manual-order-list.ts:118](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/manual-order-list.ts#L118)

行拖放落库时与界面交互的钩子

## Properties

### enabled \{#enabled\}

```ts
readonly enabled: boolean;
```

Defined in: [rx-model/src/entity-list/manual-order-list.ts:120](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/manual-order-list.ts#L120)

放下这一刻列表是否允许拖拽排序（[canReorderEntityList](/api/rx-model/functions/canReorderEntityList.md) 的结论）

## Methods

### reorder() \{#reorder\}

```ts
reorder(move): Promise<unknown>;
```

Defined in: [rx-model/src/entity-list/manual-order-list.ts:122](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/manual-order-list.ts#L122)

落库重排，通常是 `repository.reorder(move.id, { prevId, nextId })`

#### Parameters

| Parameter | Type                                                       |
| --------- | ---------------------------------------------------------- |
| `move`    | [`RowMoveEvent`](/api/rx-model/interfaces/RowMoveEvent.md) |

#### Returns

`Promise`&lt;`unknown`&gt;

---

### restore() \{#restore\}

```ts
restore(): void;
```

Defined in: [rx-model/src/entity-list/manual-order-list.ts:124](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/manual-order-list.ts#L124)

把表格行恢复成最近一次已提交的顺序

#### Returns

`void`

---

### setError() \{#seterror\}

```ts
setError(error): void;
```

Defined in: [rx-model/src/entity-list/manual-order-list.ts:128](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/manual-order-list.ts#L128)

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

Defined in: [rx-model/src/entity-list/manual-order-list.ts:126](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/manual-order-list.ts#L126)

重排进行中状态变化

#### Parameters

| Parameter | Type      |
| --------- | --------- |
| `pending` | `boolean` |

#### Returns

`void`
