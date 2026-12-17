# ALIPAY_UNDOCUMENTED_CAPABILITIES

```ts
const ALIPAY_UNDOCUMENTED_CAPABILITIES: readonly [
  'logic-layer-webassembly',
  'logic-layer-bigint',
  'worker-crypto-random',
  'object-prototype-global'
];
```

Defined in: [rx-adapter-miniprogram/src/hosts/alipay-capability.ts:17](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/hosts/alipay-capability.ts#L17)

支付宝宿主依赖的无文档能力，与矩阵 YAML 里 alipay 的 `undocumented` 逐项一致（单测核对）。

- `logic-layer-webassembly`：逻辑层的标准 `WebAssembly`（文档只写了 Worker 里的 `MYWebAssembly`）；
- `logic-layer-bigint`：逻辑层的原生 `BigInt`，模拟器的全局上没有，经 wasm i64 返回值的构造器取回；
- `worker-crypto-random`：Worker 里的 `crypto.getRandomValues`，逻辑层没有任何安全随机源；
- `object-prototype-global`：经 `Object.prototype` 上的 getter 取到真实全局对象（逻辑层没有 `globalThis`）。
