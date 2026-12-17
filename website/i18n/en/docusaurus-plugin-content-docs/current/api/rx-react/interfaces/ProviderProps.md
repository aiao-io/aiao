---
sidebar_label: 'ProviderProps⟨T⟩'
---

# ProviderProps`<T>`

Defined in: [rx-react/src/rx-react.tsx:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-react/src/rx-react.tsx#L41)

[AiaoRxProvider](/api/rx-react/variables/AiaoRxProvider.md) 的 props。

## Remarks

RRE-008：`db` 是**必填**。早先声明为可选，`<AiaoRxProvider>` 因此能合法编译，
而子树要到 `useAiaoRx()` 才运行时抛错，且错误文案提示「use AiaoRxProvider」——
用户明明正用着 Provider，提示把人指向了错误的方向。

支持异步就绪后这条依旧成立：放宽的是 `db` 的**取值**（可以是 Promise 或工厂），
不是它的**必填性**。「有 Provider 但还没就绪」由 [useAiaoRxOptional](/api/rx-react/variables/useAiaoRxOptional.md) 表达。

## Type Parameters

| Type Parameter                                                                    |
| --------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`AiaoRx`](/api/rx/classes/AiaoRx.md) |

## Properties

### children? \{#children\}

```ts
children?: ReactNode;
```

Defined in: [rx-react/src/rx-react.tsx:43](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-react/src/rx-react.tsx#L43)

Provider 子树；未提供时渲染空节点。

---

### db \{#db\}

```ts
db: AiaoRxSource<T>;
```

Defined in: [rx-react/src/rx-react.tsx:45](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-react/src/rx-react.tsx#L45)

数据库实例、Promise，或返回二者之一的工厂。
