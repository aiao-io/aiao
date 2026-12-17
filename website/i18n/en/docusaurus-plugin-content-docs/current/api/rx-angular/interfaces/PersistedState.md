---
sidebar_label: 'PersistedState⟨T⟩'
---

# PersistedState`<T>`

Defined in: [rx-angular/src/use-persisted-state.ts:16](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-angular/src/use-persisted-state.ts#L16)

某个 `namespace + name` 的持久化状态。

## Type Parameters

| Type Parameter                    | Description |
| --------------------------------- | ----------- |
| <a id="type-parameter-t"></a> `T` | 状态值类型  |

## Properties

### persistError \{#persisterror\}

```ts
readonly persistError: Signal<Error | undefined>;
```

Defined in: [rx-angular/src/use-persisted-state.ts:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-angular/src/use-persisted-state.ts#L31)

最近一次持久化失败；写盘成功后自动清空。

#### Remarks

配额超限、循环引用、`BigInt` 等都会让写盘失败而 signal 值照常更新 ——
只有这个字段能让调用方知道数据没落盘（RAN-010）。

---

### value \{#value\}

```ts
readonly value: WritableSignal<T>;
```

Defined in: [rx-angular/src/use-persisted-state.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-angular/src/use-persisted-state.ts#L23)

可读写的状态 signal；同 `namespace + name` 始终是**同一个**。

#### Remarks

写入经持久化 effect 落盘，并对同 key 的所有持有者立即可见。
