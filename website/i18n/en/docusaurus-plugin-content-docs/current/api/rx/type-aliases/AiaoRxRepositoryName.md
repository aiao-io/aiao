# AiaoRxRepositoryName

```ts
type AiaoRxRepositoryName = keyof AiaoRxRepositories | (string & object);
```

Defined in: [rx/src/rx-adapter.ts:1314](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L1314)

门面仓储名称

## Remarks

`(string & {})` 那一支让未注册类型的门面名照样传得进 `@Entity({ repository })`，
同时保留 [AiaoRxRepositories](/api/rx/interfaces/AiaoRxRepositories.md) 已注册键的自动补全。

类型放宽**不代表**运行期放宽：名字没经 `AiaoRx.repository()` 登记过，
`EntityManager.init()` 仍按 `Repository '<name>' not found for entity '<entity>'` 抛错。
