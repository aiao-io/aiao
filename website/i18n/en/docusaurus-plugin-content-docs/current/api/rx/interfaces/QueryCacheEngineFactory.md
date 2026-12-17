# QueryCacheEngineFactory

Defined in: [rx/src/repository/query-cache-engine.interface.ts:125](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-cache-engine.interface.ts#L125)

QueryCache 读引擎工厂 —— 插件在 `install(scope)` 里经 `AiaoRx.queryCacheEngine()` 登记。

## Remarks

槽位为空时，声明了 `SyncType.QueryCache` 的实体在 `connect()` 阶段就被
`AiaoRxMissingPluginError` 拦下，**不静默降级为本地读**（US-025 B3）——静默降级会把
「插件没装」伪装成「远端没有数据」，与 `AiaoRxQueryCacheCapabilityError` 拒绝降级是同一条理由。

## Methods

### createSession() \{#createsession\}

```ts
createSession<T>(context): QueryCacheSession<T>;
```

Defined in: [rx/src/repository/query-cache-engine.interface.ts:131](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-cache-engine.interface.ts#L131)

为一个 QueryCache 实体建会话。

#### Type Parameters

| Type Parameter                                                                                 |
| ---------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

#### Parameters

| Parameter | Type                                                                                    | Description                                                                                   |
| --------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `context` | [`QueryCacheSessionContext`](/api/rx/interfaces/QueryCacheSessionContext.md)&lt;`T`&gt; | 核心备好的一切，见 [QueryCacheSessionContext](/api/rx/interfaces/QueryCacheSessionContext.md) |

#### Returns

[`QueryCacheSession`](/api/rx/interfaces/QueryCacheSession.md)&lt;`T`&gt;
