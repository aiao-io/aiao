# AiaoRxGrantSource

```ts
type AiaoRxGrantSource = 'app' | 'remote';
```

Defined in: [rx/src/grants/grant-snapshot.ts:20](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/grants/grant-snapshot.ts#L20)

授权快照的来源

- `'app'`：应用经 `rx.grants.set()` 设入（没有远端的应用、单测、演示）
- `'remote'`：远端适配器报告（如 Supabase 的 `rx_caller_grants()`）
