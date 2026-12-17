# AiaoRxAdapterPGlite

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:179](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L179)

AiaoRx PGlite 适配器

基于 PGlite（WebAssembly PostgreSQL）的本地存储适配器
提供完整的关系型数据库功能，包括：

- 实体持久化和查询
- 事务管理
- 分支管理（用于多版本数据管理）
- 变更历史追踪

## Extends

- [`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md)

## Implements

- [`IAiaoRxAdapter`](/api/rx/interfaces/IAiaoRxAdapter.md)

## Constructors

### Constructor

```ts
new AiaoRxAdapterPGlite(rx, options): AiaoRxAdapterPGlite;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:271](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L271)

#### Parameters

| Parameter | Type                                                                              |
| --------- | --------------------------------------------------------------------------------- |
| `rx`      | [`AiaoRx`](/api/rx/classes/AiaoRx.md)                                             |
| `options` | [`PGliteClientOptions`](/api/rx-adapter-pglite/interfaces/PGliteClientOptions.md) |

#### Returns

`AiaoRxAdapterPGlite`

#### Overrides

[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md).[`constructor`](/api/rx/classes/AiaoRxAdapterLocalBase.md#constructor)

## Properties

### changeErrors$ \{#changeerrors\}

```ts
readonly changeErrors$: Observable<Error>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:241](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L241)

PGlite NOTIFY 变更处理错误流。

#### Remarks

与适配器实例同寿命：断开不会让它完成，同一实例重连后的管线失败照样从这里发出，
订阅者不必因为重连而重新订阅。

---

### name \{#name\}

```ts
name: string = ADAPTER_NAME;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:232](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L232)

适配器名称

#### Implementation of

