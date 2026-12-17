---
sidebar_label: 'WorkingTreeSuccessState⟨T⟩'
---

# WorkingTreeSuccessState`<T>`

Defined in: [rx-plugin-working-tree/src/working-tree/async-state.ts:60](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/async-state.ts#L60)

调用成功，`value` 是它的返回值。

## Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

## Properties

### phase \{#phase\}

```ts
readonly phase: "success";
```

Defined in: [rx-plugin-working-tree/src/working-tree/async-state.ts:62](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/async-state.ts#L62)

判别位

---

### value \{#value\}

```ts
readonly value: T;
```

Defined in: [rx-plugin-working-tree/src/working-tree/async-state.ts:65](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/async-state.ts#L65)

原样的返回值；`CommitResult.ok === false` 的冲突也走这里
