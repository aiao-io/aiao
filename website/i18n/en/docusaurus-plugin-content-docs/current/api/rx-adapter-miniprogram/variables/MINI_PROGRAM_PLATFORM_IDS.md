# MINI_PROGRAM_PLATFORM_IDS

```ts
const MINI_PROGRAM_PLATFORM_IDS: readonly ['wechat', 'douyin', 'alipay'];
```

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L52)

已登记的小程序平台 id。

只有可行性矩阵判定 `supported` 且已实现 host 的平台才会进这张表；
未登记的 id 一律按未知平台拒绝，不回退到微信全局。
