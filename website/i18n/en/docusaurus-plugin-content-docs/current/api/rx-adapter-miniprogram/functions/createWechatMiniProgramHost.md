# createWechatMiniProgramHost()

```ts
function createWechatMiniProgramHost(wechat): MiniProgramHost;
```

Defined in: [rx-adapter-miniprogram/src/host.ts:161](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/host.ts#L161)

把微信全局 `wx` 适配成 [MiniProgramHost](/api/rx-adapter-miniprogram/interfaces/MiniProgramHost.md)。

能力名与报错文案和 US-209 的微信路径逐字一致。`wx` 字段缺失时对应 getter 返回
`undefined`，交给运行时预检列出缺失项，而不是在这里抛 `TypeError`。

## Parameters

| Parameter | Type                                                                                     |
| --------- | ---------------------------------------------------------------------------------------- |
| `wechat`  | [`MiniProgramWechatApi`](/api/rx-adapter-miniprogram/interfaces/MiniProgramWechatApi.md) |

## Returns

[`MiniProgramHost`](/api/rx-adapter-miniprogram/interfaces/MiniProgramHost.md)
