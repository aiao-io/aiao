# OpfsFallback

```ts
type OpfsFallback = 'memory' | 'throw';
```

Defined in: [rx-adapter-sqlite-core/src/Oo1ClientBase.ts:55](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/Oo1ClientBase.ts#L55)

当 OPFS 后端数据库无法打开时的行为（例如浏览器不支持 `Atomics.wait`、
缺少 `crossOriginIsolated` 等）。

- `'memory'`：打印 warning 并显式回退到 `:memory:`。
- `'throw'`（默认）：把原始错误重新抛出，由调用方负责处理。
