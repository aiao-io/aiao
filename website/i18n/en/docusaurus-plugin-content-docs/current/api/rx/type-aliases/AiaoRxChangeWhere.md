# AiaoRxChangeWhere

```ts
type AiaoRxChangeWhere = RuleGroup<AiaoRxChange> | AiaoRxChangeRuleGroup;
```

Defined in: [rx/src/sync-contract/change-records.ts:9](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/change-records.ts#L9)

变更日志的条件：实体仓储（`entityManager.getRepository(AiaoRxChange)`）用泛型的 `RuleGroup<AiaoRxChange>`，
适配器仓储用静态类型的 `AiaoRxChangeRuleGroup`。
