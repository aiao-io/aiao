# useHasAiaoRxProvider

```ts
const useHasAiaoRxProvider: () => boolean = defaultProvider.useHasAiaoRxProvider;
```

Defined in: [rx-react/src/rx-react.tsx:407](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-react/src/rx-react.tsx#L407)

组件树中有没有最近的 [AiaoRxProvider](/api/rx-react/variables/AiaoRxProvider.md)。

## Returns

`boolean`

有 Provider 时为 `true`，不论数据库是否就绪、异步 source 是否创建失败；没有时为 `false`

## Remarks

与 [useAiaoRxOptional](/api/rx-react/variables/useAiaoRxOptional.md) 配合区分它的两种 `undefined`：「组件树里根本没有 Provider」
（本 hook 为 `false`，组件按独立形态运行，不该等数据库）与「有 Provider 但异步 source 还在解析
或已失败」（本 hook 为 `true`，应渲染 loading 态并拦截依赖数据库的操作）。

只认同一套 context：[makeAiaoRxProvider](/api/rx-react/functions/makeAiaoRxProvider.md) 创建的 Provider 不会让它为 `true`，
那一套请用它自己返回的 `useHasAiaoRxProvider`。

## Example

```tsx
const database = useAiaoRxOptional();
const hasProvider = useHasAiaoRxProvider();
if (hasProvider && !database) return <Loading />; // 有 Provider：等它就绪（或展示创建失败）
return <Form database={database} />; // 已就绪，或没有 Provider、按独立形态运行
```
