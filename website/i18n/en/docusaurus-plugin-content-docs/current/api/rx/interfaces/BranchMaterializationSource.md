# BranchMaterializationSource

Defined in: [rx/src/sync-contract/branch-materialization-source.ts:111](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/branch-materialization-source.ts#L111)

远端快照来源：工作树物化流水线与业务数据之间的唯一接缝。

## Remarks

成员对应流水线上工作树答不出来的问题：**拉到哪为止**（意图从远端游标来）、**内容是什么**
（分页协议是同步层的事）、**冻结之后本地配置变没变**、**一页怎么变成投影**（业务实体
工作树不认识）、**物化之后同步水位落在哪**。除此之外的一切——页序、指纹复核、续用判定、
屏障里的写入与切换——都在工作树里，来源方碰不到。

由官方同步插件在装配时经 [AiaoRx.branchMaterializationSource](/api/rx/classes/AiaoRx.md#branchmaterializationsource) 登记，一条连接**至多一个**：
两个来源意味着同一条分支可以被两份互不相识的快照各物化一次，而第二次看到的现场
已经是第一次的结果。

## Methods

### freezeIntent() \{#freezeintent\}

```ts
freezeIntent(targetBranchId): Promise<BranchMaterializationIntent>;
```

Defined in: [rx/src/sync-contract/branch-materialization-source.ts:121](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/branch-materialization-source.ts#L121)

冻结这次物化的意图。

#### Parameters

| Parameter        | Type     | Description         |
| ---------------- | -------- | ------------------- |
| `targetBranchId` | `string` | 要物化的目标分支 id |

#### Returns

`Promise`&lt;[`BranchMaterializationIntent`](/api/rx/interfaces/BranchMaterializationIntent.md)&gt;

见 [BranchMaterializationIntent](/api/rx/interfaces/BranchMaterializationIntent.md)

#### Remarks

跑在**任何事务之外**：它要问远端，而网络 I/O 握着写事务不放会把整个库锁到超时。

---

### pages() \{#pages\}

```ts
pages(request): AsyncIterable<BranchMaterializationPagePayload>;
```

Defined in: [rx/src/sync-contract/branch-materialization-source.ts:136](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/branch-materialization-source.ts#L136)

按页交出这份快照。

#### Parameters

| Parameter | Type                                                                                         | Description                                                                                   |
| --------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `request` | [`BranchMaterializationPageRequest`](/api/rx/interfaces/BranchMaterializationPageRequest.md) | 见 [BranchMaterializationPageRequest](/api/rx/interfaces/BranchMaterializationPageRequest.md) |

#### Returns

`AsyncIterable`&lt;[`BranchMaterializationPagePayload`](/api/rx/interfaces/BranchMaterializationPagePayload.md)&gt;

从 `fromPageIndex` 那一页起的异步序列；给完即止

#### Remarks

做成 `AsyncIterable` 而不是一次给一个数组：整份快照可能是几十万行，一次性驻留内存
与 FR-044 的分页落库互相抵消。每一页背后是一次请求，所以是异步序列。

**每一页由工作树各自开一笔事务落库**，所以序列在第 N 页上抛出时，前 N 页已经在库里了
——下一次切换会接着第 N 页拉。

---

### projectPage() \{#projectpage\}

```ts
projectPage(context): Promise<SwitchVersionActions<EntityType>>;
```

Defined in: [rx/src/sync-contract/branch-materialization-source.ts:160](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/branch-materialization-source.ts#L160)

把一页快照投影成本地写操作。

#### Parameters

| Parameter | Type                                                                                                     | Description                                                                                               |
| --------- | -------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `context` | [`BranchMaterializationProjectionContext`](/api/rx/interfaces/BranchMaterializationProjectionContext.md) | 见 [BranchMaterializationProjectionContext](/api/rx/interfaces/BranchMaterializationProjectionContext.md) |

#### Returns

`Promise`&lt;[`SwitchVersionActions`](/api/rx/interfaces/SwitchVersionActions.md)&lt;[`EntityType`](/api/rx/type-aliases/EntityType.md)&gt;&gt;

这一页要落到实体表上的增删改

#### Remarks

跑在**屏障那笔事务**里，按页序逐页调；只算不写——写入由工作树经受信调用点统一落库，
来源方不必为屏障里的写另开一张受信入口的票。

---

### resolveIntentDrift() \{#resolveintentdrift\}

```ts
resolveIntentDrift(context): Promise<string | undefined>;
```

Defined in: [rx/src/sync-contract/branch-materialization-source.ts:148](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/branch-materialization-source.ts#L148)

判定冻结之后本地的同步配置是否已经漂移。

#### Parameters

| Parameter | Type                                                                                               | Description                                                                                         |
| --------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `context` | [`BranchMaterializationBarrierContext`](/api/rx/interfaces/BranchMaterializationBarrierContext.md) | 见 [BranchMaterializationBarrierContext](/api/rx/interfaces/BranchMaterializationBarrierContext.md) |

#### Returns

`Promise`&lt;`string` \| `undefined`&gt;

漂移时返回可读原因；没漂移时返回 `undefined`

#### Remarks

续用旧 staging 之前与屏障复核时各调一次，都只能读本地、**不得问远端**：
屏障里握着写事务。漂移的 staging 不能投影——它是按另一份 scope 或过滤条件拉下来的。

---

### settle() \{#settle\}

```ts
settle(context): Promise<void>;
```

Defined in: [rx/src/sync-contract/branch-materialization-source.ts:171](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/branch-materialization-source.ts#L171)

在屏障里结算来源方自己的状态（例如目标分支的同步水位）。

#### Parameters

| Parameter | Type                                                                                               | Description                                                                                         |
| --------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `context` | [`BranchMaterializationBarrierContext`](/api/rx/interfaces/BranchMaterializationBarrierContext.md) | 见 [BranchMaterializationBarrierContext](/api/rx/interfaces/BranchMaterializationBarrierContext.md) |

#### Returns

`Promise`&lt;`void`&gt;

#### Remarks

与投影同一笔事务：水位先于数据落库，下一次拉取会跳过从未落地的那段变更；
数据先于水位落库，下一次拉取会把整份快照再拉一遍。
