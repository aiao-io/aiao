# useAiaoRxOptional

```ts
const useAiaoRxOptional: UseAiaoRxOptional<AiaoRx> = defaultProvider.useAiaoRxOptional;
```

Defined in: [rx-react/src/rx-react.tsx:384](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-react/src/rx-react.tsx#L384)

读取显式传入的 AiaoRx，或最近的 [AiaoRxProvider](/api/rx-react/variables/AiaoRxProvider.md)，取不到时返回 `undefined`。

## Param

**db**

可选的显式数据库；省略时读取最近的 Provider。

## Returns

已就绪的实例；没有 Provider 或数据库尚未就绪时为 `undefined`

## Remarks

与 [useAiaoRx](/api/rx-react/variables/useAiaoRx.md) 的区别只有「没有时怎么办」：这个不抛错，用于异步 source 下渲染 loading 态。
「没有 Provider」与「有 Provider 但尚未就绪」在这里都是 `undefined`，要区分时配合
[useHasAiaoRxProvider](/api/rx-react/variables/useHasAiaoRxProvider.md)。
