# AiaoRx

Defined in: [rx/src/AiaoRx.ts:108](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L108)

AiaoRx 是个单例对象，负责管理插件、适配器、事件以及上下文等全局功能
全局只能创建一个 AiaoRx 实例，所有 entity 都通过这个实例进行管理
所有 Entity 的 Class 也只能被注册一次

## Constructors

### Constructor

```ts
new AiaoRx(options): AiaoRx;
```

Defined in: [rx/src/AiaoRx.ts:693](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L693)

#### Parameters

| Parameter | Type                                                   | Description     |
| --------- | ------------------------------------------------------ | --------------- |
| `options` | [`AiaoRxOptions`](/api/rx/interfaces/AiaoRxOptions.md) | AiaoRx 配置选项 |

#### Returns

`AiaoRx`

## Properties

### connected$ \{#connected\}

```ts
readonly connected$: Observable<boolean>;
```

Defined in: [rx/src/AiaoRx.ts:457](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L457)

连接状态 Observable

#### Remarks

这是**全实例聚合**信号：任意一个适配器连上就是 `true`。要等某个具体适配器的表结构就绪，
必须用 [AiaoRx.adapterConnected$](#adapterconnected) —— 多适配器配置下，远程适配器先连上就会把这里
置 `true`，此时本地适配器可能还停在 `createTables()`。

去重后发射：多适配器下每一次单独的连/断都会重算聚合值，但聚合值没变时不该通知订阅者。

---

### entityManager \{#entitymanager\}

```ts
readonly entityManager: EntityManager;
```

Defined in: [rx/src/AiaoRx.ts:476](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L476)

---

### entitySync \{#entitysync\}

```ts
readonly entitySync: EntitySyncResolver;
```

Defined in: [rx/src/AiaoRx.ts:506](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L506)

本实例的实体同步配置解析器 —— 「某个实体在这个库里走哪种同步策略」的唯一答案。

#### Remarks

优先级：`syncOverrides` 里的实例覆盖 \> 实体装饰器 `sync` \> 库级 `sync`。核心与插件的
同步消费者都必须经它取值，不能自己回读 `metadata.sync`：同一实体在两个实例里可以走
不同策略，元数据上那一份只是装饰器的声明，不是本库的生效配置。

---

### grants \{#grants\}

```ts
readonly grants: AiaoRxGrants;
```

Defined in: [rx/src/AiaoRx.ts:496](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L496)

授权快照：调用者在各作用域上有哪些成员权限（US-029）

#### Remarks

声明了规则形式写权限（`permissions: { update: { requires: 'edit' } }`）的实体，公开写入口按它判定；
未取到时一律拒绝。快照写进本地库，`connect()` 打开既有库时读回。生命周期跟随实例，断连不清：
它属于这个库，重连读回的就是同一份。

---

### localAdapter$ \{#localadapter\}

```ts
readonly localAdapter$: Observable<LocalAiaoRxAdapter>;
```

Defined in: [rx/src/AiaoRx.ts:423](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L423)

---

### reachability \{#reachability\}

```ts
readonly reachability: ReachabilityMonitor;
```

Defined in: [rx/src/AiaoRx.ts:472](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L472)

远端可达性监视器，与 [AiaoRx.connected$](#connected) **并列**而不是合并。

#### Remarks

两者语义不同：`connected$` 是**适配器生命周期**（某个 adapter 的 `connect()` 完成没有），
而 HTTP 适配器的 `connect()` 不发任何网络请求 —— 断网时它照样报 connected。
合并会让「适配器已连接但网断了」这个最常见的状态变得不可表达，而那正是
local-first 写入唯一需要区分的状态。

**生命周期跟随实例而不是连接纪元**：`#shutdown()` 把实例复位成「可重新 `init()`」，
但网络并不会因为某个适配器断开而重置。在这里 `destroy()` 会让复位后的实例拿到一个
永远停在旧状态、`report()` 也不再生效的监视器。

---

### remoteAdapter$ \{#remoteadapter\}

```ts
readonly remoteAdapter$: Observable<RemoteAiaoRxAdapter>;
```

Defined in: [rx/src/AiaoRx.ts:438](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L438)

远程适配器

#### Remarks

缓存语义同 [AiaoRx.localAdapter$](#localadapter)。

---

### schemaManager \{#schemamanager\}

```ts
readonly schemaManager: SchemaManager;
```

Defined in: [rx/src/AiaoRx.ts:474](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L474)

---

### syncState \{#syncstate\}

```ts
readonly syncState: SyncStateHub;
```

Defined in: [rx/src/AiaoRx.ts:486](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L486)

同步状态汇聚面：网通不通、还有多少没推上去、这会儿在不在推、上一次错在哪、上一次谁判负。

#### Remarks

三框架的 `useSyncState()` 直接绑这一份快照。生命周期与 [AiaoRx.reachability](#reachability) 同理 ——
跟随实例而不是连接纪元，`#shutdown()` 不销毁它：面板要在断连期间继续显示「离线、待推 N 条」，
那正是它最该出声的时候。

---

### worktreeTableSet$ \{#worktreetableset\}

```ts
readonly worktreeTableSet$: Observable<WorktreeTableSet>;
```

Defined in: [rx/src/AiaoRx.ts:421](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L421)

[AiaoRx.worktreeTableSet](#worktreetableset-1) 的流：订阅时先交出当前那一套，换挂时发出新的一套（US-314 B1.4）

#### Remarks

换挂收尾之后才发：实体缓存已经清空、活查询已经开始按新那套重跑（US-314 B2.3）。订阅方拿到信号按新那套重填自己的缓存
（草稿、全文检索的句柄），不会被随后的清空抹掉。

## Accessors

### config \{#config\}

#### Get Signature

```ts
get config(): AiaoRxOptions;
```

Defined in: [rx/src/AiaoRx.ts:563](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L563)

##### Returns

[`AiaoRxOptions`](/api/rx/interfaces/AiaoRxOptions.md)

---

### context \{#context\}

#### Get Signature

```ts
get context(): AiaoRxContext;
```

Defined in: [rx/src/AiaoRx.ts:542](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L542)

##### Returns

[`AiaoRxContext`](/api/rx/interfaces/AiaoRxContext.md)

#### Set Signature

```ts
set context(context): void;
```

Defined in: [rx/src/AiaoRx.ts:546](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L546)

##### Parameters

| Parameter | Type                                                   |
| --------- | ------------------------------------------------------ |
| `context` | [`AiaoRxContext`](/api/rx/interfaces/AiaoRxContext.md) |

##### Returns

`void`

---

### firstConnectedAt \{#firstconnectedat\}

#### Get Signature

```ts
get firstConnectedAt(): Date | undefined;
```

Defined in: [rx/src/AiaoRx.ts:555](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L555)

##### Returns

`Date` \| `undefined`

---

### initialized \{#initialized\}

#### Get Signature

```ts
get initialized(): boolean;
```

Defined in: [rx/src/AiaoRx.ts:584](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L584)

本连接纪元是否已走过 [AiaoRx.init](#init)（`connect()` 的第一步）

##### Remarks

实体只在 `init()` 时绑定、建表；往 `config.entities` 补实体的插件靠它判断 `use()` 是否已经太晚。
停机窗口内仍为 `true`，拆完复位为 `false`；`init()` 抛错回滚后同样为 `false`。

##### Returns

`boolean`

---

### localAdapterIfConnected \{#localadapterifconnected\}

#### Get Signature

```ts
get localAdapterIfConnected():
  | LocalAiaoRxAdapter
  | undefined;
```

Defined in: [rx/src/AiaoRx.ts:683](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L683)

**`Internal`**

已连接的本地适配器实例；未配置或尚未连接时为 `undefined`

##### Remarks

**这条路不抛**，与 [AiaoRx.localAdapterSync](#localadaptersync) 的分工只在这一点上：那个服务的是
声明了 `inject: ['adapter:local']` 的插件，被调用时依赖必然已就绪，取不到就是调用方
的时序错误，该炸；这个服务的是**事件到达时**才执行的代码 —— 事件什么时候来不由接收方
决定，一条在断连期间飘到的通知不该变成一次异常。

今天的唯一消费方是能力插件的 [CAPABILITY\_ENABLED\_EVENT](/api/rx/variables/CAPABILITY_ENABLED_EVENT.md) 处理器（FR-037）：
处理器本身**同步**把捕获钩子装到本纪元的适配器上——不 `await`，走
`await firstValueFrom(localAdapter$)` 会让出一个微任务，而那个缝隙里的写入不留痕迹。

但这只保证处理器自己不让出，不保证处理器**何时**跑：接收端若正处于一笔打开的事务中，
[AiaoRx.dispatchEvent](#dispatchevent) 会把这条非事务事件压进队列，直到那笔事务 COMMIT 才派发，
钩子的安装随之延后一个事务窗口。事件不会丢，而且那笔事务本就开始于能力启用之前——
它不需要被新装的钩子看见。

读的是**调度器为本纪元绑定的那个实例**（与 `localAdapterSync` 同一份来源），不是按名字
重新解析：纪元交替时两者可能指向不同对象，而钩子必须装在当前纪元的那一个上。

##### Returns

\| [`LocalAiaoRxAdapter`](/api/rx/type-aliases/LocalAiaoRxAdapter.md)
\| `undefined`

---

### localAdapterSync \{#localadaptersync\}

#### Get Signature

```ts
get localAdapterSync(): LocalAiaoRxAdapter;
```

Defined in: [rx/src/AiaoRx.ts:526](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L526)

当前已连接的本地适配器实例，**同步**读取。

##### Throws

本地适配器未配置或尚未连接时抛错

##### Remarks

给声明了 `inject: ['adapter:local']` 的插件用：`install()` 被调用时依赖必然已就绪，
再走一次 `await firstValueFrom(localAdapter$)` 只是把一个确定的值绕成异步的。

与 [AiaoRx.localAdapter$](#localadapter) 的分工：这里读的是**调度器为本纪元绑定的那个实例**，
而 `localAdapter$` 按名字经 [AiaoRx.getAdapter](#getadapter) 重新解析。纪元交替时两者可能
指向不同对象，依赖纪元身份的代码（US-015 INV-3）必须用这个。需要跨纪元持续跟踪
适配器变化的响应式代码仍然用 `localAdapter$`。

未连接时**抛错而不是返回 `undefined`**：没有依赖声明就来同步取适配器是调用方的时序
错误，返回空值只会把它推迟到某个更远的地方再炸。

##### Returns

[`LocalAiaoRxAdapter`](/api/rx/type-aliases/LocalAiaoRxAdapter.md)

本地适配器实例

---

### readOnly \{#readonly\}

#### Get Signature

```ts
get readOnly(): boolean;
```

Defined in: [rx/src/AiaoRx.ts:573](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L573)

是否只读实例（[AiaoRxOptions.readOnly](/api/rx/interfaces/AiaoRxOptions.md#readonly)）

##### Remarks

只读实例的公开写入口一律抛 [AiaoRxReadOnlyError](/api/rx/classes/AiaoRxReadOnlyError.md)；工作树插件的只读检出位用它打开快照库。

##### Returns

`boolean`

---

### systemContributions \{#systemcontributions\}

#### Get Signature

```ts
get systemContributions(): readonly AiaoRxSystemContribution[];
```

Defined in: [rx/src/AiaoRx.ts:612](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L612)

**`Internal`**

已登记的系统贡献，按注册顺序

##### Remarks

给核心内部那些**不在 `connect()` 链路上**、却必须让贡献方插一脚的写入口用——今天只有
`version/create-branch.ts`：它在自己的事务里建分支，而贡献方的分支级行必须写进**同一个**
事务（见 [AiaoRxSystemContribution.writeBranchRows](/api/rx/interfaces/AiaoRxSystemContribution.md#writebranchrows)）。`connect()` 自己不走这个 getter，
它在局部变量里持有同一份快照。

返回数组而不是内部的 Map：调用方要的是「挨个过一遍」，拿到 Map 只会让它多知道一件
与它无关的事——贡献是按能力名去重的。

##### Returns

readonly [`AiaoRxSystemContribution`](/api/rx/interfaces/AiaoRxSystemContribution.md)[]

---

### systemEntities \{#systementities\}

#### Get Signature

```ts
get systemEntities(): readonly EntityType[];
```

Defined in: [rx/src/AiaoRx.ts:633](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L633)

**`Internal`**

**本库**的系统表：核心自带的五张 + 本实例 `use()` 过的插件贡献的那些

##### Remarks

建表这一侧的唯一真相，两个消费者共用：[SchemaManager.init](/api/rx/interfaces/SchemaManager.md#init) 把它补进
`config.entities`，AiaoRx.#ensureSystemTables 拿它划既有库的系统补建批次。
两处都**不能**改读模块级的 `SYSTEM_ENTITIES`——那份是判定用的活视图，只增不减，
见 AiaoRx.#contributed\_system\_entities。

顺序即建表顺序，核心五张在前：贡献方的表允许引用 `AiaoRxBranch`（分支级行就是这么来的），
反过来不成立。

每次返回新数组：`SchemaManager.init()` 会往 `config.entities` 里推东西，拿到内部数组
就等于让它写回这里。

##### Returns

readonly [`EntityType`](/api/rx/type-aliases/EntityType.md)[]

---

### version \{#version\}

#### Get Signature

```ts
get version(): string;
```

Defined in: [rx/src/AiaoRx.ts:559](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L559)

##### Returns

`string`

---

### workingTreeCaptureHook \{#workingtreecapturehook\}

#### Get Signature

```ts
get workingTreeCaptureHook():
  | WorkingTreeCaptureHook
  | undefined;
```

Defined in: [rx/src/AiaoRx.ts:653](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L653)

**`Internal`**

本库当前生效的工作树捕获钩子；未启用提交能力时为 `undefined`

##### Remarks

**这条路不抛。** 它服务的是核心包里那些拦不住、只能由调用点自己接门禁的写入口
（`EntityManager.notifyExternalUpdate()` 是第一个，写入口语义矩阵行 11）。那些方法今天在
「没配本地适配器」和「还没连上」的实例上都能调，所以取钩子走**非抛**的
AiaoRx.#resolve\_adapter\_instance，而不是 [AiaoRx.localAdapterSync](#localadaptersync)——后者在这两种
情形下各抛一次，接上门禁就等于给它们凭空加一个「未连接」异常，而 FR-046 要求未启用能力的库
行为逐字节不变。

钩子挂在**适配器实例**上（[AiaoRxAdapterLocalBase.workingTreeCaptureHook](/api/rx/classes/AiaoRxAdapterLocalBase.md#workingtreecapturehook)），不在本类里
另存一份：`connect()` / `disconnect()` 会换掉实例，存一份就会在换代之后指着上一纪元的运行时。

##### Returns

\| [`WorkingTreeCaptureHook`](/api/rx/interfaces/WorkingTreeCaptureHook.md)
\| `undefined`

---

### worktreeTableSet \{#worktreetableset-1\}

#### Get Signature

```ts
get worktreeTableSet(): WorktreeTableSet;
```

Defined in: [rx/src/AiaoRx.ts:594](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L594)

本实例挂的那一套业务表（US-314 可写检出位）：没换挂过就是主表集

##### Remarks

一个实例同一时刻只挂一套表，状态只存在这里；适配器的 `tableSet` 转读它。

##### Returns

[`WorktreeTableSet`](/api/rx/classes/WorktreeTableSet.md)

## Methods

### adapter() \{#adapter\}

```ts
adapter(adapterName, adapter): this;
```

Defined in: [rx/src/AiaoRx.ts:997](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L997)

注册 adapter

#### Parameters

| Parameter     | Type                                                       | Description    |
| ------------- | ---------------------------------------------------------- | -------------- |
| `adapterName` | `string` & `object`                                        | 适配器名称     |
| `adapter`     | [`AdapterFactory`](/api/rx/type-aliases/AdapterFactory.md) | 适配器工厂函数 |

#### Returns

`this`

返回 AiaoRx 实例，支持链式调用

---

### adapterConnected$() \{#adapterconnected\}

```ts
adapterConnected$(adapterName): Observable<boolean>;
```

Defined in: [rx/src/AiaoRx.ts:1434](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L1434)

指定适配器的连接状态流。

#### Parameters

| Parameter     | Type     | Description |
| ------------- | -------- | ----------- |
| `adapterName` | `string` | 适配器名称  |

#### Returns

`Observable`&lt;`boolean`&gt;

该适配器连上（表结构已就绪）时发 `true`，断开时发 `false`；去重后发射

#### Remarks

与聚合的 [AiaoRx.connected$](#connected) 的区别是这里**认适配器**。插件的 `install()` 要等的是
「我要用的那个适配器建好表了」，用聚合信号会被另一个先连上的适配器提前放行。

置位时机在插件安装**之前** —— 引导期的插件正是靠它解除等待，等到插件安装之后就死锁了。
因此它表示的是「表结构可用」，不是「整个 `connect()` 已完成」。

---

### addEventListener() \{#addeventlistener\}

```ts
addEventListener<T>(type, listener): void;
```

Defined in: [rx/src/AiaoRx.ts:1662](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L1662)

#### Type Parameters

| Type Parameter                                                                                             |
| ---------------------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ keyof [`AiaoRxEventMap`](/api/rx/interfaces/AiaoRxEventMap.md) |

#### Parameters

| Parameter  | Type                                                                                                                            |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `type`     | `T`                                                                                                                             |
| `listener` | [`EventListener`](/api/rx/type-aliases/EventListener.md)&lt;[`AiaoRxEventMap`](/api/rx/interfaces/AiaoRxEventMap.md)\[`T`\]&gt; |

#### Returns

`void`

---

### assertCallerIdentity() \{#assertcalleridentity\}

```ts
assertCallerIdentity(remote): Promise<void>;
```

Defined in: [rx/src/AiaoRx.ts:751](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L751)

**`Internal`**

与远端交换数据之前核对：远端会话的调用者就是本实例声明的身份（US-035）

#### Parameters

| Parameter | Type                     | Description |
| --------- | ------------------------ | ----------- |
| `remote`  | `CallerIdentityReporter` | 远端适配器  |

#### Returns

`Promise`&lt;`void`&gt;

#### Throws

`AiaoRxIdentityMismatchError` 远端会话是别的身份

#### Remarks

没有声明 [AiaoRxOptions.identity](/api/rx/interfaces/AiaoRxOptions.md#identity) 时什么都不做，也不问远端。每次都问、不缓存：令牌可能在
两次请求之间换了主人。同步插件在每个与远端交换数据的入口、每一轮落库之前调它。

---

### bindIdentity() \{#bindidentity\}

```ts
bindIdentity(executor, identity): Promise<void>;
```

Defined in: [rx/src/AiaoRx.ts:770](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L770)

**`Internal`**

在调用方的事务里把本地库绑定给 `identity`（US-035）：库已绑定这个身份就不写

#### Parameters

| Parameter  | Type                                                               | Description                                                                                                                      |
| ---------- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `executor` | [`TransactionExecutor`](/api/rx/interfaces/TransactionExecutor.md) | 调用方事务的 executor；绑定行随这个事务一起提交或回滚                                                                            |
| `identity` | [`AiaoRxIdentity`](/api/rx/interfaces/AiaoRxIdentity.md)           | 要绑定的身份；同步插件在没有声明 [AiaoRxOptions.identity](/api/rx/interfaces/AiaoRxOptions.md#identity) 时传第一次同步的会话身份 |

#### Returns

`Promise`&lt;`void`&gt;

#### Throws

`AiaoRxIdentityMismatchError` 库已绑定别的身份，一行不写

#### Throws

`AiaoRxError` 身份不是两个非空字符串

#### Remarks

与打开既有库时的就地绑定同一份写法、同一组行（竞争行 + 绑定行），之后带声明打开时由打开守卫核对。
同步插件只写自己那一行绑定的话，应用之后改为声明身份打开同一个库，打开守卫看不到绑定，会把装着
上一个身份数据的库就地绑给打开它的那个身份（RV-01a2118227d9715ab33e8ef2556bb4b6）。

---

### branchMaterializationSource() \{#branchmaterializationsource\}

```ts
branchMaterializationSource(source, scope?): this;
```

Defined in: [rx/src/AiaoRx.ts:979](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L979)

登记 metadata-only 分支的首次物化来源

#### Parameters

| Parameter | Type                                                                               | Description                                                                                   |
| --------- | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `source`  | [`BranchMaterializationSource`](/api/rx/interfaces/BranchMaterializationSource.md) | 物化来源，见 [BranchMaterializationSource](/api/rx/interfaces/BranchMaterializationSource.md) |
| `scope?`  | [`LifecycleScope`](/api/utils/classes/LifecycleScope.md)                           | 传入时，本次登记会随作用域释放而撤销；不传则永久有效                                          |

#### Returns

`this`

#### Throws

Error 这条连接上已经登记了另一个来源

#### Remarks

形状与 [AiaoRx.queryCacheOutbox](#querycacheoutbox) 相同（身份守卫撤销、写槽放在 `setup` 里），多一道
冲突检查：一条连接**至多一个**来源。两个来源意味着同一条分支可以被两份互不相识的快照
各物化一次，所以后到的那个当场抛错，而不是静默顶掉前一个；同一个来源重复登记是幂等的。

官方同步插件在每个连接期的 `install` 里登记：断连时随作用域撤销，重连时重新登记，
重复 `use()` 由插件去重、走不到第二次登记。业务代码不需要调它。

#### Example

```typescript
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';

rx.use(aiaoRxPluginSync); // 装配时自动登记
```

---

### broadcastCapabilityEnabled() \{#broadcastcapabilityenabled\}

```ts
broadcastCapabilityEnabled(capability): void;
```

Defined in: [rx/src/AiaoRx.ts:1658](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L1658)

通知同源的其他连接：某个能力刚在本连接上被启用（FR-037）。

#### Parameters

| Parameter    | Type     | Description                                           |
| ------------ | -------- | ----------------------------------------------------- |
| `capability` | `string` | 能力名，与 `AiaoRxSystemContribution.capability` 同值 |

#### Returns

`void`

#### Remarks

能力位只在**连接期**读一次（见 [AiaoRxSystemContribution.bootstrapExisting](/api/rx/interfaces/AiaoRxSystemContribution.md#bootstrapexisting)），
于是「A 启用、B 早已连上」这一种排列下，B 此后的每一次写都绕开该能力，**一条错误都不会有**。
本方法就是那条补齐用的通道：启用方发一次，同源的其他连接收到
[CAPABILITY\_ENABLED\_EVENT](/api/rx/variables/CAPABILITY_ENABLED_EVENT.md) 后自行接通。

**只覆盖同源的 BroadcastChannel 可达范围。** 跨进程（Electron 主/渲染、Tauri、Node 多进程）
与 `multiInstance: false` 的实例收不到 —— 那两种情形由能力插件自己的自愈路径收窄，
见 `git show f9528e8f:specs/001-working-tree-commits/threat-model.md` §6。

发起方自己收不到这条事件（网关按 `clientId` 忽略自己发的消息），这是对的：
它在 `enable()` 里已经同步接通过了，再收一次只会让接通发生两遍。

网关未启用（`multiInstance: false`）时是无操作，不抛。

---

### connect() \{#connect\}

#### Call Signature

```ts
connect<K>(adapterName): Promise<AiaoRxAdapters[K]>;
```

Defined in: [rx/src/AiaoRx.ts:1175](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L1175)

连接适配器

首次 `connect()` 会在异步引导前同步调用 `init()`，先安装已登记的插件再初始化实体。
贡献仓储或带系统贡献的插件必须先 `use()` 再连接；普通插件仍允许连接后安装。

同名适配器正在拆卸（`disconnect()` / `disconnectAll()` 已开始、尚未拆完）时，等这次拆卸结束再
重新引导一条新连接，不交出正在关闭的旧实例。

##### Type Parameters

| Type Parameter                                      |
| --------------------------------------------------- |
| <a id="type-parameter-k"></a> `K` _extends_ `never` |

##### Parameters

| Parameter     | Type | Description |
| ------------- | ---- | ----------- |
| `adapterName` | `K`  | 适配器名称  |

##### Returns

`Promise`&lt;[`AiaoRxAdapters`](/api/rx/interfaces/AiaoRxAdapters.md)\[`K`\]&gt;

返回连接的适配器实例

##### Throws

引导期间被 `disconnect()` / `disconnectAll()` 中止时抛出（见 AiaoRx.#connect\_epochs）

#### Call Signature

```ts
connect(adapterName): Promise<IAiaoRxAdapter>;
```

Defined in: [rx/src/AiaoRx.ts:1176](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L1176)

连接适配器

首次 `connect()` 会在异步引导前同步调用 `init()`，先安装已登记的插件再初始化实体。
贡献仓储或带系统贡献的插件必须先 `use()` 再连接；普通插件仍允许连接后安装。

同名适配器正在拆卸（`disconnect()` / `disconnectAll()` 已开始、尚未拆完）时，等这次拆卸结束再
重新引导一条新连接，不交出正在关闭的旧实例。

##### Parameters

| Parameter     | Type                | Description |
| ------------- | ------------------- | ----------- |
| `adapterName` | `string` & `object` | 适配器名称  |

##### Returns

`Promise`&lt;[`IAiaoRxAdapter`](/api/rx/interfaces/IAiaoRxAdapter.md)&gt;

返回连接的适配器实例

##### Throws

引导期间被 `disconnect()` / `disconnectAll()` 中止时抛出（见 AiaoRx.#connect\_epochs）

---

### destroy() \{#destroy\}

```ts
destroy(): Promise<void>;
```

Defined in: [rx/src/AiaoRx.ts:1581](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L1581)

终态销毁：断开全部适配器，再释放**跟随实例**而不是连接纪元的那部分资源。

#### Returns

`Promise`&lt;`void`&gt;

#### Remarks

与 [AiaoRx.disconnectAll](#disconnectall) 分成两个出口，因为两者的复位语义相反。`disconnectAll()`
走 `#shutdown()`，把实例复位成「可重新 `init()`」；而 [AiaoRx.reachability](#reachability) 与
[AiaoRx.syncState](#syncstate) 按设计**不跟随连接纪元**——网络不会因为某个适配器断开而重置，
面板也要在断连期间继续显示「离线、待推 N 条」。于是它们只能在这里释放：
`reachability` 自己攥着退避定时器和两条长活的 subject；宿主上那对
`online` / `offline` 监听自 US-025 D2 起改成按需挂（`watch()` 引用计数，
目前唯一的持有者是 `@aiao/rx-plugin-sync` 的作用域）。没有终态出口的话，
一个退避中的实例会把定时器连同自己一起吊住，多实例 / HMR / 测试按实例数线性累积。

幂等；不必先调 `disconnectAll()`，它自己会断干净。销毁后 `init()` 抛错、
`connect()` reject（见 [AiaoRx.init](#init)），实例不可复用。

#### Example

```typescript
// 组件卸载 / 进程退出时
await rx.destroy();
```

---

### disconnect() \{#disconnect\}

```ts
disconnect(adapterName): Promise<void>;
```

Defined in: [rx/src/AiaoRx.ts:1456](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L1456)

断开适配器连接

仅断开指定适配器；只有当所有**已连接**的适配器都已断开时，才执行全局拆卸
（插件、网关、versionManager 与初始化状态）。避免单适配器断开误拆全局资源。

该适配器的 `connect()` 还在引导中时，本方法会作废它：那条链在下一个 await 边界以
中止错误 reject，而不是在拆完之后把适配器标回已连接。作废是同步的，不等它落地
（理由见 AiaoRx.#invalidate\_connect）。

同一份实例的并发 `disconnect()` 共用一次拆卸；拆卸途中被 `disconnectAll()` 接管时，
本次调用不再关第二次，也不清理之后新建的连接。

#### Parameters

| Parameter     | Type                | Description |
| ------------- | ------------------- | ----------- |
| `adapterName` | `string` & `object` | 适配器名称  |

#### Returns

`Promise`&lt;`void`&gt;

---

### disconnectAll() \{#disconnectall\}

```ts
disconnectAll(): Promise<void>;
```

Defined in: [rx/src/AiaoRx.ts:1554](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L1554)

断开全部适配器并执行全局拆卸。

与 [AiaoRx.disconnect](#disconnect) 同口径：先作废所有在飞的 `connect()`，它们会以中止错误
reject。不作废的话，它们会在 `#shutdown()` 之后醒来，把刚清空的已连接集合重新填上。

还在工厂里的适配器会等它结算，建出来的实例一并断开。

#### Returns

`Promise`&lt;`void`&gt;

#### Throws

在飞的适配器工厂、全局拆卸或某个适配器的 `disconnect()` 失败时抛出最先出现的那个错误；
抛出时拆卸已经全部走完，不会因为其中一处失败而留下没断开的适配器

#### Remarks

拆卸期间对同名适配器的 `connect()` 等这次拆卸结束再重新引导（见 [AiaoRx.connect](#connect)）。

与进行中的单点 `disconnect()` 或另一次 `disconnectAll()` 重叠时，全局停机（含插件销毁）与同一个
实例的 `adapter.disconnect()` 都只发生一次，后到的调用方等那一次结束，拿到同一个结果。

---

### dispatchEvent() \{#dispatchevent\}

```ts
dispatchEvent(event): void;
```

Defined in: [rx/src/AiaoRx.ts:1670](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L1670)

#### Parameters

| Parameter | Type                                                 |
| --------- | ---------------------------------------------------- |
| `event`   | [`AiaoRxEvent`](/api/rx/type-aliases/AiaoRxEvent.md) |

#### Returns

`void`

---

### getAdapter() \{#getadapter\}

#### Call Signature

```ts
getAdapter<K>(adapterName): Promise<AiaoRxAdapters[K]>;
```

Defined in: [rx/src/AiaoRx.ts:1072](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L1072)

获取适配器实例

##### Type Parameters

| Type Parameter                                        |
| ----------------------------------------------------- |
| <a id="type-parameter-k-1"></a> `K` _extends_ `never` |

##### Parameters

| Parameter     | Type | Description |
| ------------- | ---- | ----------- |
| `adapterName` | `K`  | 适配器名称  |

##### Returns

`Promise`&lt;[`AiaoRxAdapters`](/api/rx/interfaces/AiaoRxAdapters.md)\[`K`\]&gt;

返回适配器实例的 Promise

##### Throws

当适配器未注册时抛出错误

#### Call Signature

```ts
getAdapter(adapterName): Promise<IAiaoRxAdapter>;
```

Defined in: [rx/src/AiaoRx.ts:1073](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L1073)

获取适配器实例

##### Parameters

| Parameter     | Type                | Description |
| ------------- | ------------------- | ----------- |
| `adapterName` | `string` & `object` | 适配器名称  |

##### Returns

`Promise`&lt;[`IAiaoRxAdapter`](/api/rx/interfaces/IAiaoRxAdapter.md)&gt;

返回适配器实例的 Promise

##### Throws

当适配器未注册时抛出错误

---

### getBranchMaterializationSource() \{#getbranchmaterializationsource\}

```ts
getBranchMaterializationSource():
  | BranchMaterializationSource
  | undefined;
```

Defined in: [rx/src/AiaoRx.ts:1158](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L1158)

取已登记的首次物化来源

#### Returns

\| [`BranchMaterializationSource`](/api/rx/interfaces/BranchMaterializationSource.md)
\| `undefined`

装了同步插件且处于连接期时是来源本身，否则 `undefined`

#### Remarks

`undefined` 交给工作树插件去抛 `branch_not_materialized`（`source_unavailable`）——
点名哪条分支这一层不知道。

---

### getPlugins() \{#getplugins\}

```ts
getPlugins(name): readonly IAiaoRxPlugin[];
```

Defined in: [rx/src/AiaoRx.ts:1061](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L1061)

按名字取已注册的插件实例。

#### Parameters

| Parameter | Type     | Description                                                           |
| --------- | -------- | --------------------------------------------------------------------- |
| `name`    | `string` | 插件的 [IAiaoRxPlugin.name](/api/rx/interfaces/IAiaoRxPlugin.md#name) |

#### Returns

readonly [`IAiaoRxPlugin`](/api/rx/interfaces/IAiaoRxPlugin.md)[]

同名候选全集的快照，按 [AiaoRx.use](#use) 顺序；没有则为空数组

#### Remarks

返回**数组**而不是单个实例：重名允许存在（D4），调用方要自己决定拿哪一个。插件工厂用它
做「我是不是已经装过了」的自检，比在数据库实例上挂自有属性再 `hasOwnProperty` 探测可靠 ——
那种门面属性是给使用者的，不是给探测用的，重命名门面就会把自检探空。

每次返回新数组：调用方往里推东西不会写回宿主索引。

---

### getQueryCacheEngine() \{#getquerycacheengine\}

```ts
getQueryCacheEngine():
  | QueryCacheEngineFactory
  | undefined;
```

Defined in: [rx/src/AiaoRx.ts:1132](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L1132)

取已注册的 QueryCache 读引擎工厂

#### Returns

\| [`QueryCacheEngineFactory`](/api/rx/interfaces/QueryCacheEngineFactory.md)
\| `undefined`

装了插件时是工厂本身，否则 `undefined`

#### Remarks

`undefined` 是有意暴露出来的：调用方要自己抛 [AiaoRxMissingPluginError](/api/rx/classes/AiaoRxMissingPluginError.md)，
而不是在这里代抛 —— `connect()` 的启动护栏要点名**具体哪个实体**，这一层不知道。

---

### getQueryCacheOutbox() \{#getquerycacheoutbox\}

```ts
getQueryCacheOutbox():
  | QueryCacheOutboxProvider
  | undefined;
```

Defined in: [rx/src/AiaoRx.ts:1145](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L1145)

取已注册的查询出站队列提供者

#### Returns

\| [`QueryCacheOutboxProvider`](/api/rx/interfaces/QueryCacheOutboxProvider.md)
\| `undefined`

装了插件时是提供者本身，否则 `undefined`

#### Remarks

与 [AiaoRx.getQueryCacheEngine](#getquerycacheengine) 同理，`undefined` 交给调用方去抛
[AiaoRxMissingPluginError](/api/rx/classes/AiaoRxMissingPluginError.md) —— 点名哪个实体这一层不知道。

---

### getRepositoryConfig() \{#getrepositoryconfig\}

```ts
getRepositoryConfig(repositoryName):
  | IRepositoryConfig<RepositoryInstance<EntityType>>
  | undefined;
```

Defined in: [rx/src/AiaoRx.ts:1105](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L1105)

获取 Repository 配置

#### Parameters

| Parameter        | Type     | Description     |
| ---------------- | -------- | --------------- |
| `repositoryName` | `string` | Repository 名称 |

#### Returns

\| [`IRepositoryConfig`](/api/rx/interfaces/IRepositoryConfig.md)&lt;[`RepositoryInstance`](/api/rx/interfaces/RepositoryInstance.md)&lt;[`EntityType`](/api/rx/type-aliases/EntityType.md)&gt;&gt;
\| `undefined`

Repository 配置对象，如果不存在返回 undefined

---

### getRepositoryNames() \{#getrepositorynames\}

```ts
getRepositoryNames(): string[];
```

Defined in: [rx/src/AiaoRx.ts:1119](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L1119)

列出当前已注册的 Repository 名称

#### Returns

`string`[]

按注册顺序排列的仓储名数组

#### Remarks

给报错用的。实体声明的 `repository` 找不到时，只说「没找到」等于让人猜是拼错了
还是插件没装；列出当前有什么，调用方一眼看得出缺的是哪一类。核心自身只注册
`Repository`，其余全由插件在 `install()` 里挂上来。

---

### init() \{#init\}

```ts
init(): void;
```

Defined in: [rx/src/AiaoRx.ts:786](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L786)

初始化实例：装配插件、拉起 Schema / Entity / Version 管理器、开网关与事件系统。

幂等：已初始化时直接返回。`connect()` 会在同步段自行调用它，通常无需手动调用。

#### Returns

`void`

#### Throws

实例正处于 `#shutdown()` 的拆卸窗口内时抛出。

#### Remarks

任一管理器初始化抛错都会把初始化标志、插件登记与连接作用域一并回滚，
调用方修好问题后重新 `init()` 能真正重跑剩余步骤，而不是被半套状态挡住。

---

### invalidateRemoteEntity() \{#invalidateremoteentity\}

```ts
invalidateRemoteEntity(entity, namespace?): void;
```

Defined in: [rx/src/AiaoRx.ts:1634](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L1634)

上报「远端某个实体的数据已变」（US-023）。

供宿主在自己的推送通道（WebSocket / SSE / 轮询）收到变更通知时调用。
使用 `SyncType.QueryCache` 的仓储会据此丢掉该实体的同步记忆，并重跑所有
依赖它的活查询 —— 重跑会回远端重新取一次权威数据。

#### Parameters

| Parameter    | Type     | Default value | Description                                                  |
| ------------ | -------- | ------------- | ------------------------------------------------------------ |
| `entity`     | `string` | `undefined`   | 实体名，即 `@Entity({ name })`；未注册的名字是无操作，不抛错 |
| `namespace?` | `string` | `'public'`    | 命名空间，默认 `'public'`（与 `@Entity` 的默认值一致）       |

#### Returns

`void`

#### Remarks

**签名里没有任何位置能承载行数据，这是有意的。** 推送通道给的行体不经
`fetchMetadata` 比对，直接写进本地缓存会让「本地有一份没人验证过的值」
变成常态；本方法只负责让缓存失效，权威值一律由重跑时的拉取决定。

事件不跨标签页转发：每个标签页的宿主各自会收到推送，转发只会让同一次
变更在 N 个标签页里被放大成 N 次远端拉取。

#### Example

```typescript
socket.on('changed', ({ entity }) => rx.invalidateRemoteEntity(entity));
```

---

### mountWorktreeTableSet() \{#mountworktreetableset\}

```ts
mountWorktreeTableSet(tableSet): Promise<void>;
```

Defined in: [rx/src/AiaoRx.ts:1479](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L1479)

换挂一套业务表（US-314 B1.4）：此后本实例的读写都落在这套表上，当前分支是它持有的那条分支。

#### Parameters

| Parameter  | Type                                                      | Description                                                                                     |
| ---------- | --------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `tableSet` | [`WorktreeTableSet`](/api/rx/classes/WorktreeTableSet.md) | 要挂的表集；给 [WorktreeTableSet.MAIN](/api/rx/classes/WorktreeTableSet.md#main) 即挂回主检出位 |

#### Returns

`Promise`&lt;`void`&gt;

#### Throws

[AiaoRxError](/api/rx/classes/AiaoRxError.md) 影子表集没有持有任何分支时（检出位还没打开，或已经关掉）

#### Remarks

一个实例同一时刻只挂一套表。换挂在适配器的事务队列里完成，与在飞的读写串行：排在它前面的事务按旧那一套跑完，
排在后面的一律按新的一套。换完清掉实体身份缓存（同一个 id 在两套表里是两份数据），并让全部活查询重跑——
订阅原样保留，发出的是新那套表里的结果。

「持有」按 [WorktreeTableSet.heldBranchWhere](/api/rx/classes/WorktreeTableSet.md#heldbranchwhere) 核对：没有持有分支的表集挂上之后连当前分支都读不出来。
表集本身（建表、写持有键、播种）由打开检出位的流程准备，这里只管挂。

---

### notifyWorktreeTableSetCreated() \{#notifyworktreetablesetcreated\}

```ts
notifyWorktreeTableSetCreated(executor, tableSet): Promise<void>;
```

Defined in: [rx/src/AiaoRx.ts:1506](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L1506)

一套可写检出位的表刚建好：在建它的那笔事务里，按 `use()` 的顺序调各插件的 `worktreeTableSet.created`（US-314 B2.5，见 `WorktreeTableSetHooks`）。

#### Parameters

| Parameter  | Type                                                               | Description            |
| ---------- | ------------------------------------------------------------------ | ---------------------- |
| `executor` | [`TransactionExecutor`](/api/rx/interfaces/TransactionExecutor.md) | 建表的那笔事务         |
| `tableSet` | [`WorktreeTableSet`](/api/rx/classes/WorktreeTableSet.md)          | 刚建好、播完种的那套表 |

#### Returns

`Promise`&lt;`void`&gt;

#### Remarks

插件在业务表上建的附属对象（全文索引这类）要在每套影子表上各有一份。任一插件抛错整笔回滚：检出位要么连同这些
附属对象一起建好，要么一处不留。由建表集的一方（工作树插件的 `checkouts.add()`）在 `createWorktreeTableSet` 之后调。

---

### queryCacheEngine() \{#querycacheengine\}

```ts
queryCacheEngine(factory, scope?): this;
```

Defined in: [rx/src/AiaoRx.ts:914](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L914)

注册 QueryCache 读引擎工厂

#### Parameters

| Parameter | Type                                                                       | Description                                                                           |
| --------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `factory` | [`QueryCacheEngineFactory`](/api/rx/interfaces/QueryCacheEngineFactory.md) | 引擎工厂，见 [QueryCacheEngineFactory](/api/rx/interfaces/QueryCacheEngineFactory.md) |
| `scope?`  | [`LifecycleScope`](/api/utils/classes/LifecycleScope.md)                   | 传入时，本次注册会随作用域释放而撤销；不传则永久有效                                  |

#### Returns

`this`

#### Remarks

形状逐条对齐 [AiaoRx.repository](#repository)：撤销按**工厂对象身份**守卫（释放时槽里已换成
别人的工厂，说明有更晚的注册覆盖了本次，此时什么都不做），且**写槽这一步本身**放在
`acquire()` 的 `setup` 里 —— 作用域已不是 `active` 时 `acquire()` 同步抛且不执行
`setup`，注册于是也不发生，不会留下一条没人能撤销的孤儿登记。

与门面轴的 `repository()` 的区别只在被登记的东西：那一条决定 `getRepository(E)` 的
公开面，这一条只填 `SyncType.QueryCache` 的读实现，不改任何公开面。

#### Example

```typescript
import { aiaoRxPluginQueryCache } from '@aiao/rx-plugin-querycache';

rx.use(aiaoRxPluginQueryCache);
```

---

### queryCacheOutbox() \{#querycacheoutbox\}

```ts
queryCacheOutbox(provider, scope?): this;
```

Defined in: [rx/src/AiaoRx.ts:945](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L945)

注册查询出站队列提供者

#### Parameters

| Parameter  | Type                                                                         | Description                                                                                   |
| ---------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `provider` | [`QueryCacheOutboxProvider`](/api/rx/interfaces/QueryCacheOutboxProvider.md) | 出站队列提供者，见 [QueryCacheOutboxProvider](/api/rx/interfaces/QueryCacheOutboxProvider.md) |
| `scope?`   | [`LifecycleScope`](/api/utils/classes/LifecycleScope.md)                     | 传入时，本次注册会随作用域释放而撤销；不传则永久有效                                          |

#### Returns

`this`

#### Remarks

形状与 [AiaoRx.queryCacheEngine](#querycacheengine) 逐条相同（身份守卫撤销、写槽放在 `setup` 里）。

分成两个注册口而不是让 sync 插件把两样东西一起交上来：出站队列随 sync 插件走，
读引擎随 querycache 插件走，两个包各自登记各自的那一半，谁都不必认识对方。

#### Example

```typescript
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';

rx.use(aiaoRxPluginSync);
```

---

### removeEventListener() \{#removeeventlistener\}

```ts
removeEventListener<T>(type, listener): void;
```

Defined in: [rx/src/AiaoRx.ts:1666](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L1666)

#### Type Parameters

| Type Parameter                                                                                               |
| ------------------------------------------------------------------------------------------------------------ |
| <a id="type-parameter-t-1"></a> `T` _extends_ keyof [`AiaoRxEventMap`](/api/rx/interfaces/AiaoRxEventMap.md) |

#### Parameters

| Parameter  | Type                                                                                                                            |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `type`     | `T`                                                                                                                             |
| `listener` | [`EventListener`](/api/rx/type-aliases/EventListener.md)&lt;[`AiaoRxEventMap`](/api/rx/interfaces/AiaoRxEventMap.md)\[`T`\]&gt; |

#### Returns

`void`

---

### repository() \{#repository\}

```ts
repository<RT>(
   repositoryName,
   config,
   scope?
): this;
```

Defined in: [rx/src/AiaoRx.ts:875](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L875)

注册 Repository
统一接口，所有 repository 配置存储在 AiaoRx 中

#### Type Parameters

| Type Parameter                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| <a id="type-parameter-rt"></a> `RT` _extends_ [`RepositoryInstance`](/api/rx/interfaces/RepositoryInstance.md)&lt;[`EntityType`](/api/rx/type-aliases/EntityType.md)&gt; |

#### Parameters

| Parameter        | Type                                                                       | Description                                                          |
| ---------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `repositoryName` | `string`                                                                   | Repository 名称                                                      |
| `config`         | [`IRepositoryConfig`](/api/rx/interfaces/IRepositoryConfig.md)&lt;`RT`&gt; | Repository 配置对象                                                  |
| `scope?`         | [`LifecycleScope`](/api/utils/classes/LifecycleScope.md)                   | 传入时，本次注册会随作用域释放而撤销；不传则永久有效（与改造前一致） |

#### Returns

`this`

#### Remarks

撤销按**配置对象身份**守卫：释放时表里已经换成别人的配置，说明有更晚的注册覆盖了本次，
此时什么都不做——否则先装后卸的插件会把后来者的注册一并删掉。

传了 `scope` 时**写表这一步本身**就在 `setup` 里：作用域已不是 `active` 时
`acquire()` 同步抛且不执行 `setup`，注册于是也不发生。写在 `acquire()` 之外的话，
这条注册会留在表里而没有任何人能撤销它——正是本原语「setup 抛错时这一条不进清单」
要杜绝的那种孤儿。

---

### use() \{#use\}

```ts
use<Options>(plugin, options?): AiaoRx;
```

Defined in: [rx/src/AiaoRx.ts:1031](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L1031)

安装插件

`init()` 之前注册的插件在 `init()` 时统一安装；
普通插件在 `init()` 之后注册会立即安装，保证与 `shutdown` 时的 destroy 对称。
贡献仓储的插件必须在 `init()` 之前 `use()`，否则实体按旧的仓储注册表初始化。
带系统贡献的插件也必须在 `init()` 之前登记，晚装会直接拒绝。
首次 `connect()` 会同步调用 `init()`，因此这两类插件必须在首次 `connect()` 前安装。

停机窗口（`disconnect()` / `disconnectAll()` 已开始拆卸、尚未拆完）内调用只**登记**，
安装推迟到下一次 `init()`——本纪元正在退场，往里装的东西没有对称的拆卸入口。
见 AiaoRx.#shutting\_down。

**安装**失败不从这里出去：同步 `install()` 失败只 `console.error`，异步或同步失败都会记入
安装 Promise，由后续 `connect()` 传播 —— 包括**同一个适配器的重复 `connect()`**：命中缓存
那一路也会补跑一趟安装等待，否则连上之后 `use()` 的插件失败就永远出不来（`use()` 同步返回
`this`，自己没有报错的出口）。

**规划期**错误则相反，同步从这里抛：依赖成环（[AiaoRxPluginDependencyCycleError](/api/rx/classes/AiaoRxPluginDependencyCycleError.md)）与
依赖歧义（[AiaoRxPluginAmbiguousDependencyError](/api/rx/classes/AiaoRxPluginAmbiguousDependencyError.md)）都在写进注册表**之前**判，抛出时本次
注册整个不发生。两者都是声明本身不自洽，等到 `connect()` 再报已经晚了 —— 而且调用方手里
并没有摘除插件的入口，让它落进注册表就等于永久毒化后面每一次 `init()`。

#### Type Parameters

| Type Parameter                                | Default type |
| --------------------------------------------- | ------------ |
| <a id="type-parameter-options"></a> `Options` | `never`      |

#### Parameters

| Parameter  | Type                                                        | Description  |
| ---------- | ----------------------------------------------------------- | ------------ |
| `plugin`   | [`Plugin`](/api/rx/type-aliases/Plugin.md)&lt;`Options`&gt; | 插件构造函数 |
| `options?` | `Options`                                                   | 插件选项     |

#### Returns

`AiaoRx`

返回 AiaoRx 实例，支持链式调用

#### Throws

[AiaoRxPluginDependencyCycleError](/api/rx/classes/AiaoRxPluginDependencyCycleError.md) 加入本插件后依赖图成环

#### Throws

[AiaoRxPluginAmbiguousDependencyError](/api/rx/classes/AiaoRxPluginAmbiguousDependencyError.md) 某个被注入的插件名有多个候选

---

### worktreeTableSetFingerprint() \{#worktreetablesetfingerprint\}

```ts
worktreeTableSetFingerprint(tableSet): string;
```

Defined in: [rx/src/AiaoRx.ts:1523](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRx.ts#L1523)

一套可写检出位的表的指纹（US-314 B2.6）：成员实体的结构指纹（[WorktreeTableSet.schemaFingerprintOf](/api/rx/classes/WorktreeTableSet.md#schemafingerprintof)，
含本实例给成员的存储声明 `entityStorage`），并上各插件建表集钩子的指纹（`WorktreeTableSetHooks.fingerprint`）。

#### Parameters

| Parameter  | Type                                                      | Description                    |
| ---------- | --------------------------------------------------------- | ------------------------------ |
| `tableSet` | [`WorktreeTableSet`](/api/rx/classes/WorktreeTableSet.md) | 那套表；只看它的成员，不看后缀 |

#### Returns

`string`

64 位十六进制 SHA-256

#### Remarks

开检出位时记在登记行上，挂上时不符就整套重建：实体结构变了，或插件建在表上的附属对象变了（全文索引的分词版本这类），
旧的那套表都对不上了。插件按名字排序，`use()` 的顺序不影响它。
