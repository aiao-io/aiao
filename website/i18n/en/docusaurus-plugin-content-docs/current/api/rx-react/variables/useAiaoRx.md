# useAiaoRx

```ts
const useAiaoRx: UseAiaoRx<AiaoRx> = defaultProvider.useAiaoRx;
```

Defined in: [rx-react/src/rx-react.tsx:371](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-react/src/rx-react.tsx#L371)

读取显式传入的 AiaoRx，或最近的 [AiaoRxProvider](/api/rx-react/variables/AiaoRxProvider.md)。

## Param

**db**

可选的显式数据库；省略时读取最近的 Provider。

## Throws

组件树中没有 Provider、Provider 没拿到 `db`、异步 source 尚未就绪时各抛一条
不同的文案；异步 source 创建失败时原样抛出创建异常；Provider 断开（卸载或 `<Activity>`
隐藏）过的 Promise source 被重新接通、或工厂交回已被销毁的实例时，抛出说明原因的错误
（见 [AiaoRxSource](/api/rx-react/type-aliases/AiaoRxSource.md)）。
