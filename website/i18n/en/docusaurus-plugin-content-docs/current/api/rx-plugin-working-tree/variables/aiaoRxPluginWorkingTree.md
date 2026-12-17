# aiaoRxPluginWorkingTree

```ts
const aiaoRxPluginWorkingTree: Plugin<AiaoRxPluginWorkingTreeOptions>;
```

Defined in: [rx-plugin-working-tree/src/plugin.ts:368](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/plugin.ts#L368)

AiaoRx 工作树插件工厂。

## Example

```ts
rx.use(aiaoRxPluginWorkingTree, {
  // 只读检出位的快照库：与主库同一种后端，按 db.config.dbName 给每个检出位单独的存储
  worktrees: `{ adapter: db => new AiaoRxAdapterPGlite(db, { store: 'memory' }) }`
});
```
