# HistoryScopeAPI

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:240](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L240)

历史记录作用域 API
所有作用域返回统一的接口，消除特殊情况

## Properties

### count$ \{#count\}

```ts
count$: Observable<number>;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:249](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L249)

历史记录总数

---

### histories$ \{#histories\}

```ts
histories$: Observable<HistoryItem[]>;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:243](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L243)

历史记录流

---

### redoBarrier$ \{#redobarrier\}

```ts
redoBarrier$: Observable<{
  branchIds: readonly string[];
  reason: 'inherited_by_branch';
} | null>;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:269](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L269)

重做栈停在哪儿的原因，口径同 [HistoryScopeAPI.undoBarrier$](#undobarrier)

---

### redoCount$ \{#redocount\}

```ts
redoCount$: Observable<number>;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:253](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L253)

可重做数量

---

### redoHistories$ \{#redohistories\}

```ts
redoHistories$: Observable<HistoryItem[]>;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:247](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L247)

可重做的历史记录流

---

### type \{#type\}

```ts
type: HistoryScopeType;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:241](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L241)

---

### undoBarrier$ \{#undobarrier\}

```ts
undoBarrier$: Observable<{
  branchIds: readonly string[];
  reason: 'inherited_by_branch';
} | null>;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:262](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L262)

撤销栈停在哪儿的原因：再往前一步是已被子分支继承的变更时给出，否则 `null`。

#### Remarks

当前分支上不晚于某条子分支分叉点的变更已被那条子分支继承。撤销或重做它们会让子分支记下的反向补丁过期，
切回当前分支时读到错值，所以它们不进 [HistoryScopeAPI.undoHistories$](#undohistories)，`undo()` 也撤不到；
撤销栈停在分叉点，这里说明为什么。删掉继承它们的子分支之后限制随之解除。

---

### undoCount$ \{#undocount\}

```ts
undoCount$: Observable<number>;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:251](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L251)

可撤销数量

---

### undoHistories$ \{#undohistories\}

```ts
undoHistories$: Observable<HistoryItem[]>;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:245](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L245)

可撤销的历史记录流

## Methods

### redo() \{#redo\}

```ts
redo(step?): Promise<void>;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:274](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L274)

重做操作；重做到 [HistoryScopeAPI.redoBarrier$](#redobarrier) 拦住的那一步时什么也不做

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `step?`   | `number` |

#### Returns

`Promise`&lt;`void`&gt;

---

### undo() \{#undo\}

```ts
undo(step?): Promise<void>;
```

Defined in: [rx/src/sync-contract/VersionManager.interface.ts:272](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/VersionManager.interface.ts#L272)

撤销操作；撤到 [HistoryScopeAPI.undoBarrier$](#undobarrier) 拦住的那一步时什么也不做

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `step?`   | `number` |

#### Returns

`Promise`&lt;`void`&gt;
