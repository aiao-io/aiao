# SearchBackendStatus

```ts
type SearchBackendStatus = 'supported' | 'unverified';
```

Defined in: [rx-plugin-search/src/backend/backend-registry.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/backend/backend-registry.ts#L32)

登记状态。

- `supported` —— 已实测放行
- `unverified` —— 引擎家族对得上，但该宿主环境本轮无法实测，暂不放行

「引擎家族对不上」的 adapter（`http` / `supabase` / …）不进这张表：
它们缺的不是验证，是本地 SQL 连接本身。
