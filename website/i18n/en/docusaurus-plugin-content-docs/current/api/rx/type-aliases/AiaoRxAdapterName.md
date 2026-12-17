# AiaoRxAdapterName

```ts
type AiaoRxAdapterName = keyof AiaoRxAdapters | (string & object);
```

Defined in: [rx/src/rx-adapter.ts:1273](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L1273)

适配器名称

## Remarks

`(string & {})` 那一支让任意字符串都能传（未注册类型的适配器照样可用），
同时保留 [AiaoRxAdapters](/api/rx/interfaces/AiaoRxAdapters.md) 已注册键的自动补全 —— 直接写 `string` 会把补全全吃掉。
