# buildOfflineWriteRepositoryRules()

```ts
function buildOfflineWriteRepositoryRules(
  entities,
  syncConfig,
  repoSyncs
): (
  | Rule<AiaoRxChange, StringKey<AiaoRxChange>, RuleValueDefault>
  | RuleGroupBase<AiaoRxChange, StringKey<AiaoRxChange>, Rule<AiaoRxChange, StringKey<AiaoRxChange>, RuleValueDefault>>
)[];
```

Defined in: [rx/src/sync-contract/pushable-repository-rules.ts:45](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/pushable-repository-rules.ts#L45)

按「离线可写但没有 changelog 端点的仓库」构造 OR 组，形状与
[buildPushableRepositoryRules](/api/rx/functions/buildPushableRepositoryRules.md) 完全一致。

## Parameters

| Parameter    | Type                                                                                                                        | Description                                                                               |
| ------------ | --------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `entities`   | readonly [`EntityType`](/api/rx/type-aliases/EntityType.md)[]                                                               | `config.entities`，仓库集合真源                                                           |
| `syncConfig` | \| [`SyncOptions`](/api/rx/type-aliases/SyncOptions.md) \| [`EntitySyncResolver`](/api/rx/interfaces/EntitySyncResolver.md) | 实例解析器 `rx.entitySync`（含实例覆盖）；传 `config.sync` 时只按实体声明 \> 全局回退解析 |
| `repoSyncs`  | [`AiaoRxSync`](/api/rx/classes/AiaoRxSync.md)[]                                                                             | 当前分支上已存在的同步记录                                                                |

## Returns

(
\| [`Rule`](/api/rx/type-aliases/Rule.md)&lt;[`AiaoRxChange`](/api/rx/classes/AiaoRxChange.md), `StringKey`&lt;[`AiaoRxChange`](/api/rx/classes/AiaoRxChange.md)&gt;, `RuleValueDefault`&gt;
\| [`RuleGroupBase`](/api/rx/interfaces/RuleGroupBase.md)&lt;[`AiaoRxChange`](/api/rx/classes/AiaoRxChange.md), `StringKey`&lt;[`AiaoRxChange`](/api/rx/classes/AiaoRxChange.md)&gt;, [`Rule`](/api/rx/type-aliases/Rule.md)&lt;[`AiaoRxChange`](/api/rx/classes/AiaoRxChange.md), `StringKey`&lt;[`AiaoRxChange`](/api/rx/classes/AiaoRxChange.md)&gt;, `RuleValueDefault`&gt;&gt;)[]

每个待重放仓库一条 AND 规则；没有这类仓库时返回空数组

## Remarks

判据是 `offlineWrite && !push`（现阶段只有 `querycache`），与
[buildPushableRepositoryRules](/api/rx/functions/buildPushableRepositoryRules.md) 的 `push` 恰好互补：两组规则永不重叠，
因此把两侧的计数直接相加不会重复计算同一行。
