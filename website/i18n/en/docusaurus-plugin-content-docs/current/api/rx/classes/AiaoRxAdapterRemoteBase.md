# AiaoRxAdapterRemoteBase

Defined in: [rx/src/rx-adapter.ts:995](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L995)

数据库适配器基类

## Extends

- [`AiaoRxAdapterBase`](/api/rx/classes/AiaoRxAdapterBase.md)

## Extended by

- [`RemoteAiaoRxChangeRepository`](/api/rx/interfaces/RemoteAiaoRxChangeRepository.md)
- [`AiaoRxAdapterSupabase`](/api/rx-adapter-supabase/classes/AiaoRxAdapterSupabase.md)
- [`AiaoRxAdapterHttp`](/api/rx-adapter-http/classes/AiaoRxAdapterHttp.md)

## Constructors

### Constructor

```ts
new AiaoRxAdapterRemoteBase(rx): AiaoRxAdapterRemoteBase;
```

Defined in: [rx/src/rx-adapter.ts:383](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L383)

#### Parameters

| Parameter | Type                                  |
| --------- | ------------------------------------- |
| `rx`      | [`AiaoRx`](/api/rx/classes/AiaoRx.md) |

#### Returns

`AiaoRxAdapterRemoteBase`

#### Inherited from

[`AiaoRxAdapterBase`](/api/rx/classes/AiaoRxAdapterBase.md).[`constructor`](/api/rx/classes/AiaoRxAdapterBase.md#constructor)

## Properties

### repository\_cache \{#repository_cache\}

```ts
protected readonly repository_cache: Map<EntityType, RepositoryInstance<EntityType>>;
```

Defined in: [rx/src/rx-adapter.ts:381](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L381)

#### Inherited from

[`AiaoRxAdapterBase`](/api/rx/classes/AiaoRxAdapterBase.md).[`repository_cache`](/api/rx/classes/AiaoRxAdapterBase.md#repository_cache)

---

### repository\_map \{#repository_map\}

```ts
protected readonly repository_map: Map<string, AdapterRepositoryConstructor<AiaoRxAdapterRemoteBase, RepositoryInstance<EntityType>>>;
```

Defined in: [rx/src/rx-adapter.ts:380](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L380)

#### Inherited from

[`AiaoRxAdapterBase`](/api/rx/classes/AiaoRxAdapterBase.md).[`repository_map`](/api/rx/classes/AiaoRxAdapterBase.md#repository_map)

---

### rx \{#rx\}

```ts
readonly rx: AiaoRx;
```

Defined in: [rx/src/rx-adapter.ts:383](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L383)

#### Inherited from

[`AiaoRxAdapterBase`](/api/rx/classes/AiaoRxAdapterBase.md).[`rx`](/api/rx/classes/AiaoRxAdapterBase.md#rx)

---

### supportsDeferredForeignKeys \{#supportsdeferredforeignkeys\}

```ts
readonly supportsDeferredForeignKeys: boolean = false;
```

Defined in: [rx/src/rx-adapter.ts:1004](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L1004)

能否在同一个请求里先把外键写空、再补写（[RemoteMergeOptions.deferredForeignKeys](/api/rx/interfaces/RemoteMergeOptions.md#deferredforeignkeys)，US-038）

#### Remarks

默认 `false`。不支持的适配器收不到延迟外键：外键成环、同一批里互相引用的行推不上去，同步插件让这个环以
`remote-unsupported` 失败，而不是把它们推上去撞外键、再按被拒把本地行对齐删掉。只有确实实现了补写的适配器
才声明 `true`，忽略第四个参数的实现不能声明。

## Methods

### backendId() \{#backendid\}

```ts
abstract backendId(): Promise<string>;
```

Defined in: [rx/src/rx-adapter.ts:1019](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L1019)

远端身份：远端库建立时生成、重建后改变的标识

#### Returns

`Promise`&lt;`string`&gt;

当前远端库的身份值；同一个远端库上反复调用必须返回同一个值

#### Remarks

拉取游标是远端 change id，只在同一个远端库里单调。远端重建或变更日志被清空重新计数之后，
旧客户端的游标会越过新库的全部 id，拉取静默拉空。同步插件把这个值和游标存在同一行
（`AiaoRxSync.remoteBackendId`），与远端交换数据之前先比对，对不上就停止同步。

远端重建与变更日志清空都必须换一个新值，不能拿连接地址、项目名这类重建后不变的东西代替。
不支持变更日志同步的适配器直接抛不支持错误，不要返回占位值。

---

### branchExists()? \{#branchexists\}

```ts
branchExists ? branchId : Promise<boolean>;
```

Defined in: [rx/src/rx-adapter.ts:1207](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L1207)

#### Parameters

| Parameter  | Type     |
| ---------- | -------- |
| `branchId` | `string` |

#### Returns

`Promise`&lt;`boolean`&gt;

---

### callerGrants()? \{#callergrants\}

```ts
callerGrants?(): Promise<readonly AiaoRxGrant[]>;
```

Defined in: [rx/src/rx-adapter.ts:1056](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L1056)

当前调用者在各作用域上的成员权限（US-029），可选能力

#### Returns

`Promise`&lt;readonly [`AiaoRxGrant`](/api/rx/interfaces/AiaoRxGrant.md)[]&gt;

调用者在每个作用域上的权限；没有任何权限时为空数组

#### Remarks

实现了它，这个远端就是授权快照（`rx.grants`）的来源：有实体声明了作用域（`access`）时，远端连接时、
同步每一轮进门时与 `rx.grants.refresh()` 都问它一次（之前先核对调用者身份），应用不能再自己设入。
没有实体声明作用域时一次都不问，没部署对应服务端函数的旧服务端照常可用。

授权必须来自服务端按当前会话的裁决（Supabase 读 `rx_caller_grants()`），不能取自令牌里的声明：
成员关系改了，下一次请求就该生效。读不到时抛错：服务端没部署对应函数这类配置错误让连接失败，
连不上远端（离线）时核心沿用上次的快照。

---

### callerIdentity() \{#calleridentity\}

```ts
callerIdentity(): Promise<AiaoRxIdentity>;
```

Defined in: [rx/src/rx-adapter.ts:1035](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L1035)

当前调用者的身份：这个适配器此刻是以谁的名义和远端说话

#### Returns

`Promise`&lt;[`AiaoRxIdentity`](/api/rx/interfaces/AiaoRxIdentity.md)&gt;

当前后端 scope 与当前调用者 subject；必须与应用声明的 `AiaoRxOptions.identity` 同口径

#### Throws

[AiaoRxError](/api/rx/classes/AiaoRxError.md) 适配器不报告调用者身份（基类的默认行为）

#### Remarks

声明了 `AiaoRxOptions.identity` 的实例，在每次与远端交换数据之前问它一次，对不上就停下。
因此要回答**此刻**的调用者而不是连接时的：会话令牌可能在两次请求之间换了主人。实现应当只读本地已有的会话状态，
不要为它单独发网络请求。

不是抽象方法：只有声明了身份的实例才会问它，不支持它的适配器照常使用；
声明了身份却问到不支持的适配器时，抛错而不是当作通过——无法核对就等于没有这道防线。

---

### fetchMetadata() \{#fetchmetadata\}

```ts
abstract fetchMetadata(entityName, query): Observable<QueryCacheEntityMetadata[]>;
```

Defined in: [rx/src/rx-adapter.ts:1180](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L1180)

获取实体元数据，用于新鲜度比较（QueryCache 专用）

只返回 `{ id, updatedAt }` 元数据，网络传输量比完整数据减少 90%+。
这是 QueryCache 同步策略的核心能力。

#### Parameters

| Parameter    | Type                                                              | Description |
| ------------ | ----------------------------------------------------------------- | ----------- |
| `entityName` | `string`                                                          | 实体名称    |
| `query`      | [`RuleGroup`](/api/rx/type-aliases/RuleGroup.md)&lt;`unknown`&gt; | 查询条件    |

#### Returns

`Observable`&lt;[`QueryCacheEntityMetadata`](/api/rx/interfaces/QueryCacheEntityMetadata.md)[]&gt;

`Observable<QueryCacheEntityMetadata[]>` - 实体 ID 和 updatedAt

#### Example

```typescript
adapter.fetchMetadata('Product', { where: { status: 'active' } }).subscribe(metadata => {
  // metadata: [{ id: 'p1', updatedAt: '2026-01-12T10:00:00Z' }, ...]
});
```

#### Remarks

实现必须满足以下两条契约，二者都是调用方**承重**的前提，不是建议（RV-001 / RV-002）：

**1. 恰好发射一次全量结果，然后 `complete`。**
分页实现要把所有页拼好再发一次，不能每页一发。原因是两个调用点的语义正好相反：

- `QueryCacheEngine`（`#syncQuery` / `#syncAndReadLocal`）用 `forkJoin` —— 只保留**最后一次**
  发射，且**不 complete 就永远不产出**。逐页发射会静默丢掉除末页以外的全部元数据，
  进而把它们误判成 orphan 并从本地缓存中驱逐。
- `query-cache-primary` 的 `#fetchMetadata` 用 `firstValueFrom` —— 只取**第一次**发射。
  逐页发射会让它只看到首页。

**2. 传输失败必须能被 `isNetworkError` 判 `true`，业务失败必须判 `false`。**
最省事也最可靠的做法是传输失败直接抛 `NetworkOfflineError`（`isNetworkError` 的第 1 条
判据就是 `instanceof`，不依赖任何字符串约定，命中即 `true`）。

抛**其他**错误类型时才要当心数字 `status` 属性：第 2 条判据是「带数字 `status` ⇒ 不是
网络错误」，会在第 3、4、5 条（`errno` / `name` / `TypeError` + 消息正则）之前把它判死。
也就是说传输失败挂 `status` 会被判成业务失败，而业务失败**应当**挂上 `status` ——
那正是 HTTP 适配器让 `HttpResponseError` 带状态码、让 `HttpDisconnectedError` 不带的原因。

分类错了不会报错，只会让 `find({ offlineFallback: true })` 在断网时不返回缓存而是抛异常；
反向错了（把 RLS 拒绝当成离线）则会让调用方拿到陈旧缓存而看不到真正的失败原因。

---

### findByIds() \{#findbyids\}

```ts
abstract findByIds<T>(entityName, ids): Observable<T[]>;
```

Defined in: [rx/src/rx-adapter.ts:1203](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L1203)

按 ID 列表批量获取完整数据（QueryCache 专用）

用于拉取过时或缺失的数据，避免 N+1 问题。

#### Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

#### Parameters

| Parameter    | Type       | Description            |
| ------------ | ---------- | ---------------------- |
| `entityName` | `string`   | 实体名称               |
| `ids`        | `string`[] | 需要获取的实体 ID 列表 |

#### Returns

`Observable`&lt;`T`[]&gt;

`Observable<T[]>` - 完整实体数据

#### Example

```typescript
adapter.findByIds('Product', ['p1', 'p2', 'p3']).subscribe(products => {
  // products: [{ id: 'p1', name: 'Product A', ... }, ...]
});
```

#### Remarks

与 AiaoRxAdapter.fetchMetadata 同契约：**恰好发射一次**（`ids` 分块查询要合并后再发，
调用方同样用 `forkJoin`）并 `complete`；传输失败要抛能被 `isNetworkError` 判 `true` 的错误。

---

### getChangeCount() \{#getchangecount\}

```ts
abstract getChangeCount(
   sinceId,
   repositoryFilter?,
   branchId?
): Promise<{
  count: number;
  latestChangeId: number;
}>;
```

Defined in: [rx/src/rx-adapter.ts:1091](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L1091)

获取远程变更数量（轻量级，不下载数据）

此方法只查询远程有多少新变更，不返回实际数据。
用于实现 checkRepositoryUpdates() 功能，节省带宽。

#### Parameters

| Parameter           | Type       | Description                         |
| ------------------- | ---------- | ----------------------------------- |
| `sinceId`           | `number`   | 起始 changeId（不包含该 ID）        |
| `repositoryFilter?` | `string`[] | 可选的实体过滤列表                  |
| `branchId?`         | `string`   | 可选的分支 ID（只计数该分支的变更） |

#### Returns

`Promise`&lt;\{
`count`: `number`;
`latestChangeId`: `number`;
\}&gt;

变更数量和最新 changeId

---

### getRepository() \{#getrepository\}

```ts
abstract getRepository<T, RT>(EntityType): RT;
```

Defined in: [rx/src/rx-adapter.ts:385](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L385)

#### Type Parameters

| Type Parameter                                                                                              | Default type                                                  |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| <a id="type-parameter-t-1"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md)            | -                                                             |
| <a id="type-parameter-rt"></a> `RT` _extends_ [`IRepository`](/api/rx/interfaces/IRepository.md)&lt;`T`&gt; | [`IRepository`](/api/rx/interfaces/IRepository.md)&lt;`T`&gt; |

#### Parameters

| Parameter    | Type |
| ------------ | ---- |
| `EntityType` | `T`  |

#### Returns

`RT`

#### Inherited from

[`AiaoRxAdapterBase`](/api/rx/classes/AiaoRxAdapterBase.md).[`getRepository`](/api/rx/classes/AiaoRxAdapterBase.md#getrepository)

---

### mergeChanges() \{#mergechanges\}

```ts
abstract mergeChanges(
   actions,
   branchId?,
   changes?,
   options?
): Promise<RemoteMergeResult>;
```

Defined in: [rx/src/rx-adapter.ts:1119](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L1119)

应用压缩后的变更到远程实体表

实现策略（Supabase）：

1. 将 actions (Map) 转换为 RemoteChange 记录
2. 在事务中：
   a) 写入远程 RemoteChange 表（用于其他客户端 pull）
   b) 直接操作远程实体表（INSERT/UPDATE/DELETE）

#### Parameters

| Parameter   | Type                                                                 | Description                                                                                                     |
| ----------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `actions`   | [`SwitchVersionActions`](/api/rx/interfaces/SwitchVersionActions.md) | 压缩后的变更操作集合（从本地 push 来的）                                                                        |
| `branchId?` | `string`                                                             | 分支 ID（用于在远程变更记录中设置 branchId）                                                                    |
| `changes?`  | [`IAiaoRxChange`](/api/rx/interfaces/IAiaoRxChange.md)[]             | 完整的原始变更记录（可选，用于保留完整的变更历史）                                                              |
| `options?`  | [`RemoteMergeOptions`](/api/rx/interfaces/RemoteMergeOptions.md)     | 可选项：先写空、再补写的外键（只发给声明了 [supportsDeferredForeignKeys](#supportsdeferredforeignkeys) 的实现） |

#### Returns

`Promise`&lt;[`RemoteMergeResult`](/api/rx/interfaces/RemoteMergeResult.md)&gt;

创建的远程 AiaoRxChange 的最大 ID（用于更新 lastPullRemoteChangeId）

#### Remarks

提供 `changes` 时，实现必须以客户端 ID 和本地 change ID 作为幂等键。相同批次重试时不得重复执行
实体副作用，并且必须为每个本地 change ID 返回首次提交得到的同一个远端 ID。

---

### pullBranches()? \{#pullbranches\}

```ts
pullBranches?(): Promise<RemoteBranchInfo[]>;
```

Defined in: [rx/src/rx-adapter.ts:1209](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L1209)

#### Returns

`Promise`&lt;[`RemoteBranchInfo`](/api/rx/interfaces/RemoteBranchInfo.md)[]&gt;

---

### pullChanges() \{#pullchanges\}

```ts
abstract pullChanges(
   sinceId,
   limit?,
   repositoryFilter?,
   filter?,
   branchId?
): Promise<RemoteChange[]>;
```

Defined in: [rx/src/rx-adapter.ts:1072](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L1072)

从远程拉取变更记录

#### Parameters

| Parameter           | Type                                             | Description                                      |
| ------------------- | ------------------------------------------------ | ------------------------------------------------ |
| `sinceId`           | `number`                                         | 拉取此 ID 之后的变更（不包含该 ID）              |
| `limit?`            | `number`                                         | 最大拉取数量                                     |
| `repositoryFilter?` | `string`[]                                       | 可选的实体过滤列表（用于 repository-level sync） |
| `filter?`           | [`RuleGroup`](/api/rx/type-aliases/RuleGroup.md) | 可选的行级过滤条件（用于 SyncType.Filter）       |
| `branchId?`         | `string`                                         | 可选的分支 ID（只拉取该分支的变更）              |

#### Returns

`Promise`&lt;[`RemoteChange`](/api/rx/interfaces/RemoteChange.md)[]&gt;

变更记录数组，按 id ASC 排序

#### Remarks

当提供 filter 参数时，会通过 JOIN 实体表并应用过滤条件，
只返回满足条件的实体对应的变更记录。

---

### pullChangesBatch()? \{#pullchangesbatch\}

```ts
pullChangesBatch?(
   requests,
   limit,
   branchIds?
): Promise<RemoteChange[]>;
```

Defined in: [rx/src/rx-adapter.ts:1137](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L1137)

批量拉取多个实体的变更记录（单次 HTTP 请求）

每个实体可以有不同的 sinceId（水位线），通过服务端 OR 过滤
实现单次请求获取所有实体的变更。

#### Parameters

| Parameter    | Type                                                           | Description                                        |
| ------------ | -------------------------------------------------------------- | -------------------------------------------------- |
| `requests`   | [`PullBatchRequest`](/api/rx/interfaces/PullBatchRequest.md)[] | 每个实体的拉取请求（namespace + 实体名 + sinceId） |
| `limit`      | `number`                                                       | 最大拉取数量                                       |
| `branchIds?` | `string`[]                                                     | 分支 ID 列表（支持包含祖先分支）                   |

#### Returns

`Promise`&lt;[`RemoteChange`](/api/rx/interfaces/RemoteChange.md)[]&gt;

变更记录数组，按 id ASC 排序

---

### pushBranches()? \{#pushbranches\}

```ts
pushBranches ? branches : (
  Promise<{
    skipped: string[];
    synced: number;
  }>
);
```

Defined in: [rx/src/rx-adapter.ts:1205](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L1205)

#### Parameters

| Parameter  | Type                                  |
| ---------- | ------------------------------------- |
| `branches` | `Record`&lt;`string`, `unknown`&gt;[] |

#### Returns

`Promise`&lt;\{
`skipped`: `string`[];
`synced`: `number`;
\}&gt;

---

### repository() \{#repository\}

```ts
protected repository<RT>(repositoryName, RepositoryClass): void;
```

Defined in: [rx/src/rx-adapter.ts:387](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L387)

#### Type Parameters

| Type Parameter                                                                                                                                                             |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| <a id="type-parameter-rt-1"></a> `RT` _extends_ [`RepositoryInstance`](/api/rx/interfaces/RepositoryInstance.md)&lt;[`EntityType`](/api/rx/type-aliases/EntityType.md)&gt; |

#### Parameters

| Parameter         | Type                                                                                                                          |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `repositoryName`  | `string`                                                                                                                      |
| `RepositoryClass` | [`AdapterRepositoryConstructor`](/api/rx/type-aliases/AdapterRepositoryConstructor.md)&lt;`AiaoRxAdapterRemoteBase`, `RT`&gt; |

#### Returns

`void`

#### Inherited from

[`AiaoRxAdapterBase`](/api/rx/classes/AiaoRxAdapterBase.md).[`repository`](/api/rx/classes/AiaoRxAdapterBase.md#repository)
