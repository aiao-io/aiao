# MiniProgramWasmRuntime

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:157](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L157)

小程序平台提供的 WASM 运行时（微信 `WXWebAssembly`、抖音 `TTWebAssembly`）。

## Methods

### instantiate() \{#instantiate\}

```ts
instantiate(path, imports): Promise<
  | MiniProgramWasmInstance
  | {
  instance: MiniProgramWasmInstance;
  module?: unknown;
}>;
```

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:158](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L158)

#### Parameters

| Parameter | Type                  |
| --------- | --------------------- |
| `path`    | `string`              |
| `imports` | `WebAssembly.Imports` |

#### Returns

`Promise`&lt;
\| [`MiniProgramWasmInstance`](/api/rx-adapter-miniprogram/interfaces/MiniProgramWasmInstance.md)
\| \{
`instance`: [`MiniProgramWasmInstance`](/api/rx-adapter-miniprogram/interfaces/MiniProgramWasmInstance.md);
`module?`: `unknown`;
\}&gt;
