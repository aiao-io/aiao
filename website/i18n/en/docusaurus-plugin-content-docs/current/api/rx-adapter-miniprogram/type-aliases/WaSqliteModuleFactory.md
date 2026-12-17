# WaSqliteModuleFactory

```ts
type WaSqliteModuleFactory = (options) => Promise<WaSqliteEmscriptenModule> | WaSqliteEmscriptenModule;
```

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:192](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L192)

wa-sqlite Emscripten glue 导出的模块工厂，由 `loadSubframeModuleFactory()` 提供。

## Parameters

| Parameter | Type                                                                                                     |
| --------- | -------------------------------------------------------------------------------------------------------- |
| `options` | [`WaSqliteModuleFactoryOptions`](/api/rx-adapter-miniprogram/interfaces/WaSqliteModuleFactoryOptions.md) |

## Returns

\| `Promise`&lt;[`WaSqliteEmscriptenModule`](/api/rx-adapter-miniprogram/interfaces/WaSqliteEmscriptenModule.md)&gt;
\| [`WaSqliteEmscriptenModule`](/api/rx-adapter-miniprogram/interfaces/WaSqliteEmscriptenModule.md)
