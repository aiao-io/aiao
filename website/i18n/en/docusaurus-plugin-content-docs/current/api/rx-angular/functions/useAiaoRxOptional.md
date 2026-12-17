# useAiaoRxOptional()

```ts
function useAiaoRxOptional(): AiaoRx | undefined;
```

Defined in: [rx-angular/src/rx.provider.ts:157](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-angular/src/rx.provider.ts#L157)

读取当前注入器中的 AiaoRx 实例，未就绪时返回 `undefined`。

## Returns

[`AiaoRx`](/api/rx/classes/AiaoRx.md) \| `undefined`

已就绪的 AiaoRx 实例；尚未就绪或创建失败时为 `undefined`

## Remarks

与 [useAiaoRx](/api/rx-angular/functions/useAiaoRx.md) 的区别只有「没有时怎么办」：这个不抛错，用于异步 source 下
渲染 loading 态。没有 [provideAiaoRx](/api/rx-angular/functions/provideAiaoRx.md) 时同样返回 `undefined` 而不抛错。
必须在注入上下文中调用。
