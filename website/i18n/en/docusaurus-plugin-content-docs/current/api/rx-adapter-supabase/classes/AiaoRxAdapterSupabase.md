# AiaoRxAdapterSupabase

Defined in: [rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts:169](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts#L169)

Supabase 适配器

## Remarks

按参考 SQL 的生产权限部署后，分区日志按调用者的 caller buckets 做读取隔离：anon 默认只读 `public`，
authenticated 只读已授权区。通用日志拉取、推送、分支登记与实时通知仍只对已登录身份开放。
传入应用里已经登录的客户端，或使用带 JWT 的 `accessToken` 回调。只给 `supabaseUrl` + `supabaseKey`
时适配器自建一个没有会话的客户端，只适合公开区只读 RPC 或直读业务表。

实例里没有实体经它同步（实体全部只存本地，共享数据由应用自己的服务端命令改变）时，适配器只接身份与授权（US-238）：
连接时不做 RLS 自检、不订阅变更频道、不问分区，服务端只需部署授权函数 `rx_caller_grants()`；
日志同步的方法（`backendId()`、`syncIdentity()`、日志的拉取与推送、分区的读取、分支的推送与拉取）报 [SupabaseConfigError](/api/rx-adapter-supabase/classes/SupabaseConfigError.md)；
`branchExists()` 不发请求、答 `false`：这样的实例从不把分支登记到远端，history 插件在本地建分支之前的远端预检照常放行。
经它同步的实体指生效配置带远端、同步类型会从远端拉取的业务实体：`Full`、`Filter`、`QueryCache` 与只读远程。

## Example

```typescript
const supabase = createClient('https://xxx.supabase.co', 'your-anon-key');
// …应用在这里完成登录，supabase 带上了用户会话

rx.adapter('supabase', db => new AiaoRxAdapterSupabase(db, { client: supabase }));
```

## Extends

- [`AiaoRxAdapterRemoteBase`](/api/rx/classes/AiaoRxAdapterRemoteBase.md)

## Implements

- [`IAiaoRxAdapter`](/api/rx/interfaces/IAiaoRxAdapter.md)

## Constructors

### Constructor

```ts
new AiaoRxAdapterSupabase(rx, options): AiaoRxAdapterSupabase;
```

Defined in: [rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts:213](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts#L213)

#### Parameters

| Parameter | Type                                                                                      |
| --------- | ----------------------------------------------------------------------------------------- |
| `rx`      | [`AiaoRx`](/api/rx/classes/AiaoRx.md)                                                     |
| `options` | [`SupabaseAdapterOptions`](/api/rx-adapter-supabase/interfaces/SupabaseAdapterOptions.md) |

#### Returns

`AiaoRxAdapterSupabase`

#### Overrides

[`AiaoRxAdapterRemoteBase`](/api/rx/classes/AiaoRxAdapterRemoteBase.md).[`constructor`](/api/rx/classes/AiaoRxAdapterRemoteBase.md#constructor)

## Properties

### name \{#name\}

```ts
readonly name: "supabase" = ADAPTER_NAME;
```

Defined in: [rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts:199](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts#L199)

适配器名，与 `AiaoRx.adapter()` 登记时用的键同值；错误消息与 `getAdapter()` 都按它认人

#### Implementation of

[`IAiaoRxAdapter`](/api/rx/interfaces/IAiaoRxAdapter.md).[`name`](/api/rx/interfaces/IAiaoRxAdapter.md#name)

---

### options \{#options\}

```ts
readonly options: SupabaseAdapterOptions;
```

Defined in: [rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts:215](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts#L215)

---

### repository\_cache \{#repository_cache\}

```ts
protected readonly repository_cache: Map<EntityType, RepositoryInstance<EntityType>>;
```

Defined in: packages/rx/dist/rx-adapter.d.ts:351

#### Inherited from

[`AiaoRxAdapterRemoteBase`](/api/rx/classes/AiaoRxAdapterRemoteBase.md).[`repository_cache`](/api/rx/classes/AiaoRxAdapterRemoteBase.md#repository_cache)

---

### repository\_map \{#repository_map\}

```ts
protected readonly repository_map: Map<string, AdapterRepositoryConstructor<AiaoRxAdapterSupabase, RepositoryInstance<EntityType>>>;
```

Defined in: packages/rx/dist/rx-adapter.d.ts:350

#### Inherited from

[`AiaoRxAdapterRemoteBase`](/api/rx/classes/AiaoRxAdapterRemoteBase.md).[`repository_map`](/api/rx/classes/AiaoRxAdapterRemoteBase.md#repository_map)

---

### rx \{#rx\}

```ts
readonly rx: AiaoRx;
```

Defined in: packages/rx/dist/rx-adapter.d.ts:349

#### Inherited from

[`AiaoRxAdapterRemoteBase`](/api/rx/classes/AiaoRxAdapterRemoteBase.md).[`rx`](/api/rx/classes/AiaoRxAdapterRemoteBase.md#rx)

---

### supportsDeferredForeignKeys \{#supportsdeferredforeignkeys\}

```ts
readonly supportsDeferredForeignKeys: true = true;
```

Defined in: [rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts:207](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts#L207)

`rx_mutations` 能先把外键写空、再补写（`p_deferred_columns`，US-038）

#### Remarks

服务端要升级到带第七个参数的 `rx_mutations`；没升级时需要补写的批次报 [SupabaseConfigError](/api/rx-adapter-supabase/classes/SupabaseConfigError.md)，
不需要补写的推送照常可用。

#### Overrides

[`AiaoRxAdapterRemoteBase`](/api/rx/classes/AiaoRxAdapterRemoteBase.md).[`supportsDeferredForeignKeys`](/api/rx/classes/AiaoRxAdapterRemoteBase.md#supportsdeferredforeignkeys)

## Accessors

### client \{#client\}

#### Get Signature

```ts
get client(): SupabaseClient;
```

Defined in: [rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts:209](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts#L209)

##### Returns

`SupabaseClient`

## Methods

### backendId() \{#backendid\}

```ts
backendId(): Promise<string>;
```

Defined in: [rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts:297](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts#L297)

远端身份：`rx_backend` 单行表里的 id

#### Returns

`Promise`&lt;`string`&gt;

远端库的身份值；库重建或 `TRUNCATE rx_change` 后换新值

#### Throws

远端没有身份行（参考 SQL 未执行，或那一行被删）

#### Remarks

不缓存：远端可能在连接期间被重建，同步插件每次与远端交换数据之前都要读到当前值。

#### Overrides

[`AiaoRxAdapterRemoteBase`](/api/rx/classes/AiaoRxAdapterRemoteBase.md).[`backendId`](/api/rx/classes/AiaoRxAdapterRemoteBase.md#backendid)

---

### branchExists() \{#branchexists\}

```ts
branchExists(branchId): Promise<boolean>;
```

Defined in: [rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts:1153](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts#L1153)

远端有没有这条分支：history 插件在本地建分支之前的预检（远端已有同名分支就拒绝）

#### Parameters

| Parameter  | Type     | Description   |
| ---------- | -------- | ------------- |
| `branchId` | `string` | 要建的分支 id |

#### Returns

`Promise`&lt;`boolean`&gt;

远端的分支表里有没有它

#### Throws

`NetworkOfflineError` 连不上远端

#### Remarks

实例里没有实体经这个远端同步（US-238）时不发请求、答 `false`：这样的实例从不把分支登记到远端
（[AiaoRxAdapterSupabase.pushBranches](#pushbranches) 与 [AiaoRxAdapterSupabase.pullBranches](#pullbranches) 报配置错误），
本地建的分支谈不上与远端同名，服务端也可以根本没有分支表。只接身份与授权的实例照样建分支（例如装了 working-tree 的团队库）。

#### Overrides

[`AiaoRxAdapterRemoteBase`](/api/rx/classes/AiaoRxAdapterRemoteBase.md).[`branchExists`](/api/rx/classes/AiaoRxAdapterRemoteBase.md#branchexists)

---

### callerGrants() \{#callergrants\}

```ts
callerGrants(): Promise<readonly AiaoRxGrant[]>;
```

Defined in: [rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts:590](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts#L590)

当前调用者在各作用域上的成员权限（US-029）

#### Returns

`Promise`&lt;readonly [`AiaoRxGrant`](/api/rx/interfaces/AiaoRxGrant.md)[]&gt;

`rx_caller_grants()` 的结果，每行映射成 `{ scope, permissions }`；平台默认是登录用户自己的
`user:<id>` 区 `read + edit`，anon 一行都没有，应用经覆盖加上租户成员权限

#### Throws

服务端没有部署 `rx_caller_grants()`（PostgREST 回 `PGRST202`）

#### Throws

远端拒绝，或返回的不是 `{ scope, permissions }` 数组

#### Throws

`NetworkOfflineError` 连不上远端

#### Remarks

授权由服务端按当前会话裁决，成员表改了下一次请求就生效，不取自令牌里的声明。核心只在有实体声明了作用域时问它：
远端连接时、同步每一轮进门时与 `rx.grants.refresh()`。写策略与这里读的是同一份授权（`rx_caller_scopes`），
本机按它判定的结果与 RLS 对得上。

#### Overrides

[`AiaoRxAdapterRemoteBase`](/api/rx/classes/AiaoRxAdapterRemoteBase.md).[`callerGrants`](/api/rx/classes/AiaoRxAdapterRemoteBase.md#callergrants)

---

### callerIdentity() \{#calleridentity\}

```ts
callerIdentity(): Promise<AiaoRxIdentity>;
```

Defined in: [rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts:323](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts#L323)

当前调用者的身份（US-035）

#### Returns

`Promise`&lt;[`AiaoRxIdentity`](/api/rx/interfaces/AiaoRxIdentity.md)&gt;

当前 Supabase project scope 与会话令牌的 subject

#### Throws

令牌声称是已登录角色却没有 `sub`

#### Remarks

取的是**此刻**随请求发出的令牌，每次回答之前先 `realtime.setAuth()` 让客户端刷新它，不缓存：
会话可能在两次请求之间换了主人。不读 `client.auth`：客户端配了 `accessToken` 选项时，
supabase-js 对 `client.auth` 的任何访问都抛错；而 Realtime 持有的就是 PostgREST 请求带的那个令牌。
取令牌与每个 PostgREST 请求走同一条路径（`accessToken` 回调或 `auth.getSession()`），不为身份另发请求：
令牌临期时的刷新由 auth-js 去重，本来就会发生在紧接着的那个请求上。

令牌换了主人而 Realtime 还按旧身份订阅着时，顺带重建频道：`accessToken` 模式没有 auth 事件可听，
私有频道又是在加入时按身份授权的。

#### Overrides

[`AiaoRxAdapterRemoteBase`](/api/rx/classes/AiaoRxAdapterRemoteBase.md).[`callerIdentity`](/api/rx/classes/AiaoRxAdapterRemoteBase.md#calleridentity)

---

### connect() \{#connect\}

```ts
connect(): Promise<IAiaoRxAdapter>;
```

Defined in: [rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts:241](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts#L241)

建立连接并把系统表补到当前水位。

#### Returns

`Promise`&lt;[`IAiaoRxAdapter`](/api/rx/interfaces/IAiaoRxAdapter.md)&gt;

自身，便于链式使用

#### Remarks

建表与系统迁移都在这里发生（见 `isCurrentAiaoRxSystemVersion`），因此它可能很慢，
也可能因为库比本进程新而抛 `UnsupportedAiaoRxSystemVersionError`。

#### Implementation of

[`IAiaoRxAdapter`](/api/rx/interfaces/IAiaoRxAdapter.md).[`connect`](/api/rx/interfaces/IAiaoRxAdapter.md#connect)

---

### countPendingChanges() \{#countpendingchanges\}

```ts
countPendingChanges(probes, branchIds): Promise<number[]>;
```

Defined in: [rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts:715](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts#L715)

一次数清多个待拉数探针（US-236）

#### Parameters

| Parameter   | Type                                                                                                         | Description                                                 |
| ----------- | ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| `probes`    | readonly [`SupabasePendingChangeProbe`](/api/rx-adapter-supabase/interfaces/SupabasePendingChangeProbe.md)[] | 探针：实体（分区实体细到一个区）、游标与本库推上去的远端 id |
| `branchIds` | readonly `string`[]                                                                                          | 只数这些分支，与拉取同口径                                  |

#### Returns

`Promise`&lt;`number`[]&gt;

与 `probes` 同序的条数；`probes` 为空时不发请求

#### Throws

远端返回的不是与探针等长的非负安全整数数组

#### Remarks

以调用者身份数（`rx_pending_change_counts` 是 `SECURITY INVOKER`）：`rx_change` 的 RLS 只放行调用者可读的分区
与 authenticated 的未分区日志，分区此刻已被撤销时数出 0，与 [AiaoRxAdapterSupabase.getBucketChangeCount](#getbucketchangecount) 同口径。
本库推上去的远端 id 随请求体发出，不受请求地址长度的限制，不用分批。旧服务端没有这个函数时同
[AiaoRxAdapterSupabase.getEntitySyncInfos](#getentitysyncinfos)，报 `PGRST202`。

---

### disconnect() \{#disconnect\}

```ts
disconnect(): Promise<void>;
```

Defined in: [rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts:263](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts#L263)

断开连接并释放底层句柄。

#### Returns

`Promise`&lt;`void`&gt;

#### Remarks

与 `AiaoRx.destroy()` 不同，断开是**可逆**的：同一个适配器实例之后还能再 `connect()`。
实现须幂等——未连接时调用是空操作而不是抛错。

#### Implementation of

[`IAiaoRxAdapter`](/api/rx/interfaces/IAiaoRxAdapter.md).[`disconnect`](/api/rx/interfaces/IAiaoRxAdapter.md#disconnect)

---

### fetchMetadata() \{#fetchmetadata\}

```ts
fetchMetadata(entityName, queryFilter): Observable<QueryCacheEntityMetadata[]>;
```

Defined in: [rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts:1208](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts#L1208)

获取实体元数据，用于新鲜度比较（QueryCache 专用）

只返回 `{ id, updatedAt }` 元数据，网络传输量比完整数据减少 90%+。

#### Parameters

| Parameter     | Type                                                              | Description |
| ------------- | ----------------------------------------------------------------- | ----------- |
| `entityName`  | `string`                                                          | 实体名称    |
| `queryFilter` | [`RuleGroup`](/api/rx/type-aliases/RuleGroup.md)&lt;`unknown`&gt; | -           |

#### Returns

`Observable`&lt;[`QueryCacheEntityMetadata`](/api/rx/interfaces/QueryCacheEntityMetadata.md)[]&gt;

`Observable<QueryCacheEntityMetadata[]>`

#### Example

```typescript
adapter
  .fetchMetadata('Product', { combinator: 'and', rules: [{ field: 'status', operator: 'eq', value: 'active' }] })
  .subscribe(metadata => console.log(metadata));
```

#### Overrides

[`AiaoRxAdapterRemoteBase`](/api/rx/classes/AiaoRxAdapterRemoteBase.md).[`fetchMetadata`](/api/rx/classes/AiaoRxAdapterRemoteBase.md#fetchmetadata)

---

### findByIds() \{#findbyids\}

```ts
findByIds<T>(entityName, ids): Observable<T[]>;
```

Defined in: [rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts:1254](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts#L1254)

按 ID 列表批量获取完整数据（QueryCache 专用）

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

`Observable<T[]>`

#### Overrides

[`AiaoRxAdapterRemoteBase`](/api/rx/classes/AiaoRxAdapterRemoteBase.md).[`findByIds`](/api/rx/classes/AiaoRxAdapterRemoteBase.md#findbyids)

---

### getBucketChangeCount() \{#getbucketchangecount\}

```ts
getBucketChangeCount(
   namespace,
   entity,
   bucket,
   afterId,
   branchIds,
   ids?
): Promise<number>;
```

Defined in: [rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts:793](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts#L793)

分区在游标之后的日志条数（US-233）

#### Parameters

| Parameter   | Type                | Description                                            |
| ----------- | ------------------- | ------------------------------------------------------ |
| `namespace` | `string`            | 实体命名空间                                           |
| `entity`    | `string`            | 实体名                                                 |
| `bucket`    | `string`            | 调用者可读的分区                                       |
| `afterId`   | `number`            | 游标：只数 id 大于它的日志                             |
| `branchIds` | readonly `string`[] | 只算这些分支，与拉取同口径                             |
| `ids?`      | readonly `number`[] | 给了就只数这些 id（同步插件按批传，每批不超过 100 个） |

#### Returns

`Promise`&lt;`number`&gt;

条数

#### Throws

[SupabaseDataError](/api/rx-adapter-supabase/classes/SupabaseDataError.md) 查询失败，或应答里没有条数时

#### Remarks

直接数 `rx_change`：表上的 `rx_change_read_by_bucket` 策略只放行调用者可读分区的行，
分区此刻已被撤销时数出来是 0，不需要另开 RPC。不求值实体同步规则，与快照点同口径。
不按 `clientId` 排除自己推的：它每次启动都换，刷新之后认不出上一次会话推的；
同步插件拿本地记下的远端 id 按 `ids` 再数一次，两次相减。

---

### getBucketSnapshotPoint() \{#getbucketsnapshotpoint\}

```ts
getBucketSnapshotPoint(
   namespace,
   entity,
   bucket,
   branchIds?
): Promise<number>;
```

Defined in: [rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts:755](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts#L755)

分区日志的水位：某个 bucket 在给定分支上的最大日志 id（US-033）

#### Parameters

| Parameter    | Type                | Description                                              |
| ------------ | ------------------- | -------------------------------------------------------- |
| `namespace`  | `string`            | 实体命名空间                                             |
| `entity`     | `string`            | 实体名                                                   |
| `bucket`     | `string`            | 调用者可读的分区                                         |
| `branchIds?` | readonly `string`[] | 只算这些分支（通常是当前分支及其祖先）；不传时算全部分支 |

#### Returns

`Promise`&lt;`number`&gt;

最大日志 id，没有日志时为 0

#### Throws

分区不属于调用者（`42501`），或返回值不是非负安全整数的 JSON 数字

#### Remarks

拉取只拉给定分支的日志，水位必须同口径：把别的分支算进来，游标就永远追不上它。

参考 SQL 声明 `RETURNS integer`，PostgREST 一定交回 JSON 数字，所以只收数字，不先转成数字再校验：
`Number(null)` 与 `Number('')` 都是 0，空应答会被当成水位 0，把「远端有变更」显示成「已同步」。

---

### getCallerBuckets() \{#getcallerbuckets\}

```ts
getCallerBuckets(): Promise<string[]>;
```

Defined in: [rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts:565](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts#L565)

当前调用者可读的分区（US-033）

#### Returns

`Promise`&lt;`string`[]&gt;

`rx_caller_buckets()` 的结果：anon 默认 `['public']`，登录用户默认再加 `user:<id>`，应用可扩展租户区

#### Throws

远端返回的不是非空字符串数组

#### Remarks

变更通知的频道按分区订阅，分区却会在会话中途变（管理员把成员加进或移出租户）。已在订阅时，
读到的分区与订阅时的集合（不计顺序与重复）对不上，就排进实时队列按新分区重建频道：新分区的提示
不必等断线重连，被撤销分区的频道也随之退订。同步插件每次分区拉取与待拉数统计都会调用本方法，
成员变动在下一次同步里就被跟上。

重建是排队后台进行的，不改变本方法的返回值，也不会让它失败；查询失败或应答形状不对时照常抛出，频道保持原样。
没有订阅（未登录、尚未 `connect()`、已 `disconnect()`）时不动：订阅只由 `connect()` 发起。

---

### getChangeCount() \{#getchangecount\}

```ts
getChangeCount(
   sinceId,
   repositoryFilter?,
   branchId?
): Promise<{
  count: number;
  latestChangeId: number;
}>;
```

Defined in: [rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts:942](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts#L942)

获取远程变更数量（轻量级，不下载数据）(T042, US2)

此方法只查询远程有多少新变更，不返回实际数据。
用于实现 checkRepositoryUpdates() 功能，节省带宽。
只数未分区日志，与 [AiaoRxAdapterSupabase.pullChanges](#pullchanges) 同口径；分区日志的水位见 [AiaoRxAdapterSupabase.getBucketSnapshotPoint](#getbucketsnapshotpoint)。

#### Parameters

| Parameter           | Type       | Description                  |
| ------------------- | ---------- | ---------------------------- |
| `sinceId`           | `number`   | 起始 changeId（不包含该 ID） |
| `repositoryFilter?` | `string`[] | 可选的实体过滤列表           |
| `branchId?`         | `string`   | -                            |

#### Returns

`Promise`&lt;\{
`count`: `number`;
`latestChangeId`: `number`;
\}&gt;

变更数量和最新 changeId

#### Example

```typescript
// 查询 Todo 实体的新变更数量
const { count, latestChangeId } = await adapter.getChangeCount(100, ['Todo']);
console.log(`有 ${count} 条新变更，最新 ID: ${latestChangeId}`);
```

#### Overrides

[`AiaoRxAdapterRemoteBase`](/api/rx/classes/AiaoRxAdapterRemoteBase.md).[`getChangeCount`](/api/rx/classes/AiaoRxAdapterRemoteBase.md#getchangecount)

---

### getEntityHistory() \{#getentityhistory\}

```ts
getEntityHistory<T>(
   EntityType,
   entityId,
   options?
): Promise<SupabaseEntityHistoryItem[]>;
```

Defined in: [rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts:628](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts#L628)

读一行的远端变更历史（US-229）

#### Type Parameters

| Type Parameter                                                                                   |
| ------------------------------------------------------------------------------------------------ |
| <a id="type-parameter-t-1"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

#### Parameters

| Parameter    | Type                                                                                                  | Description                                                              |
| ------------ | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `EntityType` | `T`                                                                                                   | 实体类                                                                   |
| `entityId`   | `string` \| `number`                                                                                  | 行 id                                                                    |
| `options?`   | [`SupabaseEntityHistoryOptions`](/api/rx-adapter-supabase/interfaces/SupabaseEntityHistoryOptions.md) | 分页：`afterId` 传上一页最后一条的 `id`，`limit` 一页最多几条（1～1000） |

#### Returns

`Promise`&lt;[`SupabaseEntityHistoryItem`](/api/rx-adapter-supabase/interfaces/SupabaseEntityHistoryItem.md)[]&gt;

调用者当前能编辑的那些历史，按写入顺序；正文只含调用者有列权限的列

#### Throws

远端拒绝（没有部署读取 RPC，或调用者没有执行权：anon 一律没有）或返回的形状不对

#### Remarks

历史与同步日志分开存放：同步日志按区开放读取、分区日志不带正文；历史记每次生效的业务写入的完整前后快照、
操作者与来源，只经服务端的 `rx_entity_history` 读取。能不能看由服务端的 `rx_caller_can_edit` 按每条历史
记录时的行判定：一行换了租户之后，改动前的历史只对旧租户的成员可见；行删掉之后，它的历史照样按删除前的行开放。
修改的前像另判一次：换租户那一条记在新租户，调用者不能编辑改动前的行时 `beforeData` 与 `inversePatch` 为 `null`。

#### Example

```ts
const adapter = (await rx.getAdapter('supabase')) as AiaoRxAdapterSupabase;
const history = await adapter.getEntityHistory(CatalogItem, item.id);
for (const entry of history) console.log(entry.createdAt, entry.actor, entry.patch);
```

---

### getEntitySyncInfo() \{#getentitysyncinfo\}

```ts
getEntitySyncInfo(namespace, entity): Promise<SupabaseEntitySyncInfo>;
```

Defined in: [rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts:656](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts#L656)

实体在远端的登记信息（US-033）

#### Parameters

| Parameter   | Type     | Description                         |
| ----------- | -------- | ----------------------------------- |
| `namespace` | `string` | 实体命名空间（即业务表所在 schema） |
| `entity`    | `string` | 实体名                              |

#### Returns

`Promise`&lt;[`SupabaseEntitySyncInfo`](/api/rx-adapter-supabase/interfaces/SupabaseEntitySyncInfo.md)&gt;

业务表名与是否按 `rx_bucket` 分区；没登记过的实体 `bucketed` 为 `false`

#### Throws

远端返回的形状不对

---

### getEntitySyncInfos() \{#getentitysyncinfos\}

```ts
getEntitySyncInfos(entities): Promise<SupabaseEntitySyncInfo[]>;
```

Defined in: [rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts:683](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts#L683)

一次问齐多个实体的登记信息（US-236）

#### Parameters

| Parameter  | Type                | Description |
| ---------- | ------------------- | ----------- |
| `entities` | readonly `object`[] | 要问的实体  |

#### Returns

`Promise`&lt;[`SupabaseEntitySyncInfo`](/api/rx-adapter-supabase/interfaces/SupabaseEntitySyncInfo.md)[]&gt;

与 `entities` 同序，每一项同 [AiaoRxAdapterSupabase.getEntitySyncInfo](#getentitysyncinfo)；`entities` 为空时不发请求

#### Throws

远端返回的形状不对，或项数、顺序与请求对不上

#### Remarks

同步状态统计与拉取每一轮问一次，不再逐个实体打 `rx_entity_sync_info`。按下标交回答案，所以逐项核对实体：
错位会把别的实体的分区标记安到这个实体头上，分区实体被当成不分区，拉取只读未分区日志、静默拉空。

服务端要部署了 `rx_entity_sync_infos`（参考 SQL 的 `02-rx-sync-functions.sql`），旧服务端报 PostgREST 的 `PGRST202`：
与按区函数同一个升级顺序，先升级 SQL，再升级客户端。

---

### getRepository() \{#getrepository\}

```ts
getRepository<T, RT>(EntityType): RT;
```

Defined in: [rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts:407](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts#L407)

取该实体在**本适配器**上的仓储实例。

#### Type Parameters

| Type Parameter                                                                                              | Default type                                                  |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| <a id="type-parameter-t-2"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md)            | -                                                             |
| <a id="type-parameter-rt"></a> `RT` _extends_ [`IRepository`](/api/rx/interfaces/IRepository.md)&lt;`T`&gt; | [`IRepository`](/api/rx/interfaces/IRepository.md)&lt;`T`&gt; |

#### Parameters

| Parameter    | Type |
| ------------ | ---- |
| `EntityType` | `T`  |

#### Returns

`RT`

#### Remarks

返回的是适配器轴的仓储（见 [AdapterRepositoryConstructor](/api/rx/type-aliases/AdapterRepositoryConstructor.md)），
与用户通常拿到的门面仓储 `AiaoRx.getRepository()` 不是同一个对象。

#### Implementation of

[`IAiaoRxAdapter`](/api/rx/interfaces/IAiaoRxAdapter.md).[`getRepository`](/api/rx/interfaces/IAiaoRxAdapter.md#getrepository)

#### Overrides

[`AiaoRxAdapterRemoteBase`](/api/rx/classes/AiaoRxAdapterRemoteBase.md).[`getRepository`](/api/rx/classes/AiaoRxAdapterRemoteBase.md#getrepository)

---

### isTableExisted() \{#istableexisted\}

```ts
isTableExisted(EntityType): Promise<boolean>;
```

Defined in: [rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts:428](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts#L428)

该实体对应的表在库里是否已存在。

#### Parameters

| Parameter    | Type                                               |
| ------------ | -------------------------------------------------- |
| `EntityType` | [`EntityType`](/api/rx/type-aliases/EntityType.md) |

#### Returns

`Promise`&lt;`boolean`&gt;

#### Remarks

问的是**物理表**，不是元数据里有没有登记这个实体。

#### Implementation of

[`IAiaoRxAdapter`](/api/rx/interfaces/IAiaoRxAdapter.md).[`isTableExisted`](/api/rx/interfaces/IAiaoRxAdapter.md#istableexisted)

---

### mergeChanges() \{#mergechanges\}

```ts
mergeChanges(
   actions,
   branchId?,
   changes?,
   options?
): Promise<RemoteMergeResult>;
```

Defined in: [rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts:995](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts#L995)

应用压缩后的变更到远程（事务）

通过 rx_mutations RPC 在单个事务中：

1. 写入 AiaoRxChange 表（用于其他客户端 pull）
2. 应用 actions 到实体表（INSERT/UPDATE/DELETE）
3. 自动跳过同步触发器（p_skip_sync=true）

#### Parameters

| Parameter   | Type                                                                 | Description                                                                             |
| ----------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `actions`   | [`SwitchVersionActions`](/api/rx/interfaces/SwitchVersionActions.md) | 压缩后的变更操作集合                                                                    |
| `branchId?` | `string`                                                             | 分支 ID                                                                                 |
| `changes?`  | [`IAiaoRxChange`](/api/rx/interfaces/IAiaoRxChange.md)[]             | 完整的原始变更记录（可选，用于保留完整历史）                                            |
| `options?`  | [`RemoteMergeOptions`](/api/rx/interfaces/RemoteMergeOptions.md)     | 外键成环时先写空、再补写的外键（US-038），换成 `p_deferred_columns` 发给 `rx_mutations` |

#### Returns

`Promise`&lt;[`RemoteMergeResult`](/api/rx/interfaces/RemoteMergeResult.md)&gt;

#### Throws

带了延迟外键、服务端的 `rx_mutations` 却还没有 `p_deferred_columns`（PGRST202）

#### Remarks

载荷一律以 `id` 键定位行，不读实体主键的 columnName：同步协议的两端（变更日志触发器记 `NEW.id`、
`rx_mutations` 按 `id` 判冲突）都绑定业务表的 `id` 列，只在本地改了主键列名的同步实体照常推送。

延迟外键只在推 main 分支、且确有要补写的列时才带：非 main 推送只写日志、不写业务表；
不带时请求与从前逐字相同，没升级的服务端照常可用。列名即载荷里的键（属性名），与其他列同一口径。

#### Overrides

[`AiaoRxAdapterRemoteBase`](/api/rx/classes/AiaoRxAdapterRemoteBase.md).[`mergeChanges`](/api/rx/classes/AiaoRxAdapterRemoteBase.md#mergechanges)

---

### mutations() \{#mutations\}

```ts
mutations<T>(options): Promise<InstanceType<T>[]>;
```

Defined in: [rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts:366](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts#L366)

批量修改实体（事务）

通过 PostgreSQL RPC 调用 `rx_mutations` 存储过程，
在单个数据库事务中执行所有操作，确保原子性。

#### Type Parameters

| Type Parameter                                                                                   |
| ------------------------------------------------------------------------------------------------ |
| <a id="type-parameter-t-3"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

#### Parameters

| Parameter | Type                                                                        |
| --------- | --------------------------------------------------------------------------- |
| `options` | [`AiaoRxMutationsMap`](/api/rx/interfaces/AiaoRxMutationsMap.md)&lt;`T`&gt; |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;[]&gt;

新增和修改的服务器最终行，以及删除的原实体

#### Throws

批内有实体的主键 `id` 映射到了别的物理列，RPC 不会发出

#### Throws

修改被拒绝时为 `42501`，目标行不存在时为 `RX001`；整批回滚

#### Implementation of

[`IAiaoRxAdapter`](/api/rx/interfaces/IAiaoRxAdapter.md).[`mutations`](/api/rx/interfaces/IAiaoRxAdapter.md#mutations)

---

### pullBranches() \{#pullbranches\}

```ts
pullBranches(): Promise<RemoteBranchInfo[]>;
```

Defined in: [rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts:1165](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts#L1165)

#### Returns

`Promise`&lt;[`RemoteBranchInfo`](/api/rx/interfaces/RemoteBranchInfo.md)[]&gt;

#### Overrides

[`AiaoRxAdapterRemoteBase`](/api/rx/classes/AiaoRxAdapterRemoteBase.md).[`pullBranches`](/api/rx/classes/AiaoRxAdapterRemoteBase.md#pullbranches)

---

### pullBucketChanges() \{#pullbucketchanges\}

```ts
pullBucketChanges(
   sinceId,
   limit,
   namespace,
   entity,
   bucket,
   filter?,
   branchId?
): Promise<RemoteChange[]>;
```

Defined in: [rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts:870](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts#L870)

拉某个分区在游标之后的增量日志（US-033）

#### Parameters

| Parameter   | Type                                                              | Description                              |
| ----------- | ----------------------------------------------------------------- | ---------------------------------------- |
| `sinceId`   | `number`                                                          | 游标：只返回 id 大于它的日志             |
| `limit`     | `number`                                                          | 最多返回条数                             |
| `namespace` | `string`                                                          | 实体命名空间                             |
| `entity`    | `string`                                                          | 实体名                                   |
| `bucket`    | `string`                                                          | 调用者可读的分区                         |
| `filter?`   | [`RuleGroup`](/api/rx/type-aliases/RuleGroup.md)&lt;`unknown`&gt; | 实体同步规则；不再匹配的行以 DELETE 返回 |
| `branchId?` | `string`                                                          | 只拉这个分支；不传时不按分支过滤         |

#### Returns

`Promise`&lt;[`RemoteChange`](/api/rx/interfaces/RemoteChange.md)[]&gt;

按 id 升序的日志；正文按调用者身份从业务表当前行重新派生，行已不在或不可见时为 DELETE

#### Throws

分区不属于调用者、实体未分区或返回值不是数组

---

### pullBucketSnapshot() \{#pullbucketsnapshot\}

```ts
pullBucketSnapshot(
   namespace,
   entity,
   bucket,
   filter,
   afterId,
   limit
): Promise<Record<string, unknown>[]>;
```

Defined in: [rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts:831](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts#L831)

按分区从业务表读一页快照（US-033）

#### Parameters

| Parameter   | Type                                                                                | Description                                              |
| ----------- | ----------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `namespace` | `string`                                                                            | 实体命名空间                                             |
| `entity`    | `string`                                                                            | 实体名                                                   |
| `bucket`    | `string`                                                                            | 调用者可读的分区                                         |
| `filter`    | \| [`RuleGroup`](/api/rx/type-aliases/RuleGroup.md)&lt;`unknown`&gt; \| `undefined` | 实体同步规则，只能在分区内缩小范围                       |
| `afterId`   | `string` \| `null`                                                                  | 上一页最后一行的 id（`String(row.id)`）；第一页传 `null` |
| `limit`     | `number`                                                                            | 每页行数                                                 |

#### Returns

`Promise`&lt;`Record`&lt;`string`, `unknown`&gt;[]&gt;

按 id 升序、以调用者身份在业务表 RLS 下读到的行

#### Throws

分区不属于调用者、实体未分区或返回值不是对象数组

#### Remarks

按 id 接着上一页读（keyset），不用 OFFSET：翻页之间有人删行时，OFFSET 会把边界上的幸存行挤掉。

---

### pullChanges() \{#pullchanges\}

```ts
pullChanges(
   sinceId,
   limit?,
   repositoryFilter?,
   filter?,
   branchId?
): Promise<RemoteChange[]>;
```

Defined in: [rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts:471](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts#L471)

从远程拉取变更记录

#### Parameters

| Parameter           | Type                                                              | Default value | Description                                      |
| ------------------- | ----------------------------------------------------------------- | ------------- | ------------------------------------------------ |
| `sinceId`           | `number`                                                          | `undefined`   | 拉取此 ID 之后的变更（不包含该 ID）              |
| `limit?`            | `number`                                                          | `1000`        | 最大拉取数量                                     |
| `repositoryFilter?` | `string`[]                                                        | `undefined`   | 可选的实体过滤列表（用于 repository-level sync） |
| `filter?`           | [`RuleGroup`](/api/rx/type-aliases/RuleGroup.md)&lt;`unknown`&gt; | `undefined`   | 可选的行级过滤条件（用于 SyncType.Filter）       |
| `branchId?`         | `string`                                                          | `undefined`   | -                                                |

#### Returns

`Promise`&lt;[`RemoteChange`](/api/rx/interfaces/RemoteChange.md)[]&gt;

AiaoRxChange 记录数组，按 id ASC 排序

#### Remarks

使用 id 而非 createdAt 作为游标，避免同毫秒内多条记录导致的重复问题

只拉未分区日志（`bucket IS NULL`）。分区日志只带元数据，正文要按调用者身份从业务表派生，经
[AiaoRxAdapterSupabase.pullBucketChanges](#pullbucketchanges) 拉取。

当提供 filter 参数时，调用 `rx_pull_changes` RPC 在变更日志的快照上求值，不 JOIN 当前业务表：
`beforeData` 或 `afterData` 任一命中即返回整条变更，`snapshotComplete = false` 的历史变更不经过滤直接返回。
因此 filter 只用于少拉数据，不是行级隔离边界。

#### Overrides

[`AiaoRxAdapterRemoteBase`](/api/rx/classes/AiaoRxAdapterRemoteBase.md).[`pullChanges`](/api/rx/classes/AiaoRxAdapterRemoteBase.md#pullchanges)

---

### pullChangesBatch() \{#pullchangesbatch\}

```ts
pullChangesBatch(
   requests,
   limit?,
   branchIds?
): Promise<RemoteChange[]>;
```

Defined in: [rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts:1069](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts#L1069)

批量拉取多个实体的变更记录（单次 HTTP 请求）

通过 PostgREST 的 OR 过滤器实现：
`or=(and(entity.eq.Todo,id.gt.6),and(entity.eq.AiaoRxBranch,id.gt.0),...)`

每个实体使用独立的 sinceId 水位线，避免下载多余数据。

#### Parameters

| Parameter    | Type                                                           | Default value |
| ------------ | -------------------------------------------------------------- | ------------- |
| `requests`   | [`PullBatchRequest`](/api/rx/interfaces/PullBatchRequest.md)[] | `undefined`   |
| `limit?`     | `number`                                                       | `1000`        |
| `branchIds?` | `string`[]                                                     | `undefined`   |

#### Returns

`Promise`&lt;[`RemoteChange`](/api/rx/interfaces/RemoteChange.md)[]&gt;

#### Overrides

[`AiaoRxAdapterRemoteBase`](/api/rx/classes/AiaoRxAdapterRemoteBase.md).[`pullChangesBatch`](/api/rx/classes/AiaoRxAdapterRemoteBase.md#pullchangesbatch)

---

### pushBranches() \{#pushbranches\}

```ts
pushBranches(branches): Promise<{
  skipped: string[];
  synced: number;
}>;
```

Defined in: [rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts:1126](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts#L1126)

#### Parameters

| Parameter  | Type                                  |
| ---------- | ------------------------------------- |
| `branches` | `Record`&lt;`string`, `unknown`&gt;[] |

#### Returns

`Promise`&lt;\{
`skipped`: `string`[];
`synced`: `number`;
\}&gt;

#### Overrides

[`AiaoRxAdapterRemoteBase`](/api/rx/classes/AiaoRxAdapterRemoteBase.md).[`pushBranches`](/api/rx/classes/AiaoRxAdapterRemoteBase.md#pushbranches)

---

### removeMany() \{#removemany\}

```ts
removeMany<T>(entities): Promise<InstanceType<T>[]>;
```

Defined in: [rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts:351](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts#L351)

批量删除实体（非事务）

#### Type Parameters

| Type Parameter                                                                                   |
| ------------------------------------------------------------------------------------------------ |
| <a id="type-parameter-t-4"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

#### Parameters

| Parameter  | Type                        |
| ---------- | --------------------------- |
| `entities` | `InstanceType`&lt;`T`&gt;[] |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;[]&gt;

#### Implementation of

[`IAiaoRxAdapter`](/api/rx/interfaces/IAiaoRxAdapter.md).[`removeMany`](/api/rx/interfaces/IAiaoRxAdapter.md#removemany)

---

### repository() \{#repository\}

```ts
protected repository<RT>(repositoryName, RepositoryClass): void;
```

Defined in: packages/rx/dist/rx-adapter.d.ts:354

#### Type Parameters

| Type Parameter                                                                                                                                                             |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| <a id="type-parameter-rt-1"></a> `RT` _extends_ [`RepositoryInstance`](/api/rx/interfaces/RepositoryInstance.md)&lt;[`EntityType`](/api/rx/type-aliases/EntityType.md)&gt; |

#### Parameters

| Parameter         | Type                                                                                                                        |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `repositoryName`  | `string`                                                                                                                    |
| `RepositoryClass` | [`AdapterRepositoryConstructor`](/api/rx/type-aliases/AdapterRepositoryConstructor.md)&lt;`AiaoRxAdapterSupabase`, `RT`&gt; |

#### Returns

`void`

#### Inherited from

[`AiaoRxAdapterRemoteBase`](/api/rx/classes/AiaoRxAdapterRemoteBase.md).[`repository`](/api/rx/classes/AiaoRxAdapterRemoteBase.md#repository)

---

### saveMany() \{#savemany\}

```ts
saveMany<T>(entities): Promise<InstanceType<T>[]>;
```

Defined in: [rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts:340](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts#L340)

批量保存实体（upsert 语义，非事务）

#### Type Parameters

| Type Parameter                                                                                   |
| ------------------------------------------------------------------------------------------------ |
| <a id="type-parameter-t-5"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

#### Parameters

| Parameter  | Type                        |
| ---------- | --------------------------- |
| `entities` | `InstanceType`&lt;`T`&gt;[] |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;[]&gt;

#### Throws

批内有实体的主键 `id` 映射到了别的物理列（批量写只支持默认 `id` 列）

#### Implementation of

[`IAiaoRxAdapter`](/api/rx/interfaces/IAiaoRxAdapter.md).[`saveMany`](/api/rx/interfaces/IAiaoRxAdapter.md#savemany)

---

### syncIdentity() \{#syncidentity\}

```ts
syncIdentity(): Promise<AiaoRxIdentity>;
```

Defined in: [rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts:919](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts#L919)

同步插件绑定本地库时用的调用者身份（US-033）

#### Returns

`Promise`&lt;[`AiaoRxIdentity`](/api/rx/interfaces/AiaoRxIdentity.md)&gt;

与 [AiaoRxAdapterSupabase.callerIdentity](#calleridentity) 相同

#### Throws

令牌声称是已登录角色却没有 `sub`

#### Remarks

一个令牌只有一个身份：本地库按它绑定、远端会话按它核对，两处同一编码，`service_role` 不会被记成 anon。

---

### version() \{#version\}

```ts
version(): Promise<string>;
```

Defined in: [rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts:275](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/AiaoRxAdapterSupabase.ts#L275)

底层数据库引擎的版本号（如 SQLite 的 `3.45.0`），用于诊断与能力判断。

#### Returns

`Promise`&lt;`string`&gt;

#### Remarks

与系统表水位号（`RX_SYSTEM_SCHEMA_VERSION`）无关，那是 AiaoRx 自己的号。

#### Implementation of

[`IAiaoRxAdapter`](/api/rx/interfaces/IAiaoRxAdapter.md).[`version`](/api/rx/interfaces/IAiaoRxAdapter.md#version)
