# AlipayMiniProgramHostOptions

Defined in: [rx-adapter-miniprogram/src/hosts/alipay.ts:22](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/hosts/alipay.ts#L22)

[createAlipayMiniProgramHost](/api/rx-adapter-miniprogram/functions/createAlipayMiniProgramHost.md) 的参数。

## Properties

### randomWorker \{#randomworker\}

```ts
readonly randomWorker: AlipayRandomWorker;
```

Defined in: [rx-adapter-miniprogram/src/hosts/alipay.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/hosts/alipay.ts#L29)

跑着包内 `alipay-random-worker.js` 的 Worker：逻辑层没有任何安全随机源，只有 Worker 里有 `crypto.getRandomValues`。

由 `my.createWorker('workers/index.js', { useExperimentalWorker: true })` 建出，
要在 `app.json` 的 `workers` 声明目录、在 `mini.project.json` 的 `transpile.script.ignore` 里跳过转译。

---

### runtimeGlobal? \{#runtimeglobal\}

```ts
readonly runtimeGlobal?: typeof globalThis;
```

Defined in: [rx-adapter-miniprogram/src/hosts/alipay.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/hosts/alipay.ts#L40)

真实全局对象，见 [MiniProgramHost.runtimeGlobal](/api/rx-adapter-miniprogram/interfaces/MiniProgramHost.md#runtimeglobal)；缺省时环境有 `globalThis` 就用它（iOS 真机），
没有（开发者工具模拟器）就经 `Object.prototype` getter 找出来。

---

### webAssembly \{#webassembly\}

```ts
readonly webAssembly: AlipayStandardWasmApi | undefined;
```

Defined in: [rx-adapter-miniprogram/src/hosts/alipay.ts:35](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/hosts/alipay.ts#L35)

逻辑层的标准 `WebAssembly`；拿不到就传 `undefined`，引导运行时时以 `logic-layer-webassembly` 缺失报错。

显式传入而不是由宿主读自由变量：逻辑层没有这个全局时读它会直接抛 `ReferenceError`。
