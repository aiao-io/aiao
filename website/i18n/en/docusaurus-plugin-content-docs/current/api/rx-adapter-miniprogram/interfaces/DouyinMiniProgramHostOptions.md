# DouyinMiniProgramHostOptions

Defined in: [rx-adapter-miniprogram/src/hosts/douyin.ts:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/hosts/douyin.ts#L27)

[createDouyinMiniProgramHost](/api/rx-adapter-miniprogram/functions/createDouyinMiniProgramHost.md) 的可选参数。

## Properties

### runtimeGlobal? \{#runtimeglobal\}

```ts
readonly runtimeGlobal?: typeof globalThis;
```

Defined in: [rx-adapter-miniprogram/src/hosts/douyin.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/hosts/douyin.ts#L34)

真实全局对象，见 [MiniProgramHost.runtimeGlobal](/api/rx-adapter-miniprogram/interfaces/MiniProgramHost.md#runtimeglobal)。

抖音页面模块里 `globalThis` 是 `undefined`，要在非严格代码里用 `(function () { return this; })()` 取到后传进来；
环境的 `globalThis` 本来就可用时不传。
