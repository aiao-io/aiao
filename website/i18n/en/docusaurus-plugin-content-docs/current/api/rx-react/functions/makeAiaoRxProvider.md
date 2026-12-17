# makeAiaoRxProvider()

```ts
function makeAiaoRxProvider<T>(): AiaoRxProviderSet<T>;
```

Defined in: [rx-react/src/rx-react.tsx:323](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-react/src/rx-react.tsx#L323)

创建隔离的 AiaoRx React context 与访问 hook。

## Type Parameters

| Type Parameter                                                                    |
| --------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`AiaoRx`](/api/rx/classes/AiaoRx.md) |

## Returns

[`AiaoRxProviderSet`](/api/rx-react/interfaces/AiaoRxProviderSet.md)&lt;`T`&gt;

共享同一个 context 的 Provider、`useAiaoRx`、`useAiaoRxOptional` 与 `useHasAiaoRxProvider`。
