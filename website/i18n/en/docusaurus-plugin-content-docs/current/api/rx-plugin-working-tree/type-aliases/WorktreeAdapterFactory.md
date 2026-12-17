# WorktreeAdapterFactory

```ts
type WorktreeAdapterFactory = AdapterFactory;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-options.ts:17](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-options.ts#L17)

给快照实例造本地适配器：形状与 `rx.adapter()` 的工厂相同。

## Remarks

存储位置按入参 `db.config.dbName` 定，每个检出位一个库名；造出来的必须与主库是同一种后端。

不能照搬主实例的适配器工厂：按外层库名或常量命名的 SharedWorker、已初始化就直接返回的 Worker 客户端，
都会让第二个实例悄悄连到主库上。快照实例另有一道兜底：它带一条只在快照库上登记的迁移，
真连到了主库就在连接时失败。
