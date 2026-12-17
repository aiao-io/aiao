---
sidebar_label: 'ReadableStore⟨T⟩'
---

# ReadableStore`<T>`

Defined in: [rx-admin/src/store.ts:10](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/store.ts#L10)

同步快照 + 订阅源。

## Remarks

三端绑定把它桥接到各自的响应式原语：React 的 `useSyncExternalStore`、Vue 的 `shallowRef`、
Angular 的 `toSignal`。`value` 必须在输入未变时保持引用稳定。

## Extended by

- [`ShortcutPreferences`](/api/rx-admin/interfaces/ShortcutPreferences.md)

## Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

## Properties

### changes$ \{#changes\}

```ts
readonly changes$: Observable<T>;
```

Defined in: [rx-admin/src/store.ts:14](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/store.ts#L14)

回放当前值并推送后续变更的可观察对象。

---

### value \{#value\}

```ts
readonly value: T;
```

Defined in: [rx-admin/src/store.ts:12](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/store.ts#L12)

当前值的同步快照。

## Methods

### subscribe() \{#subscribe\}

```ts
subscribe(listener): () => void;
```

Defined in: [rx-admin/src/store.ts:20](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/store.ts#L20)

订阅后续变更，不回放当前值。

#### Parameters

| Parameter  | Type                | Description |
| ---------- | ------------------- | ----------- |
| `listener` | (`value`) => `void` | 变更回调。  |

#### Returns

退订函数。

() => `void`
