---
sidebar_label: 'EntityChangeResource⟨T⟩'
---

# EntityChangeResource`<T>`

Defined in: [rx-react/src/use-entity-change.ts:35](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-react/src/use-entity-change.ts#L35)

实体 patch 到 React 渲染的桥接结果。

## Type Parameters

| Type Parameter                    | Description  |
| --------------------------------- | ------------ |
| <a id="type-parameter-t"></a> `T` | 实体实例类型 |

## Properties

### error \{#error\}

```ts
readonly error: Error | undefined;
```

Defined in: [rx-react/src/use-entity-change.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-react/src/use-entity-change.ts#L46)

patch 流的错误；实体或时间窗切换时复位。

---

### revision \{#revision\}

```ts
readonly revision: number;
```

Defined in: [rx-react/src/use-entity-change.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-react/src/use-entity-change.ts#L48)

已收到的 patch 次数，从 `0` 起算；用于调试与测试断言。

---

### value \{#value\}

```ts
readonly value: T | undefined;
```

Defined in: [rx-react/src/use-entity-change.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-react/src/use-entity-change.ts#L44)

与入参**同一个**实体实例（不是副本）。

#### Remarks

实体是原地可变的类实例，patch 前后引用不变，React 的 props/state 比较会判定
「没变化」而跳过重渲染。这个 hook 靠 [EntityChangeResource.revision](#revision)
的自增强制重渲染，因此组件只要在渲染里读了实体字段就能拿到最新值。
