# useAiaoRx()

```ts
function useAiaoRx(): AiaoRx;
```

Defined in: [rx-angular/src/rx.provider.ts:145](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-angular/src/rx.provider.ts#L145)

读取当前注入器中的 AiaoRx 实例。

## Returns

[`AiaoRx`](/api/rx/classes/AiaoRx.md)

已就绪的 AiaoRx 实例

## Throws

没有 [provideAiaoRx](/api/rx-angular/functions/provideAiaoRx.md)、数据库尚未就绪，或创建失败时抛错

## Remarks

等价于 `inject(AiaoRx)`，存在的意义是与 React / Vue 的 `useAiaoRx()` 同名同语义。
必须在注入上下文中调用。
