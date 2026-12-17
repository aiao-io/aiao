# buildPushableRepositoryRules()

```ts
function buildPushableRepositoryRules(
  entities,
  syncConfig,
  repoSyncs
): (
  | Rule<AiaoRxChange, StringKey<AiaoRxChange>, RuleValueDefault>
  | RuleGroupBase<AiaoRxChange, StringKey<AiaoRxChange>, Rule<AiaoRxChange, StringKey<AiaoRxChange>, RuleValueDefault>>
)[];
```

Defined in: [rx/src/sync-contract/pushable-repository-rules.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/pushable-repository-rules.ts#L23)

按「当前配置里有推送资格的仓库」构造 OR 组，同步记录只提供水位线。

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

每个可推送仓库一条 AND 规则；没有仓库可推送时返回空数组

## Remarks

仓库集合的唯一真源是 `config.entities × syncType`（口径见 [getSyncCapability](/api/rx/functions/getSyncCapability.md)），
不是「已经有 AiaoRxSync 记录的仓库」。记录只回答水位线在哪、开关关没关。
`enabled = false` 一票否决。没有记录 ⇒ 该仓库一次都没推过 ⇒ 不设上界。
