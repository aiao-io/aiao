# AiaoRxPluginSearch

Defined in: [rx-plugin-search/src/plugin.ts:181](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/plugin.ts#L181)

`@aiao/rx-plugin-search` 主类。

职责：

- `createRxDatabase` 阶段校验 adapter（fail-fast）
- `install()` 阶段安装 FTS5 + backfill + 缓存 searchable 索引（时机由宿主按
  [AiaoRxPluginSearch.inject](#inject) 决定，插件自己不等依赖）
- 在 [AiaoRx](/api/rx/classes/AiaoRx.md) 上挂载 `search` / `searchCollection` 入口
- 订阅 `ENTITY_LOCAL_CREATE/UPDATE/REMOVE_EVENT` 向注册的 handle 派发静默重查
- 可写检出位的影子表各有一份全文索引（US-314 B2.5）：建表集时在同一笔事务里建，挂上一套还没有的表时补建；
  查询按本实例挂着的那套表解析表名，换挂之后已注册的 handle 重查

## Extends

- [`AiaoRxPluginBase`](/api/rx/classes/AiaoRxPluginBase.md)

## Implements

- [`IAiaoRxPlugin`](/api/rx/interfaces/IAiaoRxPlugin.md)

## Constructors

### Constructor

```ts
new AiaoRxPluginSearch(rx, options?): AiaoRxPluginSearch;
```

Defined in: [rx-plugin-search/src/plugin.ts:292](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/plugin.ts#L292)

#### Parameters

| Parameter  | Type                                                                             |
| ---------- | -------------------------------------------------------------------------------- |
| `rx`       | [`AiaoRx`](/api/rx/classes/AiaoRx.md)                                            |
| `options?` | [`SearchPluginOptions`](/api/rx-plugin-search/interfaces/SearchPluginOptions.md) |

#### Returns

`AiaoRxPluginSearch`

#### Overrides

[`AiaoRxPluginBase`](/api/rx/classes/AiaoRxPluginBase.md).[`constructor`](/api/rx/classes/AiaoRxPluginBase.md#constructor)

## Properties

### inject \{#inject\}

```ts
readonly inject: readonly ["adapter:local"];
```

Defined in: [rx-plugin-search/src/plugin.ts:225](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/plugin.ts#L225)

本地适配器就绪之后才安装。

#### Remarks

声明之前这段等待写在插件自己身上：`#runInstall()` 先 `rx.connect(localAdapterName)`
再 `firstValueFrom(adapterConnected$)`，而 `AiaoRx.connect()` 又在等插件安装完成——
两边互等，只靠「`adapterConnected$` 必须早于插件安装置位」这条时序约定绕开死锁。
交给宿主之后，`install()` 被调用即代表引导链（迁移、建表、索引）已经跑完，
直接 [AiaoRx.localAdapterSync](/api/rx/classes/AiaoRx.md#localadaptersync) 取实例即可。

#### Implementation of

[`IAiaoRxPlugin`](/api/rx/interfaces/IAiaoRxPlugin.md).[`inject`](/api/rx/interfaces/IAiaoRxPlugin.md#inject)

---

### lifecycle \{#lifecycle\}

```ts
readonly lifecycle: "scoped";
```

Defined in: [rx-plugin-search/src/plugin.ts:235](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/plugin.ts#L235)

拆卸完全交给作用域。

#### Remarks

原来的 `SearchPluginPhase` 状态机已经没有了：`installing` / `failed` 由宿主调度器
记账，`destroyed` 由 `scope.state` 表达。缓存复位从 `destroy()` 挪进作用域的一条
撤销条目（`search:state`），于是「先释放作用域、再补一次 `destroy()`」的两步拆卸
收敛成一步。

#### Implementation of

[`IAiaoRxPlugin`](/api/rx/interfaces/IAiaoRxPlugin.md).[`lifecycle`](/api/rx/interfaces/IAiaoRxPlugin.md#lifecycle)

---

### name \{#name\}

```ts
readonly name: Uncapitalize<string> = 'search';
```

Defined in: [rx-plugin-search/src/plugin.ts:236](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/plugin.ts#L236)

插件名，用于日志与宿主侧的错误归因

#### Implementation of

[`IAiaoRxPlugin`](/api/rx/interfaces/IAiaoRxPlugin.md).[`name`](/api/rx/interfaces/IAiaoRxPlugin.md#name)

---

### options \{#options\}

```ts
readonly options: SearchPluginOptions;
```

Defined in: [rx-plugin-search/src/plugin.ts:238](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/plugin.ts#L238)

插件级默认项（页大小、防抖、snippet、排除 collection）

---

### rx \{#rx\}

```ts
protected readonly rx: AiaoRx;
```

Defined in: packages/rx/dist/rx-plugin.d.ts:183

#### Inherited from

[`AiaoRxPluginBase`](/api/rx/classes/AiaoRxPluginBase.md).[`rx`](/api/rx/classes/AiaoRxPluginBase.md#rx)

---

### worktreeTableSet \{#worktreetableset\}

```ts
readonly worktreeTableSet: WorktreeTableSetHooks;
```

Defined in: [rx-plugin-search/src/plugin.ts:249](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/plugin.ts#L249)

对可写检出位那套表的贡献（US-314 B2.5 / B2.6）。

#### Remarks

`created`：表刚建好，在建它的那笔事务里给成员表建全文索引并回填。抛错整笔回滚，检出位连同索引要么都建好、要么一处不留。
没装上（作用域不在、或安装失败）时不建：那时本来就搜不了，之后挂上这套表、头一次搜的时候补建。

`fingerprint`：后端与成员上每个安装计划的签名（字段与分词版本），并进检出位的指纹——变了，检出位挂上时整套重建、
索引跟着重建。按 `install()` 时读出的计划算，与安装成没成无关：装失败时缺的索引由头一次搜补建。

#### Implementation of

[`IAiaoRxPlugin`](/api/rx/interfaces/IAiaoRxPlugin.md).[`worktreeTableSet`](/api/rx/interfaces/IAiaoRxPlugin.md#worktreetableset)

## Accessors

### ready \{#ready\}

#### Get Signature

```ts
get ready(): Promise<void>;
```

Defined in: [rx-plugin-search/src/plugin.ts:288](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/plugin.ts#L288)

当 FTS5 安装完成时 resolve；若失败则 reject，便于宿主应用在关键路径等待并处理
[SearchSchemaMismatchError](/api/rx-plugin-search/classes/SearchSchemaMismatchError.md) 等致命错误。插件不擅自记录日志；宿主通过显式
`await` 此 promise 决定错误展示与遥测策略。

##### Remarks

一个连接纪元一格 deferred，各态如下：

| 时机                          | `ready`                |
| ----------------------------- | ---------------------- |
| `connect()` 之前 / 依赖未就绪 | **pending**            |
| 安装中                        | pending                |
| 安装成功                      | resolve                |
| 安装失败                      | reject（原始安装错误） |
| 作用域被释放（断连 / 回滚）   | reject（`destroyed`）  |

「未安装先 reject」的老口径被 pending 取代是有意的：依赖调度落地之后，
「还没轮到装」与「装不起来」不再是同一件事，前者只是还没到时候。老口径下
`await connect()` 与 `await ready` 之间存在一个竞态窗口——`connect()` 在飞时
`ready` 已经 reject，调用方拿到的错误与真实原因无关。

返回的 promise 逐纪元更换。跨断连持有同一个引用读到的是**那一纪元**的结果，
重连之后要重新读一次 `ready`。

##### Returns

`Promise`&lt;`void`&gt;

## Methods

### createHandle() \{#createhandle\}

```ts
createHandle(performSearch, options?): SearchHandle;
```

Defined in: [rx-plugin-search/src/plugin.ts:404](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/plugin.ts#L404)

直接以注入 `performSearch` 的方式创建 [SearchHandle](/api/rx-plugin-search/interfaces/SearchHandle.md)。

供框架绑定层与集成测试使用（便于 mock 执行器）；生产路径请使用 [search](#search) /
[searchCollection](#searchcollection)。

#### Parameters

| Parameter       | Type                                                                   | Description                                    |
| --------------- | ---------------------------------------------------------------------- | ---------------------------------------------- |
| `performSearch` | [`PerformSearch`](/api/rx-plugin-search/type-aliases/PerformSearch.md) | 真实查询执行函数；入参是归一化后的查询词与页号 |
| `options?`      | [`SearchOptions`](/api/rx-plugin-search/interfaces/SearchOptions.md)   | 单次调用级覆盖（debounce / initialQuery）      |

#### Returns

[`SearchHandle`](/api/rx-plugin-search/interfaces/SearchHandle.md)

---

### install() \{#install\}

```ts
install(scope): Promise<void>;
```

Defined in: [rx-plugin-search/src/plugin.ts:302](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/plugin.ts#L302)

安装插件。

#### Parameters

| Parameter | Type                                                     | Description                                                           |
| --------- | -------------------------------------------------------- | --------------------------------------------------------------------- |
| `scope`   | [`LifecycleScope`](/api/utils/classes/LifecycleScope.md) | 本次连接纪元的插件激活作用域；一次 `acquire()` 只包一步可能抛错的获取 |

#### Returns

`Promise`&lt;`void`&gt;

#### Remarks

抛错（含 `Promise` reject）视为安装失败：宿主会先把**已经登记进 `scope` 的部分**
逆序释放掉，再把原错误传播给 `connect()`。回滚期间的清理错误只记日志，不会盖掉安装错误。

实现方不写形参不破坏契约——`install()` 与 `install(scope)` 同样满足本接口。

#### Implementation of

[`IAiaoRxPlugin`](/api/rx/interfaces/IAiaoRxPlugin.md).[`install`](/api/rx/interfaces/IAiaoRxPlugin.md#install)

---

### search() \{#search\}

```ts
search(query, options?): SearchHandle;
```

Defined in: [rx-plugin-search/src/plugin.ts:353](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/plugin.ts#L353)

跨 collection 聚合搜索入口。

`query` 可以是字符串（一次性查询）或 `Observable<string>`（对接输入流，自带防抖）。
`SearchOptions.collections` 用于进一步收窄范围（接受实体名或表名）；
包含未知名称或与插件级 `excludedCollections` 求交后为空时抛错（fail-fast）。

#### Parameters

| Parameter  | Type                                                                 |
| ---------- | -------------------------------------------------------------------- |
| `query`    | `string` \| `Observable`&lt;`string`&gt;                             |
| `options?` | [`SearchOptions`](/api/rx-plugin-search/interfaces/SearchOptions.md) |

#### Returns

[`SearchHandle`](/api/rx-plugin-search/interfaces/SearchHandle.md)

#### Throws

插件未安装（`db.connect()` 之前）或作用域已释放时抛错——与
[searchCollection](#searchcollection) 对称。**不会**降级成空结果句柄，见 `#assertInstalled`。

#### Throws

`install()` 失败时抛出原始安装错误。

---

### searchCollection() \{#searchcollection\}

```ts
searchCollection(
   collection,
   query,
   options?
): SearchHandle;
```

Defined in: [rx-plugin-search/src/plugin.ts:378](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/plugin.ts#L378)

限定单个 collection（按实体名或表名）的搜索入口。

若给定 collection 未被索引（无 `searchable` 字段）或被 `excludedCollections` 排除，抛错；
宿主应在调用前通过 [AiaoRxPluginSearch.ready](#ready) 确认安装完成。

#### Parameters

| Parameter    | Type                                                                 |
| ------------ | -------------------------------------------------------------------- |
| `collection` | `string`                                                             |
| `query`      | `string` \| `Observable`&lt;`string`&gt;                             |
| `options?`   | [`SearchOptions`](/api/rx-plugin-search/interfaces/SearchOptions.md) |

#### Returns

[`SearchHandle`](/api/rx-plugin-search/interfaces/SearchHandle.md)

#### Throws

插件未安装（`db.connect()` 之前）或作用域已释放时抛错——与 [search](#search) 对称。
该守卫先于「不可搜索」判断，避免把「插件没装」误报成「这个 collection 不可搜索」。

#### Throws

`install()` 失败时抛出原始安装错误。
