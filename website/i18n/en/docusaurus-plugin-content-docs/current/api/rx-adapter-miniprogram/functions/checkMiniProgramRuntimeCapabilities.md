# checkMiniProgramRuntimeCapabilities()

```ts
function checkMiniProgramRuntimeCapabilities(options): readonly MiniProgramRuntimeCapability[];
```

Defined in: [rx-adapter-miniprogram/src/runtime-capabilities.ts:103](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/runtime-capabilities.ts#L103)

检查小程序逻辑层运行完整 AiaoRx/wa-sqlite 所需的能力。

平台相关能力名取自宿主（微信为 `WXWebAssembly.instantiate` / `wx.*`）；
未知平台 id 直接抛 `MiniProgramUnknownPlatformError`。

## Parameters

| Parameter | Type                                                                                                                     |
| --------- | ------------------------------------------------------------------------------------------------------------------------ |
| `options` | [`MiniProgramRuntimeCapabilityOptions`](/api/rx-adapter-miniprogram/type-aliases/MiniProgramRuntimeCapabilityOptions.md) |

## Returns

readonly [`MiniProgramRuntimeCapability`](/api/rx-adapter-miniprogram/interfaces/MiniProgramRuntimeCapability.md)[]
