# ReceiveWasmInstance

```ts
type ReceiveWasmInstance = (instance, module?) => void;
```

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:181](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L181)

Emscripten 自定义实例化回调。

## Parameters

| Parameter  | Type                                                                                           |
| ---------- | ---------------------------------------------------------------------------------------------- |
| `instance` | [`MiniProgramWasmInstance`](/api/rx-adapter-miniprogram/interfaces/MiniProgramWasmInstance.md) |
| `module?`  | `unknown`                                                                                      |

## Returns

`void`
