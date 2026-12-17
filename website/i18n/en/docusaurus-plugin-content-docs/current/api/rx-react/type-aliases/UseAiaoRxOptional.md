---
sidebar_label: 'UseAiaoRxOptional⟨T⟩'
---

# UseAiaoRxOptional`<T>`

```ts
type UseAiaoRxOptional<T> = (db?) => T | undefined;
```

Defined in: [rx-react/src/rx-react.tsx:55](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-react/src/rx-react.tsx#L55)

从显式参数或最近的 Provider 读取 AiaoRx 的 hook 类型；未就绪时返回 `undefined`。

## Type Parameters

| Type Parameter                                                                    |
| --------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`AiaoRx`](/api/rx/classes/AiaoRx.md) |

## Parameters

| Parameter | Type |
| --------- | ---- |
| `db?`     | `T`  |

## Returns

`T` \| `undefined`
