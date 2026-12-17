# AiaoRxAdapterHttp

Defined in: [rx-adapter-http/src/AiaoRxAdapterHttp.ts:95](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/AiaoRxAdapterHttp.ts#L95)

基于用户自有 REST API 的 QueryCache 远程适配器。

## Remarks

**transport 归本类，不归 handler。** handler 只做协议映射：`request()` 产出请求描述，
`parse()` 解码响应体。发请求、注入 auth、提取状态码、分类错误、翻页、分块全在这一侧。
让 handler 自己发请求的话，AC#12 / #13 / #16 三条契约的担保人就变成接入方，
本包只能退化成文档劝告。

## Example

```typescript
const rx = new AiaoRx({
  dbName: 'app',
  entities: [Recipe],
  sync: `{ type: SyncType.QueryCache, local: { adapter: 'sqlite' }, remote: { adapter: 'http' } }`
});
// 读引擎随插件走（`@aiao/rx-plugin-querycache`），漏装时 `connect()` 直接拒绝
rx.use(aiaoRxPluginQueryCache);
rx.adapter(
  'http',
  db =>
    new AiaoRxAdapterHttp(db, {
      baseUrl: 'https://api.example.com',
      handlers: {
        onFetchMetadata: {
          request: ctx => ({ url: `${ctx.entityName}/metadata`, method: 'POST', body: ctx }),
          parse: body => body as QueryCacheEntityMetadata[]
        },
        onFindByIds: {
          request: ctx => ({ url: `${ctx.entityName}`, method: 'POST', body: { ids: ctx.ids } }),
          parse: body => body as unknown[]
        }
      }
    })
);
```

## Extends

- [`AiaoRxAdapterRemoteBase`](/api/rx/classes/AiaoRxAdapterRemoteBase.md)

## Implements

- [`IAiaoRxAdapter`](/api/rx/interfaces/IAiaoRxAdapter.md)

## Constructors

### Constructor

```ts
new AiaoRxAdapterHttp(rx, options): AiaoRxAdapterHttp;
```

Defined in: [rx-adapter-http/src/AiaoRxAdapterHttp.ts:172](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/AiaoRxAdapterHttp.ts#L172)

#### Parameters

| Parameter | Type                                                                          | Description                             |
| --------- | ----------------------------------------------------------------------------- | --------------------------------------- |
| `rx`      | [`AiaoRx`](/api/rx/classes/AiaoRx.md)                                         | 宿主 AiaoRx 实例                        |
| `options` | [`HttpAdapterOptions`](/api/rx-adapter-http/interfaces/HttpAdapterOptions.md) | baseUrl、handlers 与可选的数值/认证配置 |

#### Returns

`AiaoRxAdapterHttp`

#### Throws

HttpConfigError baseUrl 为空、缺必选 handler，或任一数值配置不是 finite 正整数

#### Overrides

[`AiaoRxAdapterRemoteBase`](/api/rx/classes/AiaoRxAdapterRemoteBase.md).[`constructor`](/api/rx/classes/AiaoRxAdapterRemoteBase.md#constructor)

## Properties

### config \{#config\}

```ts
readonly config: HttpNumericConfig;
```

Defined in: [rx-adapter-http/src/AiaoRxAdapterHttp.ts:124](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/AiaoRxAdapterHttp.ts#L124)

已校验的数值配置，构造期定型

---

### create? \{#create\}

```ts
create?: <R>(entityName, data) => Observable<R>;
```

Defined in: [rx-adapter-http/src/AiaoRxAdapterHttp.ts:140](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/AiaoRxAdapterHttp.ts#L140)

创建实体。仅在配置了 `onCreate` 时**存在**。

#### Type Parameters

| Type Parameter |
| -------------- |
| `R`            |

#### Parameters

| Parameter    | Type     |
| ------------ | -------- |
| `entityName` | `string` |
| `data`       | `R`      |

#### Returns

`Observable`&lt;`R`&gt;

#### Remarks

`QueryCacheEngine` 用 `if (!this.remoteAdapter.create)` 做特性探测，所以「不支持」
必须表现为**属性缺席**，不能是一个总在抛错的方法——后者会让探测判 `true`，
AC#4 那句清晰的「Remote adapter does not support create」变成运行期意外。

因此这里只 `declare` 类型，实体由构造期的 `#installWriteDucks()` 按需挂上。

---

### delete? \{#delete\}

```ts
delete?: (entityName, ids) => Observable<void>;
```

Defined in: [rx-adapter-http/src/AiaoRxAdapterHttp.ts:146](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/AiaoRxAdapterHttp.ts#L146)

删除实体。仅在配置了 `onDelete` 时存在，理由同 [AiaoRxAdapterHttp.create](#create)。

#### Parameters

| Parameter    | Type                   |
| ------------ | ---------------------- |
| `entityName` | `string`               |
| `ids`        | `string` \| `string`[] |

#### Returns

`Observable`&lt;`void`&gt;

---

### name \{#name\}

```ts
readonly name: "http" = ADAPTER_NAME;
```

Defined in: [rx-adapter-http/src/AiaoRxAdapterHttp.ts:121](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/AiaoRxAdapterHttp.ts#L121)

适配器名，与 `AiaoRx.adapter()` 登记时用的键同值；错误消息与 `getAdapter()` 都按它认人

#### Implementation of

[`IAiaoRxAdapter`](/api/rx/interfaces/IAiaoRxAdapter.md).[`name`](/api/rx/interfaces/IAiaoRxAdapter.md#name)

---

### options \{#options\}

```ts
readonly options: HttpAdapterOptions;
```

Defined in: [rx-adapter-http/src/AiaoRxAdapterHttp.ts:174](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/AiaoRxAdapterHttp.ts#L174)

baseUrl、handlers 与可选的数值/认证配置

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
protected readonly repository_map: Map<string, AdapterRepositoryConstructor<AiaoRxAdapterHttp, RepositoryInstance<EntityType>>>;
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
readonly supportsDeferredForeignKeys: boolean;
```

Defined in: packages/rx/dist/rx-adapter.d.ts:854

能否在同一个请求里先把外键写空、再补写（[RemoteMergeOptions.deferredForeignKeys](/api/rx/interfaces/RemoteMergeOptions.md#deferredforeignkeys)，US-038）

#### Remarks

默认 `false`。不支持的适配器收不到延迟外键：外键成环、同一批里互相引用的行推不上去，同步插件让这个环以
`remote-unsupported` 失败，而不是把它们推上去撞外键、再按被拒把本地行对齐删掉。只有确实实现了补写的适配器
才声明 `true`，忽略第四个参数的实现不能声明。

#### Inherited from

[`AiaoRxAdapterRemoteBase`](/api/rx/classes/AiaoRxAdapterRemoteBase.md).[`supportsDeferredForeignKeys`](/api/rx/classes/AiaoRxAdapterRemoteBase.md#supportsdeferredforeignkeys)

---

### update? \{#update\}

```ts
update?: <R>(entityName, id, data) => Observable<R>;
```

Defined in: [rx-adapter-http/src/AiaoRxAdapterHttp.ts:143](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/AiaoRxAdapterHttp.ts#L143)

更新实体。仅在配置了 `onUpdate` 时存在，理由同 [AiaoRxAdapterHttp.create](#create)。

#### Type Parameters

| Type Parameter |
| -------------- |
| `R`            |

#### Parameters

| Parameter    | Type                 |
| ------------ | -------------------- |
| `entityName` | `string`             |
| `id`         | `string`             |
| `data`       | `Partial`&lt;`R`&gt; |

#### Returns

`Observable`&lt;`R`&gt;

## Accessors

### changeFeedEnabled \{#changefeedenabled\}

#### Get Signature

```ts
get changeFeedEnabled(): boolean;
```

Defined in: [rx-adapter-http/src/AiaoRxAdapterHttp.ts:163](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/AiaoRxAdapterHttp.ts#L163)

变更通知通道此刻**要不要**跑，由 [AiaoRxAdapterHttp.startChangeFeed](#startchangefeed) /
[AiaoRxAdapterHttp.stopChangeFeed](#stopchangefeed) 翻转。

##### Remarks

这是**意图**，不是连接状态：通道正在退避重连、或所在运行时压根没有 `EventSource` 时，
它照样是 `true`。想知道连接本身的死活，看 `changeFeed.onOpen`（报接通）与 `changeFeed.onUnavailable`
（报故障；`malformed-message` 除外，连接还在）两个诊断回调——`EventSource` 不暴露状态码，
一个从这里返回的布尔值答不了「为什么没连上」，只会把两种问题混成一种。

（夹在写 duck 与构造函数之间是 lint `member-ordering` 的要求：访问器排在字段之后、
构造函数之前。语义上它属于下面那组运行时开关。）

##### Returns

`boolean`

未配 `changeFeed` 时恒为 `false`

## Methods

### backendId() \{#backendid\}

```ts
backendId(): Promise<string>;
```

Defined in: [rx-adapter-http/src/AiaoRxAdapterHttp.ts:478](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/AiaoRxAdapterHttp.ts#L478)

#### Returns

`Promise`&lt;`string`&gt;

#### Throws

HttpChangelogUnsupportedError 总是

#### Remarks

远端身份只用来校验变更日志游标，v1 没有 changelog 就没有游标可校验；返回占位值会让
同步插件以为远端身份已核实。

#### Overrides

[`AiaoRxAdapterRemoteBase`](/api/rx/classes/AiaoRxAdapterRemoteBase.md).[`backendId`](/api/rx/classes/AiaoRxAdapterRemoteBase.md#backendid)

---

### branchExists()? \{#branchexists\}

```ts
branchExists ? branchId : Promise<boolean>;
```

Defined in: packages/rx/dist/rx-adapter.d.ts:1029

#### Parameters

| Parameter  | Type     |
| ---------- | -------- |
| `branchId` | `string` |

#### Returns

`Promise`&lt;`boolean`&gt;

#### Inherited from

[`AiaoRxAdapterRemoteBase`](/api/rx/classes/AiaoRxAdapterRemoteBase.md).[`branchExists`](/api/rx/classes/AiaoRxAdapterRemoteBase.md#branchexists)

---

### callerGrants()? \{#callergrants\}

```ts
callerGrants?(): Promise<readonly AiaoRxGrant[]>;
```

Defined in: packages/rx/dist/rx-adapter.d.ts:898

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

#### Inherited from

[`AiaoRxAdapterRemoteBase`](/api/rx/classes/AiaoRxAdapterRemoteBase.md).[`callerGrants`](/api/rx/classes/AiaoRxAdapterRemoteBase.md#callergrants)

---

### callerIdentity() \{#calleridentity\}

```ts
callerIdentity(): Promise<AiaoRxIdentity>;
```

Defined in: packages/rx/dist/rx-adapter.d.ts:883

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

#### Inherited from

[`AiaoRxAdapterRemoteBase`](/api/rx/classes/AiaoRxAdapterRemoteBase.md).[`callerIdentity`](/api/rx/classes/AiaoRxAdapterRemoteBase.md#calleridentity)

---

### connect() \{#connect\}

```ts
connect(): Promise<IAiaoRxAdapter>;
```

Defined in: [rx-adapter-http/src/AiaoRxAdapterHttp.ts:210](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/AiaoRxAdapterHttp.ts#L210)

不建立长连接，只做本地校验。

#### Returns

`Promise`&lt;[`IAiaoRxAdapter`](/api/rx/interfaces/IAiaoRxAdapter.md)&gt;

适配器自身

#### Remarks

**不发探测请求**：远端此刻不可达不代表配置错，那是查询期的网络错误，
交给 `isNetworkError` 分类。想在启动时确认可达性的应用自己调
[AiaoRxAdapterHttp.isTableExisted](#istableexisted)，那是显式选择而非框架行为。

**配了 `changeFeed` 才有长连接**，且它建在最后：校验没过的 `connect()` 不该留下一条
活着的通知连接。通道自身连不上不影响本方法的返回——它按 US-023 AC#17 只诊断不抛错。

通道走的是[AiaoRxAdapterHttp.changeFeedEnabled](#changefeedenabled)这个**意图位**而不是「配了就开」：
调用方手动 [AiaoRxAdapterHttp.stopChangeFeed](#stopchangefeed) 掉的通道，不该被下一次重连
（切后端、纪元交替都会走到这里）悄悄复活。

#### Throws

HttpUnsupportedWireTypeError 已注册实体声明了 bigint / binary 字段

#### Implementation of

[`IAiaoRxAdapter`](/api/rx/interfaces/IAiaoRxAdapter.md).[`connect`](/api/rx/interfaces/IAiaoRxAdapter.md#connect)

---

### disconnect() \{#disconnect\}

```ts
disconnect(): Promise<void>;
```

Defined in: [rx-adapter-http/src/AiaoRxAdapterHttp.ts:245](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/AiaoRxAdapterHttp.ts#L245)

取消进行中的请求。

#### Returns

`Promise`&lt;`void`&gt;

#### Remarks

中止走 **error 通道**：complete 一个没发射过的 Observable 会让 core 的 `forkJoin`
静默产出「远端零条」，整表判成孤儿，比抛错危险得多。

**已发出的写请求不回滚**——HTTP 没有事务，假装能回滚比不回滚更危险。

顺带清空条件请求缓存（AC#28）：那些响应绑定的是断开前的认证身份与远端状态，
跨越一次断开继续复用，等于让重连后的第一批查询读到上一段连接的世界。

变更通知通道一并停掉，**含待执行的重连**：只关连接不取消定时器的话，退避窗口里的那次
重连会在断开之后把连接重新建起来。

但[AiaoRxAdapterHttp.changeFeedEnabled](#changefeedenabled)**不动**：断开是生命周期事件，不是调用方
改了主意。把它一并清掉的话，一次重连就会把用户「我要收通知」的选择吃掉。

#### Implementation of

[`IAiaoRxAdapter`](/api/rx/interfaces/IAiaoRxAdapter.md).[`disconnect`](/api/rx/interfaces/IAiaoRxAdapter.md#disconnect)

---

### fetchMetadata() \{#fetchmetadata\}

```ts
fetchMetadata(entityName, query): Observable<QueryCacheEntityMetadata[]>;
```

Defined in: [rx-adapter-http/src/AiaoRxAdapterHttp.ts:391](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/AiaoRxAdapterHttp.ts#L391)

拉取满足 `query` 的全部实体元数据。

#### Parameters

| Parameter    | Type                                                              | Description                  |
| ------------ | ----------------------------------------------------------------- | ---------------------------- |
| `entityName` | `string`                                                          | 实体名                       |
| `query`      | [`RuleGroup`](/api/rx/type-aliases/RuleGroup.md)&lt;`unknown`&gt; | 查询条件，原样透传给 handler |

#### Returns

`Observable`&lt;[`QueryCacheEntityMetadata`](/api/rx/interfaces/QueryCacheEntityMetadata.md)[]&gt;

#### Remarks

**恰好发射一次再 complete**（AC#23）。翻页循环整体落在一个 `Promise` 里，
`from(promise)` 天然满足这条；逐页发射会让调用方的 `forkJoin` 只留最后一页，
前面各页当场丢失，那些 id 随即被判成「远端已删除」。

#### Overrides

[`AiaoRxAdapterRemoteBase`](/api/rx/classes/AiaoRxAdapterRemoteBase.md).[`fetchMetadata`](/api/rx/classes/AiaoRxAdapterRemoteBase.md#fetchmetadata)

---

### findByIds() \{#findbyids\}

```ts
findByIds<R>(entityName, ids): Observable<R[]>;
```

Defined in: [rx-adapter-http/src/AiaoRxAdapterHttp.ts:413](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/AiaoRxAdapterHttp.ts#L413)

按 id 列表批量拉取完整行。

#### Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-r"></a> `R` |

#### Parameters

| Parameter    | Type       | Description        |
| ------------ | ---------- | ------------------ |
| `entityName` | `string`   | 实体名             |
| `ids`        | `string`[] | 需要拉取的 id 列表 |

#### Returns

`Observable`&lt;`R`[]&gt;

#### Remarks

与 [AiaoRxAdapterHttp.fetchMetadata](#fetchmetadata) 同款发射契约（AC#33）：所有块合并后
恰好发射一次再 complete。逐块发射丢掉的是要写进本地缓存的完整行。

#### Overrides

[`AiaoRxAdapterRemoteBase`](/api/rx/classes/AiaoRxAdapterRemoteBase.md).[`findByIds`](/api/rx/classes/AiaoRxAdapterRemoteBase.md#findbyids)

---

### getChangeCount() \{#getchangecount\}

```ts
getChangeCount(): Promise<{
  count: number;
  latestChangeId: number;
}>;
```

Defined in: [rx-adapter-http/src/AiaoRxAdapterHttp.ts:494](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/AiaoRxAdapterHttp.ts#L494)

#### Returns

`Promise`&lt;\{
`count`: `number`;
`latestChangeId`: `number`;
\}&gt;

#### Throws

HttpChangelogUnsupportedError 总是（返回 `0` 同样会被读成「远端无变更」）

#### Overrides

[`AiaoRxAdapterRemoteBase`](/api/rx/classes/AiaoRxAdapterRemoteBase.md).[`getChangeCount`](/api/rx/classes/AiaoRxAdapterRemoteBase.md#getchangecount)

---

### getRepository() \{#getrepository\}

```ts
getRepository<E, RT>(): RT;
```

Defined in: [rx-adapter-http/src/AiaoRxAdapterHttp.ts:442](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/AiaoRxAdapterHttp.ts#L442)

#### Type Parameters

| Type Parameter                                                                                              | Default type                                                  |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| <a id="type-parameter-e"></a> `E` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md)              | -                                                             |
| <a id="type-parameter-rt"></a> `RT` _extends_ [`IRepository`](/api/rx/interfaces/IRepository.md)&lt;`E`&gt; | [`IRepository`](/api/rx/interfaces/IRepository.md)&lt;`E`&gt; |

#### Returns

`RT`

#### Throws

HttpUnsupportedOperationError 总是

#### Remarks

QueryCache 的主仓储由 core 用**本地**适配器组装，本类这一侧没有可返回的东西。

这一组连形参都不声明（同 [AiaoRxAdapterHttp.pullChanges](#pullchanges)）：函数少写形参照样
满足 `IAiaoRxAdapter`，而留一个只为凑签名的 `_entities` 会让读者以为它被用上了。

#### Implementation of

[`IAiaoRxAdapter`](/api/rx/interfaces/IAiaoRxAdapter.md).[`getRepository`](/api/rx/interfaces/IAiaoRxAdapter.md#getrepository)

#### Overrides

[`AiaoRxAdapterRemoteBase`](/api/rx/classes/AiaoRxAdapterRemoteBase.md).[`getRepository`](/api/rx/classes/AiaoRxAdapterRemoteBase.md#getrepository)

---

### isTableExisted() \{#istableexisted\}

```ts
isTableExisted(EntityType): Promise<boolean>;
```

Defined in: [rx-adapter-http/src/AiaoRxAdapterHttp.ts:347](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/AiaoRxAdapterHttp.ts#L347)

按**远端资源可达性**回答，不恒 `true` 蒙混。

#### Parameters

| Parameter    | Type                                               | Description    |
| ------------ | -------------------------------------------------- | -------------- |
| `EntityType` | [`EntityType`](/api/rx/type-aliases/EntityType.md) | 要检查的实体类 |

#### Returns

`Promise`&lt;`boolean`&gt;

#### Remarks

`2xx` → `true`，`404` → `false`，其余状态码与传输失败 → 抛错。
抛错而不是返回 `false` 是刻意的：「不知道」和「不存在」必须区分，
把 500 读成「表不存在」会让调用方基于一个假答案做决定。

未配 `onIsTableExisted` 时复用 `onFetchMetadata` 的 `limit: 1` 探测。

#### Implementation of

[`IAiaoRxAdapter`](/api/rx/interfaces/IAiaoRxAdapter.md).[`isTableExisted`](/api/rx/interfaces/IAiaoRxAdapter.md#istableexisted)

---

### mergeChanges() \{#mergechanges\}

```ts
mergeChanges(): Promise<RemoteMergeResult>;
```

Defined in: [rx-adapter-http/src/AiaoRxAdapterHttp.ts:499](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/AiaoRxAdapterHttp.ts#L499)

#### Returns

`Promise`&lt;[`RemoteMergeResult`](/api/rx/interfaces/RemoteMergeResult.md)&gt;

#### Throws

HttpChangelogUnsupportedError 总是

#### Overrides

[`AiaoRxAdapterRemoteBase`](/api/rx/classes/AiaoRxAdapterRemoteBase.md).[`mergeChanges`](/api/rx/classes/AiaoRxAdapterRemoteBase.md#mergechanges)

---

### mutations() \{#mutations\}

```ts
mutations<E>(): Promise<InstanceType<E>[]>;
```

Defined in: [rx-adapter-http/src/AiaoRxAdapterHttp.ts:463](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/AiaoRxAdapterHttp.ts#L463)

#### Type Parameters

| Type Parameter                                                                                   |
| ------------------------------------------------------------------------------------------------ |
| <a id="type-parameter-e-1"></a> `E` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

#### Returns

`Promise`&lt;`InstanceType`&lt;`E`&gt;[]&gt;

#### Throws

HttpUnsupportedOperationError 总是

#### Remarks

不影响 QueryCache 的批量写：`EntityManager.mutations` 判定为 QueryCache 批后走
`#mutations_query_cache` 的 remote-then-local，根本不经过这里。

#### Implementation of

[`IAiaoRxAdapter`](/api/rx/interfaces/IAiaoRxAdapter.md).[`mutations`](/api/rx/interfaces/IAiaoRxAdapter.md#mutations)

---

### pullBranches()? \{#pullbranches\}

```ts
pullBranches?(): Promise<RemoteBranchInfo[]>;
```

Defined in: packages/rx/dist/rx-adapter.d.ts:1030

#### Returns

`Promise`&lt;[`RemoteBranchInfo`](/api/rx/interfaces/RemoteBranchInfo.md)[]&gt;

#### Inherited from

[`AiaoRxAdapterRemoteBase`](/api/rx/classes/AiaoRxAdapterRemoteBase.md).[`pullBranches`](/api/rx/classes/AiaoRxAdapterRemoteBase.md#pullbranches)

---

### pullChanges() \{#pullchanges\}

```ts
pullChanges(): Promise<RemoteChange[]>;
```

Defined in: [rx-adapter-http/src/AiaoRxAdapterHttp.ts:489](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/AiaoRxAdapterHttp.ts#L489)

#### Returns

`Promise`&lt;[`RemoteChange`](/api/rx/interfaces/RemoteChange.md)[]&gt;

#### Throws

HttpChangelogUnsupportedError 总是

#### Remarks

返回空数组**算失败**：Full-sync 会把它读成「远端无变更」并覆盖本地认知。
v1 没有 changelog，unsupported throw 是唯一诚实行为。

#### Overrides

[`AiaoRxAdapterRemoteBase`](/api/rx/classes/AiaoRxAdapterRemoteBase.md).[`pullChanges`](/api/rx/classes/AiaoRxAdapterRemoteBase.md#pullchanges)

---

### pullChangesBatch()? \{#pullchangesbatch\}

```ts
pullChangesBatch?(
   requests,
   limit,
   branchIds?
): Promise<RemoteChange[]>;
```

Defined in: packages/rx/dist/rx-adapter.d.ts:960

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

#### Inherited from

[`AiaoRxAdapterRemoteBase`](/api/rx/classes/AiaoRxAdapterRemoteBase.md).[`pullChangesBatch`](/api/rx/classes/AiaoRxAdapterRemoteBase.md#pullchangesbatch)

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

Defined in: packages/rx/dist/rx-adapter.d.ts:1025

#### Parameters

| Parameter  | Type                                  |
| ---------- | ------------------------------------- |
| `branches` | `Record`&lt;`string`, `unknown`&gt;[] |

#### Returns

`Promise`&lt;\{
`skipped`: `string`[];
`synced`: `number`;
\}&gt;

#### Inherited from

[`AiaoRxAdapterRemoteBase`](/api/rx/classes/AiaoRxAdapterRemoteBase.md).[`pushBranches`](/api/rx/classes/AiaoRxAdapterRemoteBase.md#pushbranches)

---

### removeMany() \{#removemany\}

```ts
removeMany<E>(): Promise<InstanceType<E>[]>;
```

Defined in: [rx-adapter-http/src/AiaoRxAdapterHttp.ts:452](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/AiaoRxAdapterHttp.ts#L452)

#### Type Parameters

| Type Parameter                                                                                   |
| ------------------------------------------------------------------------------------------------ |
| <a id="type-parameter-e-2"></a> `E` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

#### Returns

`Promise`&lt;`InstanceType`&lt;`E`&gt;[]&gt;

#### Throws

HttpUnsupportedOperationError 总是（同 [AiaoRxAdapterHttp.saveMany](#savemany)）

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

| Parameter         | Type                                                                                                                    |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `repositoryName`  | `string`                                                                                                                |
| `RepositoryClass` | [`AdapterRepositoryConstructor`](/api/rx/type-aliases/AdapterRepositoryConstructor.md)&lt;`AiaoRxAdapterHttp`, `RT`&gt; |

#### Returns

`void`

#### Inherited from

[`AiaoRxAdapterRemoteBase`](/api/rx/classes/AiaoRxAdapterRemoteBase.md).[`repository`](/api/rx/classes/AiaoRxAdapterRemoteBase.md#repository)

---

### saveMany() \{#savemany\}

```ts
saveMany<E>(): Promise<InstanceType<E>[]>;
```

Defined in: [rx-adapter-http/src/AiaoRxAdapterHttp.ts:447](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/AiaoRxAdapterHttp.ts#L447)

#### Type Parameters

| Type Parameter                                                                                   |
| ------------------------------------------------------------------------------------------------ |
| <a id="type-parameter-e-3"></a> `E` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

#### Returns

`Promise`&lt;`InstanceType`&lt;`E`&gt;[]&gt;

#### Throws

HttpUnsupportedOperationError 总是（Full/Filter 写路径，v1 无 Full-sync）

#### Implementation of

[`IAiaoRxAdapter`](/api/rx/interfaces/IAiaoRxAdapter.md).[`saveMany`](/api/rx/interfaces/IAiaoRxAdapter.md#savemany)

---

### startChangeFeed() \{#startchangefeed\}

```ts
startChangeFeed(): void;
```

Defined in: [rx-adapter-http/src/AiaoRxAdapterHttp.ts:277](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/AiaoRxAdapterHttp.ts#L277)

接通变更通知通道。

#### Returns

`void`

#### Remarks

幂等：已经开着时只是重建连接（`start()` 自带「先收口上一条」），不会留下第二条。
连上之后照常触发一次全量失效（D7）——「从这一刻起我能收到变更了」对首次连接与
重新接通是同一句话。

**连接状态先判**，与 [AiaoRxAdapterHttp.version](#version) 同一条口径：在一个已经
`disconnect()` 的适配器上开出一条活着的 SSE，是实打实的资源泄漏。

这里判的是 `#connected` 而不是 `#assertConnected` 那一位。**「从未 `connect()`」
与「已 `disconnect()`」在这个方法上是同一件事**：两种情况下都还没有一次成功的
`connect()`，也就意味着 `#assertConfiguredEntitiesSupported()` 还没跑过——
用 `new` + `startChangeFeed()` 就能绕开线格式校验、在一个连不连得上都不知道的
适配器上开出真连接，还会对着一份尚未确认可用的实体表做 D7 全量失效。

#### Throws

HttpDisconnectedError 尚未 `connect()`，或已 `disconnect()`

#### Throws

HttpUnsupportedOperationError 未配置 `changeFeed`

---

### stopChangeFeed() \{#stopchangefeed\}

```ts
stopChangeFeed(): void;
```

Defined in: [rx-adapter-http/src/AiaoRxAdapterHttp.ts:299](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/AiaoRxAdapterHttp.ts#L299)

断开变更通知通道，**含待执行的重连**。

#### Returns

`void`

#### Remarks

断开期间远端的变更没有人会补发，重新
[AiaoRxAdapterHttp.startChangeFeed](#startchangefeed) 时的那次全量失效才是补课的地方。

与 [AiaoRxAdapterHttp.startChangeFeed](#startchangefeed) 不同，本方法**不判断开状态**：已经
`disconnect()` 的适配器上通道本来就停着，两条路通向同一个终点，为此抛错只会让
「关掉开关」这种收尾动作平白需要一个 try。幂等的停止不是兜底——它没有掩盖任何差异。

#### Throws

HttpUnsupportedOperationError 未配置 `changeFeed`

---

### version() \{#version\}

```ts
version(): Promise<string>;
```

Defined in: [rx-adapter-http/src/AiaoRxAdapterHttp.ts:321](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/AiaoRxAdapterHttp.ts#L321)

返回**远端服务端**版本。

#### Returns

`Promise`&lt;`string`&gt;

#### Remarks

与 sqlite / pglite / supabase 三家口径一致（都返回后端引擎版本）。HTTP 没有内建
RPC，因此靠可选的 `onVersion` handler；未配置时抛错而**不**回落到本包
`package.json` 的版本号——那是拿适配器版本冒充后端版本。

**断开状态先判**：已 `disconnect()` 的适配器上，「未配 `onVersion`」不是调用方
此刻该看见的答案——配置问题下次连上仍在，而生命周期问题是当下这一次调用的实情。
反过来（先判 handler）还会让下面那句 `#assertConnected` 在缺 handler 的路径上
永远走不到，而那条路径正是它存在的两个理由之一（另一个是空 id 列表的 `findByIds`）。

#### Throws

HttpDisconnectedError 适配器已断开

#### Throws

HttpUnsupportedOperationError 未配置 `onVersion`

#### Implementation of

[`IAiaoRxAdapter`](/api/rx/interfaces/IAiaoRxAdapter.md).[`version`](/api/rx/interfaces/IAiaoRxAdapter.md#version)
