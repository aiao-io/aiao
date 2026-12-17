---
sidebar_label: 'EntityChangeResource⟨T⟩'
---

# EntityChangeResource`<T>`

Defined in: [rx-vue/src/use-entity-change.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-vue/src/use-entity-change.ts#L44)

实体 patch 到 Vue 响应式系统的桥接结果。

## Type Parameters

| Type Parameter                    | Description  |
| --------------------------------- | ------------ |
| <a id="type-parameter-t"></a> `T` | 实体实例类型 |

## Properties

### error \{#error\}

```ts
readonly error: ComputedRef<Error | undefined>;
```

Defined in: [rx-vue/src/use-entity-change.ts:57](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-vue/src/use-entity-change.ts#L57)

patch 流的错误；实体切换时复位。

---

### revision \{#revision\}

```ts
readonly revision: ComputedRef<number>;
```

Defined in: [rx-vue/src/use-entity-change.ts:59](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-vue/src/use-entity-change.ts#L59)

已收到的 patch 次数，从 `0` 起算；用于调试与测试断言。

---

### value \{#value\}

```ts
readonly value: Readonly<ShallowRef<T | undefined>>;
```

Defined in: [rx-vue/src/use-entity-change.ts:55](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-vue/src/use-entity-change.ts#L55)

与入参**同一个**实体实例（不是副本）；每次 patch 都强制触发依赖方重新求值。

#### Remarks

用 `triggerRef` 而不是换引用：实体是原地可变的类实例，patch 前后引用不变，
任何基于值比较的响应式原语（`ref` / `computed`）都会判定「没变化」而跳过重渲染。
因此模板必须经由这个 ref 读实体，直接读原始实例的字段不会重渲染。返回值本身是普通对象，
模板只自动解包顶层 `Ref`：先解构成顶层绑定（`const { value: todo } = useEntityChange(…)`，
模板里写 `todo?.title`），不解构时要写 `change.value.value?.title`。
