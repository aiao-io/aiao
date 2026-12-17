---
sidebar_label: 'WorkingTreeEmptyState⟨T⟩'
---

# WorkingTreeEmptyState`<T>`

Defined in: [rx-plugin-working-tree/src/working-tree/async-state.ts:76](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/async-state.ts#L76)

调用成功，且结果是**有语义的空**。

## Remarks

`value` 照样在：empty 是 success 的细化，不是替代。丢掉值的话，一次空的 `status()`
里那三个 revision 就读不到了，调用方为了拿它们必须再查一次——而那一次拿到的可能已经
不是同一时刻的库。

## Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

## Properties

### phase \{#phase\}

```ts
readonly phase: "empty";
```

Defined in: [rx-plugin-working-tree/src/working-tree/async-state.ts:78](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/async-state.ts#L78)

判别位

---

### value \{#value\}

```ts
readonly value: T;
```

Defined in: [rx-plugin-working-tree/src/working-tree/async-state.ts:81](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/async-state.ts#L81)

原样的返回值，只是它是空的
