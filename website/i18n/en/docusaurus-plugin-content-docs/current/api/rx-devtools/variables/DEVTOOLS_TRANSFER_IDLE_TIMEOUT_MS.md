# DEVTOOLS_TRANSFER_IDLE_TIMEOUT_MS

```ts
const DEVTOOLS_TRANSFER_IDLE_TIMEOUT_MS: 15000;
```

Defined in: [rx-devtools/src/v2/constants.ts:69](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/constants.ts#L69)

transfer 的 idle 时限，单位毫秒。

## Remarks

只被**通过 guard** 的 START / CHUNK / COMPLETE 帧刷新。被拒帧刷新计时器等于让
攻击者用非法帧无限续命，所以拒绝判定必须排在刷新之前。
