# CONNECTOR_MUTATION_POLICY

```ts
const CONNECTOR_MUTATION_POLICY: DevToolsMutationPolicy = 'omit';
```

Defined in: [rx-devtools/src/connector-providers.ts:49](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/connector-providers.ts#L49)

页内 connector 的默认写入开关。

## Remarks

默认 `'omit'`：`files` 的 `upload` / `create-directory` / `delete` 都是 `full` 档写操作，
「接上 provider」这一步不应该顺带把写路径也打开。owner 要写入必须显式表态。
