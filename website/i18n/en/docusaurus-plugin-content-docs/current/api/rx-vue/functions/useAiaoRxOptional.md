# useAiaoRxOptional()

```ts
function useAiaoRxOptional(): AiaoRx | undefined;
```

Defined in: [rx-vue/src/rx-vue.ts:249](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-vue/src/rx-vue.ts#L249)

获取当前已就绪的 AiaoRx 实例，取不到时返回 `undefined`。

## Returns

[`AiaoRx`](/api/rx/classes/AiaoRx.md) \| `undefined`

已就绪的实例；没有 provider 或数据库尚未就绪时为 `undefined`

## Remarks

与 [useAiaoRx](/api/rx-vue/functions/useAiaoRx.md) 的区别只有「没有时怎么办」：这个不抛错，用于异步 source 下渲染 loading 态。
语义与 [injectAiaoRx](/api/rx-vue/variables/injectAiaoRx.md) 相同，区别只有缺 provider 时**不发** Vue 的 injection 告警 ——
可选读取本就允许没有 provider。名字与 Angular / React 的 `useAiaoRxOptional` 对齐。
