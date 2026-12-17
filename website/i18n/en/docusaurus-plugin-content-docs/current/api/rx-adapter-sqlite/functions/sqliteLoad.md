# sqliteLoad()

```ts
function sqliteLoad(options?): Promise<Oo1Static>;
```

Defined in: [rx-adapter-sqlite/src/sqlite-official-load.utils.ts:43](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite/src/sqlite-official-load.utils.ts#L43)

加载并缓存官方 sqlite-wasm 的 oo1 模块。

## Parameters

| Parameter  | Type                                                                            | Description                            |
| ---------- | ------------------------------------------------------------------------------- | -------------------------------------- |
| `options?` | [`SqliteLoadOptions`](/api/rx-adapter-sqlite/type-aliases/SqliteLoadOptions.md) | WASM 资源、日志、OPFS 与客户端性能选项 |

## Returns

`Promise`&lt;[`Oo1Static`](/api/rx-adapter-sqlite-core/interfaces/Oo1Static.md)&gt;

通过运行时结构校验的 oo1 模块

## Remarks

资源定位配置相同的调用共享模块；`wasmPath`、`opfsProxyPath` 或 `locateFile` 改变时重新初始化。
浏览器 OPFS 模式需要 cross-origin isolation。传入的 worker URL 只在初始化期间临时改写。

## Throws

上游模块结构不兼容、WASM 初始化失败或 OPFS 环境不可用时抛错