[`IAiaoRxAdapter`](/api/rx/interfaces/IAiaoRxAdapter.md).[`name`](/api/rx/interfaces/IAiaoRxAdapter.md#name)

---

### repository\_cache \{#repository_cache\}

```ts
protected readonly repository_cache: Map<EntityType, RepositoryInstance<EntityType>>;
```

Defined in: packages/rx/dist/rx-adapter.d.ts:351

#### Inherited from

[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md).[`repository_cache`](/api/rx/classes/AiaoRxAdapterLocalBase.md#repository_cache)

---

### repository\_map \{#repository_map\}

```ts
protected readonly repository_map: Map<string, AdapterRepositoryConstructor<AiaoRxAdapterPGlite, RepositoryInstance<EntityType>>>;
```

Defined in: packages/rx/dist/rx-adapter.d.ts:350

#### Inherited from

[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md).[`repository_map`](/api/rx/classes/AiaoRxAdapterLocalBase.md#repository_map)

---

### rx \{#rx\}

```ts
readonly rx: AiaoRx;
```

Defined in: packages/rx/dist/rx-adapter.d.ts:349

#### Inherited from

[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md).[`rx`](/api/rx/classes/AiaoRxAdapterLocalBase.md#rx)

## Accessors

### encryption \{#encryption\}

#### Get Signature

```ts
get encryption(): AdapterEncryptionFacade;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:251](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L251)

##### Returns

[`AdapterEncryptionFacade`](/api/rx-adapter-pglite/interfaces/AdapterEncryptionFacade.md)

---

### encryptionContext \{#encryptioncontext\}

#### Get Signature

```ts
get encryptionContext(): EncryptionContext;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:243](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L243)

##### Returns

[`EncryptionContext`](/api/rx-adapter-pglite/interfaces/EncryptionContext.md)

---

### tableSet \{#tableset\}

#### Get Signature

```ts
get tableSet(): WorktreeTableSet;
```

Defined in: packages/rx/dist/rx-adapter.d.ts:413

本实例挂的那一套业务表（US-314 库内影子表）

##### Remarks

存在 AiaoRx 实例上（[AiaoRx.worktreeTableSet](/api/rx/classes/AiaoRx.md#worktreetableset-1)），这里只是转读：一个实例同一时刻只挂一套表，
适配器再存一份就是第二份真相。读写业务表的 SQL 都按它解析物理名；系统表、QueryCache 这类没有副本的实体
无论挂哪一套都落主表集。

##### Returns

[`WorktreeTableSet`](/api/rx/classes/WorktreeTableSet.md)

#### Inherited from

[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md).[`tableSet`](/api/rx/classes/AiaoRxAdapterLocalBase.md#tableset)

---

### workingTreeCaptureHook \{#workingtreecapturehook\}

#### Get Signature

```ts
get workingTreeCaptureHook():
  | WorkingTreeCaptureHook
  | undefined;
```

Defined in: packages/rx/dist/rx-adapter.d.ts:381

**`Internal`**

捕获运行时；未启用提交能力的库上恒为 `undefined`。

##### Returns

\| [`WorkingTreeCaptureHook`](/api/rx/interfaces/WorkingTreeCaptureHook.md)
\| `undefined`

#### Inherited from

[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md).[`workingTreeCaptureHook`](/api/rx/classes/AiaoRxAdapterLocalBase.md#workingtreecapturehook)

---

### workingTreeRawWriteContext \{#workingtreerawwritecontext\}

#### Get Signature

```ts
get workingTreeRawWriteContext(): RawWriteContext;
```

Defined in: packages/rx/dist/rx-adapter.d.ts:404

**`Internal`**

本适配器当前的 raw 写判定上下文（adapter-contract.md §2）

##### Remarks

`rawQuery?()` 是这张接口上的**可选方法**（见上方 `IAiaoRxAdapter`），核心包没法像四个挂载点
那样替适配器包住它——判定只能由各适配器自己的 `rawQuery` 实现调用 `gateRawWrite(sql, ctx, …)`。
那句调用要的 `ctx` 由这里交出来，于是六个适配器需要写对的只有「把它转给判定」这一句，
「能力位怎么算」「域从哪来」两个真正容易写歪的问题一次都不会落到它们头上。

能力位直接由**捕获运行时装没装上**决定，不另存一个布尔：运行时只在能力位为真时被装上
（`AiaoRx.connect()` 读到真、或 `workingTree.enable()` 刚翻开）。再存一份就是第二份真相，
而两份不同步的后果是单向的——门禁以为没开，raw 写全部放行。上下文对象本身在
`setWorkingTreeCaptureHook()` 里与运行时**同一句赋值**建好，不是每次取值新建：取值器在每条
raw 语句上都被调用，而它不含 per-call 状态。两个字段只在那一处一起变，「装了新运行时却
交出绑着旧运行时的闭包」因此不是一种可达状态。

交出去的是**判定入口本身**，不是判定要看的那些东西（域、列集、受信意图）。核心因此不必
复述捕获认什么，也就不存在「拷了一份域出来、插件后续登记的派生索引列只落进其中一份」这类
双份清单——判定自始至终在运行时手上那一份上跑。

##### Returns

[`RawWriteContext`](/api/rx/type-aliases/RawWriteContext.md)

#### Inherited from

[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md).[`workingTreeRawWriteContext`](/api/rx/classes/AiaoRxAdapterLocalBase.md#workingtreerawwritecontext)

## Methods

### adoptWorktreeEncryption() \{#adoptworktreeencryption\}

```ts
adoptWorktreeEncryption(source): void;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:349](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L349)

沿用主库适配器的密钥环（只读检出位，US-313）。

#### Parameters

| Parameter | Type                                                               | Description          |
| --------- | ------------------------------------------------------------------ | -------------------- |
| `source`  | [`LocalAiaoRxAdapter`](/api/rx/type-aliases/LocalAiaoRxAdapter.md) | 主库的 PGlite 适配器 |

#### Returns

`void`

#### Throws

[AiaoRxAdapterPGliteError](/api/rx-adapter-pglite/classes/AiaoRxAdapterPGliteError.md) `source` 不是 PGlite 适配器

#### Overrides

[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md).[`adoptWorktreeEncryption`](/api/rx/classes/AiaoRxAdapterLocalBase.md#adoptworktreeencryption)

---

### backup() \{#backup\}

```ts
backup(sink, options?): Promise<AiaoRxBackupResult>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:973](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L973)

把整个数据库写成一份可恢复的归档。

#### Parameters

| Parameter  | Type                                                               | Description                            |
| ---------- | ------------------------------------------------------------------ | -------------------------------------- |
| `sink`     | `WritableStream`&lt;`Uint8Array`&lt;`ArrayBufferLike`&gt;&gt;      | 输出流；成功时被 close，失败时被 abort |
| `options?` | [`AiaoRxBackupOptions`](/api/rx/interfaces/AiaoRxBackupOptions.md) | 取消信号与排队时限                     |

#### Returns

`Promise`&lt;[`AiaoRxBackupResult`](/api/rx/interfaces/AiaoRxBackupResult.md)&gt;

结束标记（条目数、字节数、SHA-256）与 manifest；输出流 close 已完成

#### Remarks

快照在 adapter 的串行队列里、以 PGlite 独占锁 + `CHECKPOINT` 取得，所以归档与某一次事务提交
边界一致。**整个写出过程都占着数据库**：输出流有背压时（慢速磁盘、网络上传），这段时间内的
读写都会排队，调用方应把输出接到足够快的目标上。在本 adapter 的事务回调里调用会等待自己，
直到 `lockTimeoutMs` 后报 `lock_timeout`。

归档包含整个数据目录（业务表、系统表、keyring 的密文），加密列保持密文，不需要解锁。
目前支持 `memory` 与 `idb://` 存储，以及覆写了 [backupStorage](#backupstorage) 的桌面代理子类；
OPFS-AHP（Worker）报 `unsupported_combination`。
`idb://` 存储同时被其他连接（同页面另一个实例、其他标签页或 Worker）打开时报 `target_busy`：
每个连接各有一份内存视图，本连接的快照看不到它们的提交。

#### Throws

AiaoRxBackupError `unsupported_combination` / `target_busy` / `lock_timeout` / `aborted` / `io_error` / `storage_full`

#### Example

```typescript
const handle = await showSaveFilePicker({ suggestedName: 'notes.rx-backup' });
const result = await adapter.backup(await handle.createWritable());
console.log(result.sha256);
```

---

### backupExtensions() \{#backupextensions\}

```ts
protected backupExtensions(): Promise<readonly string[]>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:1093](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L1093)

备份 manifest 记录的扩展名（已排序）。

#### Returns

`Promise`&lt;readonly `string`[]&gt;

扩展名

#### Remarks

默认取 adapter 选项里注册的扩展；桌面代理子类覆写为 host 运行时实际加载的扩展。

---

### backupStorage() \{#backupstorage\}

```ts
protected backupStorage(): string;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:1080](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L1080)

备份 manifest 记录的存储后端。

#### Returns

`string`

存储后端标识

#### Remarks

默认按 `dataDir` 解析，只接受 `memory` 与 `idb://`；桌面代理子类覆写为 host 上的目录存储。
在排队与连接之前调用，不支持的存储不会占用数据库。

#### Throws

AiaoRxBackupError `unsupported_combination` 当前存储不支持备份

---

### bootstrapTransaction() \{#bootstraptransaction\}

```ts
bootstrapTransaction<T>(transactionFun, transactionLog?): Promise<Awaited<ReturnType<T>>>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:928](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L928)

**`Internal`**

引导期事务：跳过就绪门。仅限 `AiaoRx.connect()` 链路。

#### Type Parameters

| Type Parameter                                                                                         |
| ------------------------------------------------------------------------------------------------------ |
| <a id="type-parameter-t"></a> `T` _extends_ [`TransactionFun`](/api/rx/type-aliases/TransactionFun.md) |

#### Parameters

| Parameter         | Type      | Default value |
| ----------------- | --------- | ------------- |
| `transactionFun`  | `T`       | `undefined`   |
| `transactionLog?` | `boolean` | `true`        |

#### Returns

`Promise`&lt;`Awaited`&lt;`ReturnType`&lt;`T`&gt;&gt;&gt;

#### Overrides

[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md).[`bootstrapTransaction`](/api/rx/classes/AiaoRxAdapterLocalBase.md#bootstraptransaction)

---

### canDropStorage() \{#candropstorage\}

```ts
canDropStorage(): boolean;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:361](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L361)

按当前数据目录，`dropStorage()` 删不删得掉本库（只读检出位建快照库之前问一次，US-313）。

#### Returns

`boolean`

内存与 `idb://` 为 `true`；其余数据目录为 `false`

#### Overrides

[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md).[`canDropStorage`](/api/rx/classes/AiaoRxAdapterLocalBase.md#candropstorage)

---

### checkEntityConstraints() \{#checkentityconstraints\}

```ts
checkEntityConstraints(EntityTypes): Promise<void>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:847](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L847)

只读漂移检查：元数据声明的存储约束与目录里的实际对象比对（US-030 AC#10）。

#### Parameters

| Parameter     | Type                                                 |
| ------------- | ---------------------------------------------------- |
| `EntityTypes` | [`EntityType`](/api/rx/type-aliases/EntityType.md)[] |

#### Returns

`Promise`&lt;`void`&gt;

#### Remarks

由核心在 `AiaoRx.connect()` 里、`reconcileEntityIndexes` 同一时机调用（用户迁移与
缺表补建之后）。比对 `ck_` CHECK、`uq_` 条件唯一索引、`ex_` 区间排他；不一致抛
AiaoRxConstraintDriftError。

#### Overrides

[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md).[`checkEntityConstraints`](/api/rx/classes/AiaoRxAdapterLocalBase.md#checkentityconstraints)

---

### completeBootstrap() \{#completebootstrap\}

```ts
completeBootstrap(): void;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:655](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L655)

**`Internal`**

关闭**引导窗**：`AiaoRx.connect()` 完成建表后调用一次。

#### Returns

`void`

#### Remarks

自带就绪门的适配器（SQLite family / PGlite）在引导窗内让 `query()` / `rawQuery()` /
`createTables()` 跳过就绪门 —— 那道门等的正是尚未 settle 的 `AiaoRx.connect()`。
本方法把状态翻到 `ready`，此后所有入口一律走正常的就绪等待。
没有就绪门的 adapter 保持默认的 no-op 实现。

#### Overrides

[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md).[`completeBootstrap`](/api/rx/classes/AiaoRxAdapterLocalBase.md#completebootstrap)

---

### connect() \{#connect\}

```ts
connect(): Promise<IAiaoRxAdapter>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:631](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L631)

连接到数据库

#### Returns

`Promise`&lt;[`IAiaoRxAdapter`](/api/rx/interfaces/IAiaoRxAdapter.md)&gt;

适配器实例

#### Implementation of

[`IAiaoRxAdapter`](/api/rx/interfaces/IAiaoRxAdapter.md).[`connect`](/api/rx/interfaces/IAiaoRxAdapter.md#connect)

---

### createClient() \{#createclient\}

```ts
protected createClient(): IPGliteClient;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:1055](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L1055)

创建底层客户端。子类覆写它即可换掉整条数据通路。

#### Returns

[`IPGliteClient`](/api/rx-adapter-pglite/interfaces/IPGliteClient.md)

尚未 `init()` 的客户端实例

#### Remarks

这是 US-208 桌面适配器唯一需要的接缝：Electron 下的客户端把 query/exec/transaction
转发给主进程的单实例 PGlite，其余生命周期与变更管线完全复用本类。返回的对象只需满足
[IPGliteClient](/api/rx-adapter-pglite/interfaces/IPGliteClient.md)；若它同时是变更事件源（见 [asPGliteChangeEventSource](/api/rx-adapter-pglite/functions/asPGliteChangeEventSource.md)），
`connect()` 会自动挂上 NOTIFY 监听，`disconnect()` 会解绑。

---

### createTables() \{#createtables\}

```ts
createTables<T>(EntityTypes, entities?): Promise<boolean>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:758](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L758)

创建数据库表。建表走引导链路，不能等就绪门。

#### Type Parameters

| Type Parameter                                                                                   |
| ------------------------------------------------------------------------------------------------ |
| <a id="type-parameter-t-1"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

#### Parameters

| Parameter     | Type                        | Description        |
| ------------- | --------------------------- | ------------------ |
| `EntityTypes` | `T`[]                       | 实体类型数组       |
| `entities?`   | `InstanceType`&lt;`T`&gt;[] | 初始化数据（可选） |

#### Returns

`Promise`&lt;`boolean`&gt;

是否成功创建

#### Remarks

变更触发器分两步：`create_tables_statements` 先按根分支生成（纯生成器，没有连接，读不到当前
分支），跑完之后再由本方法按库此刻停在的分支重挂一次。两步都在**同一个**事务里，外面看不到
中间态。合成一步要么让纯生成器长出一次数据库读，要么让调用方先读——而能读到答案的时刻恰好
在建表语句之后（见 readBranchIdForNewTables）。

重挂范围收窄到 `EntityTypes`，理由见 generateBranchTriggerSqlFor。

#### Overrides

[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md).[`createTables`](/api/rx/classes/AiaoRxAdapterLocalBase.md#createtables)

---

### createUncachedRepository() \{#createuncachedrepository\}

```ts
createUncachedRepository<T>(entity, host): IRepository<T>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:725](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L725)

**`Internal`**

新建绑定到 `host` 的仓库，不写入缓存。
事务作用域的仓库不能进 `#repository_cache`。

#### Type Parameters

| Type Parameter                                                                                   |
| ------------------------------------------------------------------------------------------------ |
| <a id="type-parameter-t-2"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

#### Parameters

| Parameter | Type                  |
| --------- | --------------------- |
| `entity`  | `T`                   |
| `host`    | `AiaoRxAdapterPGlite` |

#### Returns

[`IRepository`](/api/rx/interfaces/IRepository.md)&lt;`T`&gt;

---

### createWorktreeTableSet() \{#createworktreetableset\}

```ts
createWorktreeTableSet(
   executor,
   tableSet,
   seed
): Promise<void>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:793](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L793)

在调用方的事务里建一套可写检出位的表并播种（US-314 B1.5），做法见 `worktree/worktree-table-set.ts`。

#### Parameters

| Parameter  | Type                                                                 | Description                                    |
| ---------- | -------------------------------------------------------------------- | ---------------------------------------------- |
| `executor` | [`TransactionExecutor`](/api/rx/interfaces/TransactionExecutor.md)   | 本适配器上一个事务的执行器                     |
| `tableSet` | [`WorktreeTableSet`](/api/rx/classes/WorktreeTableSet.md)            | 要建的表集；成员由调用方定（版本化域里的实体） |
| `seed`     | [`WorktreeTableSetSeed`](/api/rx/interfaces/WorktreeTableSetSeed.md) | 持有分支与要叠上的增量                         |

#### Returns

`Promise`&lt;`void`&gt;

#### Throws

[AiaoRxAdapterPGliteError](/api/rx-adapter-pglite/classes/AiaoRxAdapterPGliteError.md) 给的是主表集、成员里有不记变更日志的实体、增量落在表集之外，或主表缺列时

#### Remarks

与 sqlite-core 的同名方法同口径。影子表集落在 `<命名空间>$<后缀>` 这个 schema 里（见 `getSchemaName`）。
不写持有键：打开检出位的流程在同一笔事务里自己写。

#### Overrides

[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md).[`createWorktreeTableSet`](/api/rx/classes/AiaoRxAdapterLocalBase.md#createworktreetableset)

---

### deleteByIds() \{#deletebyids\}

```ts
deleteByIds(entityName, ids): Observable<void>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:470](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L470)

QueryCache 按 id 批量删除；摘触发器、补事件的理由同 [upsertMany](#upsertmany)。

#### Parameters

| Parameter    | Type       |
| ------------ | ---------- |
| `entityName` | `string`   |
| `ids`        | `string`[] |

#### Returns

`Observable`&lt;`void`&gt;

#### Overrides

[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md).[`deleteByIds`](/api/rx/classes/AiaoRxAdapterLocalBase.md#deletebyids)

---

### disconnect() \{#disconnect\}

```ts
disconnect(): Promise<void>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:664](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L664)

断开数据库连接

清理资源并发送销毁信号。`changeErrors$` 不在这里完成，它跟随实例存活，见其说明。

#### Returns

`Promise`&lt;`void`&gt;

#### Implementation of

[`IAiaoRxAdapter`](/api/rx/interfaces/IAiaoRxAdapter.md).[`disconnect`](/api/rx/interfaces/IAiaoRxAdapter.md#disconnect)

---

### dispatchAfterCommit() \{#dispatchaftercommit\}

```ts
dispatchAfterCommit(event): void;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:575](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L575)

**`Internal`**

派一条随写入提交的事件。

#### Parameters

| Parameter | Type                                                 | Description |
| --------- | ---------------------------------------------------- | ----------- |
| `event`   | [`AiaoRxEvent`](/api/rx/type-aliases/AiaoRxEvent.md) | 事件        |

#### Returns

`void`

#### Remarks

在适配器自身上调用时，调用方的写入已经在它自己那笔事务里提交了，当场派。事务门面
（PGliteTransactionExecutor.adapter）把它换成挂到所属事务上：提交之后派、回滚丢弃——
PGlite 不派核心的事务事件，核心不会替它把事务里派的事件排队（INC-002）。

---

### dropStorage() \{#dropstorage\}

```ts
dropStorage(): Promise<void>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:376](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L376)

删掉本库的持久存储（只读检出位回收快照库，US-313）。

#### Returns

`Promise`&lt;`void`&gt;

#### Throws

[AiaoRxAdapterPGliteError](/api/rx-adapter-pglite/classes/AiaoRxAdapterPGliteError.md) 还连着、存储正被别的上下文持有，或存储不是 `memory` / `idb://`

#### Remarks

内存库断开即无，什么都不做。`idb://` 删 IndexedDB 库 `/pglite/<库名>`，再删标记库里这个存储的恢复标记与
世代计数——库删了、簿记留着，同名重建的库会被当成「有人恢复到一半」。断开时客户端已亲手关掉 IdbFs
那条连接（见 `idbConnectionOf`），这里的 `deleteDatabase` 才不会卡在 `blocked`。
位置不由库名推导的存储（`opfs-ahp://`、文件目录）不知道该删哪里，报不支持。

#### Overrides

[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md).[`dropStorage`](/api/rx/classes/AiaoRxAdapterLocalBase.md#dropstorage)

---

### dropWorktreeTableSet() \{#dropworktreetableset\}

```ts
dropWorktreeTableSet(executor, tableSet): Promise<void>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:811](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L811)

在调用方的事务里删掉一套可写检出位的表（US-314 B1.5）：按目录找这套表的 schema，整个删掉。

#### Parameters

| Parameter  | Type                                                               | Description                |
| ---------- | ------------------------------------------------------------------ | -------------------------- |
| `executor` | [`TransactionExecutor`](/api/rx/interfaces/TransactionExecutor.md) | 本适配器上一个事务的执行器 |
| `tableSet` | [`WorktreeTableSet`](/api/rx/classes/WorktreeTableSet.md)          | 要删的表集                 |

#### Returns

`Promise`&lt;`void`&gt;

#### Throws

[AiaoRxAdapterPGliteError](/api/rx-adapter-pglite/classes/AiaoRxAdapterPGliteError.md) 给的是主表集时

#### Remarks

分支表上的持有键不归这里放，关闭检出位的流程在同一笔事务里自己放。

#### Overrides

[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md).[`dropWorktreeTableSet`](/api/rx/classes/AiaoRxAdapterLocalBase.md#dropworktreetableset)

---

### getAiaoRxChangeSequence() \{#getaiaorxchangesequence\}

```ts
getAiaoRxChangeSequence(): Promise<number>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:510](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L510)

AiaoRxChange 序列当前值。
契约对齐 sqlite_sequence：返回最后已用 id；`is_called=false` 时减 1。

#### Returns

`Promise`&lt;`number`&gt;

#### Overrides

[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md).[`getAiaoRxChangeSequence`](/api/rx/classes/AiaoRxAdapterLocalBase.md#getaiaorxchangesequence)

---

### getMetadataByIds() \{#getmetadatabyids\}

```ts
getMetadataByIds(entityName, ids): Observable<Map<string, string>>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:406](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L406)

QueryCache：id → updatedAt。物理定位经 `resolveQueryCacheTarget`（PGL-012）。

#### Parameters

| Parameter    | Type       |
| ------------ | ---------- |
| `entityName` | `string`   |
| `ids`        | `string`[] |

#### Returns

`Observable`&lt;`Map`&lt;`string`, `string`&gt;&gt;

#### Overrides

[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md).[`getMetadataByIds`](/api/rx/classes/AiaoRxAdapterLocalBase.md#getmetadatabyids)

---

### getRepository() \{#getrepository\}

```ts
getRepository<T, RT>(entity): RT;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:734](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L734)

取该实体在**本适配器**上的仓储实例。

#### Type Parameters

| Type Parameter                                                                                   | Default type                                                  |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| <a id="type-parameter-t-3"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) | -                                                             |
| <a id="type-parameter-rt"></a> `RT`                                                              | [`IRepository`](/api/rx/interfaces/IRepository.md)&lt;`T`&gt; |

#### Parameters

| Parameter | Type |
| --------- | ---- |
| `entity`  | `T`  |

#### Returns

`RT`

#### Remarks

返回的是适配器轴的仓储（见 [AdapterRepositoryConstructor](/api/rx/type-aliases/AdapterRepositoryConstructor.md)），
与用户通常拿到的门面仓储 `AiaoRx.getRepository()` 不是同一个对象。

#### Implementation of

[`IAiaoRxAdapter`](/api/rx/interfaces/IAiaoRxAdapter.md).[`getRepository`](/api/rx/interfaces/IAiaoRxAdapter.md#getrepository)

#### Overrides

[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md).[`getRepository`](/api/rx/classes/AiaoRxAdapterLocalBase.md#getrepository)

---

### getTableColumns() \{#gettablecolumns\}

```ts
getTableColumns<T>(EntityType): Promise<PgliteTableColumn[]>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:900](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L900)

获取表的列信息

#### Type Parameters

| Type Parameter                                                                                   |
| ------------------------------------------------------------------------------------------------ |
| <a id="type-parameter-t-4"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

#### Parameters

| Parameter    | Type | Description |
| ------------ | ---- | ----------- |
| `EntityType` | `T`  | 实体类型    |

#### Returns

`Promise`&lt;[`PgliteTableColumn`](/api/rx-adapter-pglite/interfaces/PgliteTableColumn.md)[]&gt;

列信息数组

---

### importWorktreeSnapshot() \{#importworktreesnapshot\}

```ts
importWorktreeSnapshot(snapshot): Promise<void>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:330](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L330)

把主库读出的行与增量写进本库（只读检出位建快照，US-313）。

#### Parameters

| Parameter  | Type                                                                     | Description                |
| ---------- | ------------------------------------------------------------------------ | -------------------------- |
| `snapshot` | [`WorktreeSnapshotImport`](/api/rx/interfaces/WorktreeSnapshotImport.md) | 要复制的表与叠在上面的增量 |

#### Returns

`Promise`&lt;`void`&gt;

#### Throws

[AiaoRxAdapterPGliteError](/api/rx-adapter-pglite/classes/AiaoRxAdapterPGliteError.md) 本库装着捕获运行时

#### Remarks

一个事务，不派发事件：快照实例的实体都是 `log: false`，没有变更日志可推出事件。
增量与切分支同一份 SQL 生成，只是加密列走信封直通。

#### Overrides

[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md).[`importWorktreeSnapshot`](/api/rx/classes/AiaoRxAdapterLocalBase.md#importworktreesnapshot)

---

### internalQuery() \{#internalquery\}

```ts
internalQuery<T>(sql, params?): Promise<Results<T>>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:1008](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L1008)

内部查询方法 (Public Alias)
供核心同步逻辑使用，绕过队列直接查询。

#### Type Parameters

| Type Parameter                      | Default type                        |
| ----------------------------------- | ----------------------------------- |
| <a id="type-parameter-t-5"></a> `T` | `Record`&lt;`string`, `unknown`&gt; |

#### Parameters

| Parameter | Type        |
| --------- | ----------- |
| `sql`     | `string`    |
| `params?` | `unknown`[] |

#### Returns

`Promise`&lt;`Results`&lt;`T`&gt;&gt;

---

### isEncryptedAtRest() \{#isencryptedatrest\}

```ts
isEncryptedAtRest(value): boolean;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:298](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L298)

判定一个落库值是否已处于加密后的 at-rest 形态（FR-038）。

#### Parameters

| Parameter | Type      | Description  |
| --------- | --------- | ------------ |
| `value`   | `unknown` | 落库列里的值 |

#### Returns

`boolean`

是信封串时为 `true`

#### Remarks

权威判定器只有一份，就是 `@aiao/rx-adapter-encrypted` 的 `isEnvelope`——本方法是
核心那个可选槽位（[AiaoRxAdapterLocalBase.isEncryptedAtRest](/api/rx/classes/AiaoRxAdapterLocalBase.md#isencryptedatrest)）到它的一句转发，
不在这里另认一套形状。`@aiao/rx` 不能依赖加密包（依赖方向是反的），所以这一句
只能落在适配器侧。

#### Overrides

[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md).[`isEncryptedAtRest`](/api/rx/classes/AiaoRxAdapterLocalBase.md#isencryptedatrest)

---

### isTableExisted() \{#istableexisted\}

```ts
isTableExisted(EntityType): Promise<boolean>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:881](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L881)

判断表是否存在

#### Parameters

| Parameter    | Type                                               | Description |
| ------------ | -------------------------------------------------- | ----------- |
| `EntityType` | [`EntityType`](/api/rx/type-aliases/EntityType.md) | 实体类型    |

#### Returns

`Promise`&lt;`boolean`&gt;

表是否存在

#### Implementation of

[`IAiaoRxAdapter`](/api/rx/interfaces/IAiaoRxAdapter.md).[`isTableExisted`](/api/rx/interfaces/IAiaoRxAdapter.md#istableexisted)

#### Overrides

[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md).[`isTableExisted`](/api/rx/classes/AiaoRxAdapterLocalBase.md#istableexisted)

---

### listWorktreeTableSetSuffixes() \{#listworktreetablesetsuffixes\}

```ts
listWorktreeTableSetSuffixes(executor): Promise<readonly string[]>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:822](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L822)

按目录列出现存的可写检出位表集（US-314 B2.6）：名字末尾是 `$<后缀>` 的 schema 各属于哪一套。

#### Parameters

| Parameter  | Type                                                               | Description                |
| ---------- | ------------------------------------------------------------------ | -------------------------- |
| `executor` | [`TransactionExecutor`](/api/rx/interfaces/TransactionExecutor.md) | 本适配器上一个事务的执行器 |

#### Returns

`Promise`&lt;readonly `string`[]&gt;

表集后缀，排好序、不重复；配置里实体的命名空间恰好长成这个形状时不算

#### Overrides

[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md).[`listWorktreeTableSetSuffixes`](/api/rx/classes/AiaoRxAdapterLocalBase.md#listworktreetablesetsuffixes)

---

### liveQuery() \{#livequery\}

```ts
liveQuery<T>(
   sql,
   params?,
   callback?
): Promise<LiveQuery<T>>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:1031](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L1031)

PGlite live query。调用方负责 unsubscribe。

#### Type Parameters

| Type Parameter                      | Default type                        |
| ----------------------------------- | ----------------------------------- |
| <a id="type-parameter-t-6"></a> `T` | `Record`&lt;`string`, `unknown`&gt; |

#### Parameters

| Parameter   | Type                  |
| ----------- | --------------------- |
| `sql`       | `string`              |
| `params?`   | `unknown`[]           |
| `callback?` | (`results`) => `void` |

#### Returns

`Promise`&lt;`LiveQuery`&lt;`T`&gt;&gt;

---

### mergeChanges() \{#mergechanges\}

```ts
mergeChanges(
   actions,
   localChanges?,
   disableTriggers?
): Promise<void>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:497](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L497)

合并远程变更。`disableTriggers` 用于 pull，避免再写 AiaoRxChange。

#### Parameters

| Parameter          | Type                                                                      | Default value |
| ------------------ | ------------------------------------------------------------------------- | ------------- |
| `actions`          | [`SwitchVersionActions`](/api/rx/interfaces/SwitchVersionActions.md)      | `undefined`   |
| `localChanges?`    | `Omit`&lt;[`AiaoRxChange`](/api/rx/classes/AiaoRxChange.md), `"id"`&gt;[] | `undefined`   |
| `disableTriggers?` | `boolean`                                                                 | `false`       |

#### Returns

`Promise`&lt;`void`&gt;

#### Overrides

[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md).[`mergeChanges`](/api/rx/classes/AiaoRxAdapterLocalBase.md#mergechanges)

---

### migrateSystemSchema() \{#migratesystemschema\}

```ts
migrateSystemSchema(): Promise<void>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:860](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L860)

在应用迁移或仓储运行前升级 AiaoRx 拥有的表。
不需要持久化系统 schema 状态的 adapter 保持默认的 no-op 实现。

#### Returns

`Promise`&lt;`void`&gt;

#### Overrides

[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md).[`migrateSystemSchema`](/api/rx/classes/AiaoRxAdapterLocalBase.md#migratesystemschema)

---

### mutations() \{#mutations\}

```ts
mutations<T>(mutations): Promise<InstanceType<T>[]>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:489](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L489)

批量修改实体（创建/更新/删除）

#### Type Parameters

| Type Parameter                                                                                   |
| ------------------------------------------------------------------------------------------------ |
| <a id="type-parameter-t-7"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

#### Parameters

| Parameter   | Type                                                                        |
| ----------- | --------------------------------------------------------------------------- |
| `mutations` | [`AiaoRxMutationsMap`](/api/rx/interfaces/AiaoRxMutationsMap.md)&lt;`T`&gt; |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;[]&gt;

#### Implementation of

[`IAiaoRxAdapter`](/api/rx/interfaces/IAiaoRxAdapter.md).[`mutations`](/api/rx/interfaces/IAiaoRxAdapter.md#mutations)

---

### physicalTableNames() \{#physicaltablenames\}

```ts
physicalTableNames(metadata): readonly string[];
```

Defined in: packages/rx/dist/rx-adapter.d.ts:486

一张实体表在本适配器发出的 SQL 里可能被写成的全部名字。

#### Parameters

| Parameter  | Type                                                       | Description                                  |
| ---------- | ---------------------------------------------------------- | -------------------------------------------- |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md) | 实体元数据；答案只由它决定，不读任何实例状态 |

#### Returns

readonly `string`[]

未归一化、不带 schema 限定的物理表名；至少一个

#### Remarks

**命名规则归写表的那一方所有。** 在这条能力之前，
`@aiao/rx-plugin-working-tree` 的版本化域自己按 `'$'` 把 sqlite 家族的折叠规则重拼了
一遍。抄来的规则不会因为原件改了而报错，它只是开始算错——而算错的后果是单向的：
raw 写门禁认不出某张受版本控制的表，于是**静默放行**一条绕过捕获的写。

默认实现交出逻辑名、一个字都不猜。替后端猜一个「常见」形态（比如把 sqlite 家族的
`namespace$table` 写成默认）只是把抄规则这件事从插件挪到核心，而且从此没有任何一个
后端会因为忘了覆写而被发现——它会一直拿着别人的规则算自己的表名。

**有默认实现而不是 `abstract`**，与 [AiaoRxAdapterLocalBase.migrateSystemSchema](/api/rx/classes/AiaoRxAdapterLocalBase.md#migratesystemschema)
同一口径：这是一次对既有基类的扩展，`abstract` 会让仓外每一个自建适配器在升级时直接
编译不过，而它们里面**不折叠命名空间的那一批本来就是对的**。代价是「忘了覆写」与
「确实不需要」在类型上同形；折叠命名空间的后端（sqlite 家族）必须自己覆写。

不带 schema 限定：`"public"."post"` 这种形态在 raw 判定的限定剥离一步里已经被还原成
逻辑名了，这里再登记一遍只是同一个名字的第二种写法。要登记的是**剥不掉**的那一种。

#### Inherited from

[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md).[`physicalTableNames`](/api/rx/classes/AiaoRxAdapterLocalBase.md#physicaltablenames)

---

### query() \{#query\}

```ts
query<T>(sql, bindings?): Promise<Results<T>>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:990](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L990)

查询入口。引导窗外走 writeQuery；引导窗就绪后再入队。

#### Type Parameters

| Type Parameter                      | Default type                        |
| ----------------------------------- | ----------------------------------- |
| <a id="type-parameter-t-8"></a> `T` | `Record`&lt;`string`, `unknown`&gt; |

#### Parameters

| Parameter   | Type        |
| ----------- | ----------- |
| `sql`       | `string`    |
| `bindings?` | `unknown`[] |

#### Returns

`Promise`&lt;`Results`&lt;`T`&gt;&gt;

---

### rawQuery() \{#rawquery\}

```ts
rawQuery(sql, params?): Promise<RawQueryResult>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:1024](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L1024)

原始 SQL。

#### Parameters

| Parameter | Type        |
| --------- | ----------- |
| `sql`     | `string`    |
| `params?` | `unknown`[] |

#### Returns

`Promise`&lt;[`RawQueryResult`](/api/rx/interfaces/RawQueryResult.md)&gt;

#### Remarks

**judgment 由核心包出，这里只负责接上**（adapter-contract.md §2）。`rawQuery?()` 在
`IAiaoRxAdapter` 上是可选方法，核心包没法像四个捕获挂载点那样替适配器包住它，于是这一句
`gateRawWrite` 是本类唯一要写对的地方。判定本身一个字都不在这里重写——Postgres 与 SQLite
的方言差异只落在核心包的词法归一化层；在这里补一份「PG 版判定」就是 §2 禁止的第二份实现。

拒绝发生在语句下发之前，连事务都不会开，业务表零变化——不是写完再回滚；raw 通道上根本没有
事务可回滚，而那正是它存在的原因。未启用提交能力的库上判定第 1 步放行，行为与接入前逐字一致。

#### Implementation of

[`IAiaoRxAdapter`](/api/rx/interfaces/IAiaoRxAdapter.md).[`rawQuery`](/api/rx/interfaces/IAiaoRxAdapter.md#rawquery)

---

### readWorktreeSnapshotPage() \{#readworktreesnapshotpage\}

```ts
readWorktreeSnapshotPage(
   executor,
   EntityType,
   after,
   limit
): Promise<WorktreeSnapshotPage>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:311](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L311)

读一页存储形态的行（只读检出位建快照，US-313）。

#### Parameters

| Parameter    | Type                                                                                    | Description                 |
| ------------ | --------------------------------------------------------------------------------------- | --------------------------- |
| `executor`   | [`TransactionExecutor`](/api/rx/interfaces/TransactionExecutor.md)                      | 主库事务的执行器            |
| `EntityType` | [`EntityType`](/api/rx/type-aliases/EntityType.md)                                      | 主实例上的实体类            |
| `after`      | \| [`WorktreeSnapshotCursor`](/api/rx/type-aliases/WorktreeSnapshotCursor.md) \| `null` | 上一页的游标；`null` 从头读 |
| `limit`      | `number`                                                                                | 本页最多几行                |

#### Returns

`Promise`&lt;[`WorktreeSnapshotPage`](/api/rx/interfaces/WorktreeSnapshotPage.md)&gt;

`to_jsonb` 文本的行，按主键分页

#### Overrides

[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md).[`readWorktreeSnapshotPage`](/api/rx/classes/AiaoRxAdapterLocalBase.md#readworktreesnapshotpage)

---

### ready() \{#ready\}

```ts
protected ready(): Promise<void>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:1066](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L1066)

就绪门。必须在获取队列槽位之前调用。
等的是整个 `AiaoRx.connect()`，引导链路走 [bootstrapTransaction](#bootstraptransaction)。

#### Returns

`Promise`&lt;`void`&gt;

---

### reconcileEntityIndexes() \{#reconcileentityindexes\}

```ts
reconcileEntityIndexes(EntityTypes): Promise<void>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:826](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L826)

在用户迁移和缺表补建后幂等收敛实体索引。

#### Parameters

| Parameter     | Type                                                 |
| ------------- | ---------------------------------------------------- |
| `EntityTypes` | [`EntityType`](/api/rx/type-aliases/EntityType.md)[] |

#### Returns

`Promise`&lt;`void`&gt;

#### Overrides

[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md).[`reconcileEntityIndexes`](/api/rx/classes/AiaoRxAdapterLocalBase.md#reconcileentityindexes)

---

### removeMany() \{#removemany\}

```ts
removeMany<T>(entities): Promise<InstanceType<T>[]>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:538](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L538)

批量删除实体

#### Type Parameters

| Type Parameter                                                                                   |
| ------------------------------------------------------------------------------------------------ |
| <a id="type-parameter-t-9"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

#### Parameters

| Parameter  | Type                        | Description      |
| ---------- | --------------------------- | ---------------- |
| `entities` | `InstanceType`&lt;`T`&gt;[] | 要删除的实体数组 |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;[]&gt;

已删除的实体数组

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

| Parameter         | Type                                                                                                                      |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `repositoryName`  | `string`                                                                                                                  |
| `RepositoryClass` | [`AdapterRepositoryConstructor`](/api/rx/type-aliases/AdapterRepositoryConstructor.md)&lt;`AiaoRxAdapterPGlite`, `RT`&gt; |

#### Returns

`void`

#### Inherited from

[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md).[`repository`](/api/rx/classes/AiaoRxAdapterLocalBase.md#repository)

---

### restoreEntity() \{#restoreentity\}

```ts
restoreEntity<T>(entity, options): Promise<InstanceType<T>>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:700](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L700)

尚未实现。

#### Type Parameters

| Type Parameter                                                                                    |
| ------------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t-10"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

#### Parameters

| Parameter | Type                                                                 |
| --------- | -------------------------------------------------------------------- |
| `entity`  | `InstanceType`&lt;`T`&gt;                                            |
| `options` | [`RestoreEntityOptions`](/api/rx/interfaces/RestoreEntityOptions.md) |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;&gt;

---

### runInTransaction() \{#runintransaction\}

```ts
runInTransaction<T>(transactionFun, transactionLog?): Promise<Awaited<ReturnType<T>>>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:939](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L939)

真实适配器一律新开事务。「已在事务中就复用」由 executor 门面接管。

#### Type Parameters

| Type Parameter                                                                                            |
| --------------------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t-11"></a> `T` _extends_ [`TransactionFun`](/api/rx/type-aliases/TransactionFun.md) |

#### Parameters

| Parameter         | Type      | Default value |
| ----------------- | --------- | ------------- |
| `transactionFun`  | `T`       | `undefined`   |
| `transactionLog?` | `boolean` | `true`        |

#### Returns

`Promise`&lt;`Awaited`&lt;`ReturnType`&lt;`T`&gt;&gt;&gt;

#### Overrides

[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md).[`runInTransaction`](/api/rx/classes/AiaoRxAdapterLocalBase.md#runintransaction)

---

### saveMany() \{#savemany\}

```ts
saveMany<T>(entities): Promise<InstanceType<T>[]>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:580](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L580)

按类型分组 UPSERT，再更新实体状态。

#### Type Parameters

| Type Parameter                                                                                    |
| ------------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t-12"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

#### Parameters

| Parameter  | Type                        |
| ---------- | --------------------------- |
| `entities` | `InstanceType`&lt;`T`&gt;[] |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;[]&gt;

#### Implementation of

[`IAiaoRxAdapter`](/api/rx/interfaces/IAiaoRxAdapter.md).[`saveMany`](/api/rx/interfaces/IAiaoRxAdapter.md#savemany)

---

### sealWorktreeReadOnly() \{#sealworktreereadonly\}

```ts
sealWorktreeReadOnly(): Promise<void>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:400](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L400)

把本库封成只读（只读检出位，US-313）：此后每个事务都是只读事务，写语句被 Postgres 拒绝。

#### Returns

`Promise`&lt;`void`&gt;

#### Remarks

会话默认值管不住本适配器开的事务：`SELECT set_config('default_transaction_read_only', 'off', false)`
长得像一条读语句，只读钩子的 raw 门如今认得它，但不经那道门的路径照样改得动会话默认值，改了之后新开的事务
就是可写的。所以封印之后每个事务开头都
`SET TRANSACTION READ ONLY`：事务执行过查询之后就改不回可写，`set_config('transaction_read_only', …)`
写在 `SELECT` 里因此当场报错。会话默认值留着，管的是不经事务的内部查询。

#### Overrides

[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md).[`sealWorktreeReadOnly`](/api/rx/classes/AiaoRxAdapterLocalBase.md#sealworktreereadonly)

---

### setAiaoRxChangeSequence() \{#setaiaorxchangesequence\}

```ts
setAiaoRxChangeSequence(sequence): Promise<void>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:527](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L527)

设置 AiaoRxChange 序列。`sequence` 是最后已用 id；`< 1` 用 `setval(1, false)`。

#### Parameters

| Parameter  | Type     |
| ---------- | -------- |
| `sequence` | `number` |

#### Returns

`Promise`&lt;`void`&gt;

---

### settleRepositoryTransaction() \{#settlerepositorytransaction\}

```ts
protected settleRepositoryTransaction(executor, committed): void;
```

Defined in: packages/rx/dist/rx-adapter.d.ts:813

提交或回滚公开仓库的实体状态，必须在交还事务队列之前调用。

#### Parameters

| Parameter   | Type                                                               |
| ----------- | ------------------------------------------------------------------ |
| `executor`  | [`TransactionExecutor`](/api/rx/interfaces/TransactionExecutor.md) |
| `committed` | `boolean`                                                          |

#### Returns

`void`

#### Inherited from

[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md).[`settleRepositoryTransaction`](/api/rx/classes/AiaoRxAdapterLocalBase.md#settlerepositorytransaction)

---

### setWorkingTreeCaptureHook() \{#setworkingtreecapturehook\}

```ts
setWorkingTreeCaptureHook(hook): void;
```

Defined in: packages/rx/dist/rx-adapter.d.ts:431

**`Internal`**

装上或卸下捕获运行时（adapter-contract.md §1 的四个挂载点）。

#### Parameters

| Parameter | Type                                                                                       | Description                              |
| --------- | ------------------------------------------------------------------------------------------ | ---------------------------------------- |
| `hook`    | \| [`WorkingTreeCaptureHook`](/api/rx/interfaces/WorkingTreeCaptureHook.md) \| `undefined` | 接管四个挂载点的运行时；`undefined` 卸载 |

#### Returns

`void`

#### Remarks

挂载装在**这里**而不是让六个适配器各自在自己的 `transaction()` 里插一句：少写一次、
写晚一次（在业务写之后才校验 token）都没有任何东西能发现，而那正是 §2「判定实现只有
一份」要排除的形态。

调用方是 `AiaoRx.connect()`（确认能力位为真之后）与 `workingTree.enable()`（翻位成功
之后）。未启用的库上一次都不会被调用，于是四个写原语连一层转发都没有。

幂等：已经装过就先卸下再装，不会叠成两层。

#### Inherited from

[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md).[`setWorkingTreeCaptureHook`](/api/rx/classes/AiaoRxAdapterLocalBase.md#setworkingtreecapturehook)

---

### switchBranch() \{#switchbranch\}

```ts
switchBranch(options): Promise<void>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:687](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L687)

切换分支期间抑制 `rx_branch` NOTIFY。

#### Parameters

| Parameter | Type                                                               |
| --------- | ------------------------------------------------------------------ |
| `options` | [`SwitchBranchOptions`](/api/rx/interfaces/SwitchBranchOptions.md) |

#### Returns

`Promise`&lt;`void`&gt;

#### Overrides

[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md).[`switchBranch`](/api/rx/classes/AiaoRxAdapterLocalBase.md#switchbranch)

---

### transaction() \{#transaction\}

```ts
transaction<T>(transactionFun, transactionLog?): Promise<Awaited<ReturnType<T>>>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:914](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L914)

通过执行器在同一事务内读写。

#### Type Parameters

| Type Parameter                                                                                            |
| --------------------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t-13"></a> `T` _extends_ [`TransactionFun`](/api/rx/type-aliases/TransactionFun.md) |

#### Parameters

| Parameter         | Type      | Default value | Description            |
| ----------------- | --------- | ------------- | ---------------------- |
| `transactionFun`  | `T`       | `undefined`   | 持有本事务执行器的回调 |
| `transactionLog?` | `boolean` | `true`        | 是否记录事务日志       |

#### Returns

`Promise`&lt;`Awaited`&lt;`ReturnType`&lt;`T`&gt;&gt;&gt;

回调结果

#### Remarks

未持有执行器的 `entity.save()` 会重新排队。事务回调里等待它会等待自己，事务无法结束。
事务内请使用 [TransactionExecutor.getRepository](/api/rx/interfaces/TransactionExecutor.md#getrepository)；实体实例的保存入口见 [EntityBase.save](/api/rx/classes/EntityBase.md#save)。

#### Examples

```ts
// ✅ 经执行器取得仓储，所有读写属于本事务。
await adapter.transaction(async executor => {
  const repository = executor.getRepository(Note);
  const note = adapter.rx.entityManager.instantiate(Note);
  note.label = 'ready';
  const created = await repository.create(note);
  await repository.update(created, { label: 'done' });
  await repository.find({ where: { combinator: 'and', rules: [] } });
});
```

```ts
// ❌ 实体实例不持有执行器，save() 重新排队后会等待当前事务结束。
await adapter.transaction(async () => {
  await entity.save();
});
```

#### Overrides

[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md).[`transaction`](/api/rx/classes/AiaoRxAdapterLocalBase.md#transaction)

---

### transactionalRepository() \{#transactionalrepository\}

```ts
protected transactionalRepository<T, R>(EntityType, repository): R;
```

Defined in: packages/rx/dist/rx-adapter.d.ts:815

将公开仓库的整次操作放进事务，执行器创建仓库时不调用本方法。

#### Type Parameters

| Type Parameter                                                                                    |
| ------------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t-14"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |
| <a id="type-parameter-r"></a> `R` _extends_ `object`                                              |

#### Parameters

| Parameter    | Type |
| ------------ | ---- |
| `EntityType` | `T`  |
| `repository` | `R`  |

#### Returns

`R`

#### Inherited from

[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md).[`transactionalRepository`](/api/rx/classes/AiaoRxAdapterLocalBase.md#transactionalrepository)

---

### upgradeLegacySystemNames() \{#upgradelegacysystemnames\}

```ts
upgradeLegacySystemNames(): Promise<void>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:871](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L871)

把 `@aiao/rxdb` 时代的旧名系统对象（schema `rxdb`、表 `rxdb.rxdb_*`、旧名密钥环）就地改成现名。

#### Returns

`Promise`&lt;`void`&gt;

#### Remarks

由 `AiaoRx.connect()` 在读迁移表之前调用；做法、四种目录状态与失败语义见 `system/upgrade_legacy_system_names.ts`。
新库与已升级的库上只做一次目录查询（升级过的库再读一次两行的墓碑表）。

#### Overrides

[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md).[`upgradeLegacySystemNames`](/api/rx/classes/AiaoRxAdapterLocalBase.md#upgradelegacysystemnames)

---

### upsertMany() \{#upsertmany\}

```ts
upsertMany<T>(entityName, data): Observable<void>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:441](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L441)

QueryCache upsert。未知键与缺必填列一律 fail-fast。

#### Type Parameters

| Type Parameter                       |
| ------------------------------------ |
| <a id="type-parameter-t-15"></a> `T` |

#### Parameters

| Parameter    | Type     |
| ------------ | -------- |
| `entityName` | `string` |
| `data`       | `T`[]    |

#### Returns

`Observable`&lt;`void`&gt;

#### Remarks

解析与建语句都在 `this.transaction(...)` **之外**完成（US-024）：这两步只读 metadata，
放进事务里只会为一个注定要回滚的批次开一次事务，而列契约的诊断本就该在
「有没有开始写」之前给出 —— 读者看到错误时数据库连 `BEGIN` 都没发过，
「一行都没有落地」这句话才是能自证的。

写的时候摘掉主表集的触发器：抄的是远端副本，不是本地变更，记进 `rx_change` 就会被出站队列当离线写推回远端。
QueryCache 同步的实体只在主表集，挂在可写检出位上摘的也是主表集（US-314 B2.1）。摘掉触发器之后活查询收不到
变更行的通知，同事务里读回写入前后的行，提交之后补刷缓存、补发事件（`query_cache_events.ts`）。

#### Overrides

[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md).[`upsertMany`](/api/rx/classes/AiaoRxAdapterLocalBase.md#upsertmany)

---

### version() \{#version\}

```ts
version(): Promise<string>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:714](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L714)

获取 PostgreSQL 版本

#### Returns

`Promise`&lt;`string`&gt;

PostgreSQL 版本字符串

#### Implementation of

[`IAiaoRxAdapter`](/api/rx/interfaces/IAiaoRxAdapter.md).[`version`](/api/rx/interfaces/IAiaoRxAdapter.md#version)

---

### worktreeTableSetMounted() \{#worktreetablesetmounted\}

```ts
worktreeTableSetMounted(): void;
```

Defined in: packages/rx/dist/rx-adapter.d.ts:461

**`Internal`**

本实例换挂表集之后调用（US-314 B1.4）：清掉本适配器按物理表记的缓存。默认无事可做。

#### Returns

`void`

#### Remarks

由 [AiaoRx.mountWorktreeTableSet](/api/rx/classes/AiaoRx.md#mountworktreetableset) 在换挂的那个事务里调。SQLite 系的行号缓存按物理表记，换了一套表，
同一个行号指的就是另一行。

#### Inherited from

[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md).[`worktreeTableSetMounted`](/api/rx/classes/AiaoRxAdapterLocalBase.md#worktreetablesetmounted)

---

### writeQuery() \{#writequery\}

```ts
writeQuery<T>(sql, bindings?): Promise<Results<T>>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:1000](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L1000)

#### Type Parameters

| Type Parameter                       | Default type                        |
| ------------------------------------ | ----------------------------------- |
| <a id="type-parameter-t-16"></a> `T` | `Record`&lt;`string`, `unknown`&gt; |

#### Parameters

| Parameter   | Type        |
| ----------- | ----------- |
| `sql`       | `string`    |
| `bindings?` | `unknown`[] |

#### Returns

`Promise`&lt;`Results`&lt;`T`&gt;&gt;
