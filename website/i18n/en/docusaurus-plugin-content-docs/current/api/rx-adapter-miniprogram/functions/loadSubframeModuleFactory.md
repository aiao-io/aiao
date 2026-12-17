# loadSubframeModuleFactory()

```ts
function loadSubframeModuleFactory(): Promise<WaSqliteModuleFactory>;
```

Defined in: [rx-adapter-miniprogram/src/subframe-glue.ts:20](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/subframe-glue.ts#L20)

载入 `@subframe7536/sqlite-wasm` 的同步 wa-sqlite 模块工厂。

该构建开启了 `ENABLE_FTS5`，所以小程序侧也能建 FTS5 虚拟表。返回的工厂必须与同一个包的
[SUBFRAME\_WASM\_SUBPATH](/api/rx-adapter-miniprogram/variables/SUBFRAME_WASM_SUBPATH.md) 配对使用 —— glue 与 wasm 是一对，跨构建混用会 `LinkError`。

## Returns

`Promise`&lt;[`WaSqliteModuleFactory`](/api/rx-adapter-miniprogram/type-aliases/WaSqliteModuleFactory.md)&gt;

## Throws

当 glue 未导出模块工厂时抛出，通常意味着依赖版本漂移。
