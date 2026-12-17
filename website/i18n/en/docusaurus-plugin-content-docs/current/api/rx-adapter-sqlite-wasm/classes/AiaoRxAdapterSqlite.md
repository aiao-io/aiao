# AiaoRxAdapterSqlite

Defined in: [rx-adapter-sqlite-wasm/src/AiaoRxAdapterSqlite.ts:22](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/AiaoRxAdapterSqlite.ts#L22)

浏览器 @subframe7536/sqlite-wasm 适配器。

复用 [AiaoRxAdapterSqliteBase](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md) 提供的能力（DDL / 仓库代理 / 改动分发），
仅在 [AiaoRxAdapterSqlite.createClient](#createclient) 处注入 sqlite-wasm 的
[createSqliteClient](/api/rx-adapter-sqlite-wasm/functions/createSqliteClient.md) 与 VFS 加载逻辑。

## Extends

- [`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md)

## Constructors

### Constructor

```ts
new AiaoRxAdapterSqlite(rx, options): AiaoRxAdapterSqlite;
```

Defined in: [rx-adapter-sqlite-wasm/src/AiaoRxAdapterSqlite.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/AiaoRxAdapterSqlite.ts#L29)

#### Parameters

| Parameter | Type                                                                       |
| --------- | -------------------------------------------------------------------------- |
| `rx`      | [`AiaoRx`](/api/rx/classes/AiaoRx.md)                                      |
| `options` | [`SqliteOptions`](/api/rx-adapter-sqlite-wasm/interfaces/SqliteOptions.md) |

#### Returns

`AiaoRxAdapterSqlite`

#### Overrides

`AiaoRxAdapterSqliteBase.constructor`

## Properties

### clientOwner \{#clientowner\}

```ts
protected readonly clientOwner: string;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:56

本适配器在客户端上的持有者键：`createClient()` 里 `init` 时交给客户端，登记监听、断开时交还都带它（US-314 B2.3b）。

#### Remarks

SharedWorker 里只有一个客户端，每个标签页的适配器都连着它；断开时按这个键只交还自己那一份、只摘自己的监听
（[SqliteClientLike.release](/api/rx-adapter-sqlite-core/interfaces/SqliteClientLike.md#release)）。不共用客户端的后端可以不理它。

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`clientOwner`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#clientowner)

---

### name \{#name\}

```ts
readonly name: string = ADAPTER_NAME;
```

Defined in: [rx-adapter-sqlite-wasm/src/AiaoRxAdapterSqlite.ts:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/AiaoRxAdapterSqlite.ts#L27)

适配器名，与 `AiaoRx.adapter()` 登记时用的键同值；错误消息与 `getAdapter()` 都按它认人

#### Overrides

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`name`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#name)

---

### options \{#options\}

```ts
readonly options: SqliteOptions;
```

Defined in: [rx-adapter-sqlite-wasm/src/AiaoRxAdapterSqlite.ts:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/AiaoRxAdapterSqlite.ts#L31)

---

### repository\_cache \{#repository_cache\}

```ts
protected readonly repository_cache: Map<EntityType, RepositoryInstance<EntityType>>;
```

Defined in: packages/rx/dist/rx-adapter.d.ts:351

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`repository_cache`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#repository_cache)

---

### repository\_map \{#repository_map\}

```ts
protected readonly repository_map: Map<string, AdapterRepositoryConstructor<AiaoRxAdapterSqlite, RepositoryInstance<EntityType>>>;
```

Defined in: packages/rx/dist/rx-adapter.d.ts:350

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`repository_map`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#repository_map)

---

### rx \{#rx\}

```ts
readonly rx: AiaoRx;
```

Defined in: packages/rx/dist/rx-adapter.d.ts:349

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`rx`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#rx)

## Accessors

### encryption \{#encryption\}

#### Get Signature

```ts
get encryption(): AdapterEncryptionFacade;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:64

##### Returns

[`AdapterEncryptionFacade`](/api/rx-adapter-sqlite-core/interfaces/AdapterEncryptionFacade.md)

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`encryption`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#encryption)

---

### encryptionContext \{#encryptioncontext\}

#### Get Signature

```ts
get encryptionContext(): EncryptionContext;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:63

##### Returns

[`EncryptionContext`](/api/rx-adapter-sqlite-core/interfaces/EncryptionContext.md)

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`encryptionContext`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#encryptioncontext)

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

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`tableSet`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#tableset)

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

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`workingTreeCaptureHook`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#workingtreecapturehook)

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

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`workingTreeRawWriteContext`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#workingtreerawwritecontext)

## Methods

### addChangeErrorListener() \{#addchangeerrorlistener\}

```ts
addChangeErrorListener(listener): void;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:119

订阅变更处理失败。

#### Parameters

| Parameter  | Type                                                                                                 | Description                                                                                                          |
| ---------- | ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `listener` | [`SqliteChangeErrorListener`](/api/rx-adapter-sqlite-core/type-aliases/SqliteChangeErrorListener.md) | 收到 [SqliteChangeErrorEvent](/api/rx-adapter-sqlite-core/interfaces/SqliteChangeErrorEvent.md) 的回调，异常会被隔离 |

#### Returns

`void`

#### Remarks

只要注册了监听器，默认的 `console.error` 降级就交给监听器接管（SQLC-012）。

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`addChangeErrorListener`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#addchangeerrorlistener)

---

### adoptWorktreeEncryption() \{#adoptworktreeencryption\}

```ts
adoptWorktreeEncryption(source): void;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:106

沿用主库适配器的密钥环（只读检出位，US-313）。

#### Parameters

| Parameter | Type                                                               | Description            |
| --------- | ------------------------------------------------------------------ | ---------------------- |
| `source`  | [`LocalAiaoRxAdapter`](/api/rx/type-aliases/LocalAiaoRxAdapter.md) | 主库的 SQLite 系适配器 |

#### Returns

`void`

#### Throws

[AiaoRxAdapterSqliteError](/api/rx-adapter-sqlite-wasm/classes/AiaoRxAdapterSqliteError.md) `source` 不是 SQLite 系适配器

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`adoptWorktreeEncryption`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#adoptworktreeencryption)

---

### assertDisconnectedForDrop() \{#assertdisconnectedfordrop\}

```ts
protected assertDisconnectedForDrop(): void;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:372

`dropStorage()` 的前置守卫：还连着就拒绝（只读检出位回收快照库，US-313）。

#### Returns

`void`

#### Throws

[AiaoRxAdapterSqliteError](/api/rx-adapter-sqlite-wasm/classes/AiaoRxAdapterSqliteError.md) 适配器还连着

#### Remarks

`dropStorage()` 落在各个具体适配器上而不是这里：库落在哪（IndexedDB 库名、OPFS 文件名、宿主上的文件）
只有它们知道，基类实现一份会被 Tauri、小程序这些不知道怎么删的子类原样继承。

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`assertDisconnectedForDrop`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#assertdisconnectedfordrop)

---

### backup() \{#backup\}

```ts
backup(sink, options?): Promise<AiaoRxBackupResult>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:187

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

归档是逻辑转储：全部结构语句与行字面量，在 adapter 的串行队列里、同一个读事务中取得，所以与某一次
事务提交边界一致，WAL 里已提交的数据都在其中。**整个写出过程都占着数据库**：输出流有背压时，
这段时间内的读写都会排队。在本 adapter 的事务回调里调用会等待自己，直到 `lockTimeoutMs` 后报 `lock_timeout`。

归档包含业务表、系统表、变更历史与 keyring 的密文，加密列保持密文，不需要解锁；
外置文件不在其中（`scope.externalFiles === 'excluded'`）。支持的存储见各 adapter 的 README。

#### Throws

AiaoRxBackupError `unsupported_combination` / `lock_timeout` / `aborted` / `io_error` / `storage_full`

#### Example

```typescript
const handle = await showSaveFilePicker({ suggestedName: 'notes.rx-backup' });
const result = await adapter.backup(await handle.createWritable());
console.log(result.sha256);
```

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`backup`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#backup)

---

### backupStorage() \{#backupstorage\}

```ts
protected backupStorage(): SqliteBackupStorage;
```

Defined in: [rx-adapter-sqlite-wasm/src/AiaoRxAdapterSqlite.ts:70](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/AiaoRxAdapterSqlite.ts#L70)

备份与恢复矩阵：主线程 memory / idb，以及专用 Worker 上的 opfs。

#### Returns

[`SqliteBackupStorage`](/api/rx-adapter-sqlite-core/type-aliases/SqliteBackupStorage.md)

#### Remarks

OPFS 走专用 Worker 的真实持久化套件；SharedWorker 与其余组合仍明确拒绝。

#### Overrides

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`backupStorage`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#backupstorage)

---

### bootstrapTransaction() \{#bootstraptransaction\}

```ts
bootstrapTransaction<T>(transactionFun, transactionLog?): Promise<Awaited<ReturnType<T>>>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:345

**`Internal`**

引导期事务：与 [transaction](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#transaction) 相同，但**跳过就绪门**。

#### Type Parameters

| Type Parameter                                                                                                             |
| -------------------------------------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`TransactionFun`](/api/rx-adapter-sqlite-core/type-aliases/TransactionFun.md) |

#### Parameters

| Parameter         | Type      | Description                       |
| ----------------- | --------- | --------------------------------- |
| `transactionFun`  | `T`       | 事务工作，参数是当前事务 executor |
| `transactionLog?` | `boolean` | 是否写事务日志                    |

#### Returns

`Promise`&lt;`Awaited`&lt;`ReturnType`&lt;`T`&gt;&gt;&gt;

#### Remarks

仅限 `AiaoRx.connect()` 的引导链路（水位线、建表、迁移）与本类内部的引导步骤调用 ——
它们本身就跑在 `AiaoRx.connect()` 的 promise 里，等就绪门就是等自己。

表在这一刻可能尚未建出，顺序由引导链路自己保证。事务体内**不要**调它：门面不改写此方法，
会落到真实适配器上再入队，持槽时二次入队即永久挂起。

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`bootstrapTransaction`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#bootstraptransaction)

---

### cacheRowIdEntity() \{#cacherowidentity\}

```ts
cacheRowIdEntity(rowId, entity): void;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:299

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `rowId`   | `bigint` |
| `entity`  | `any`    |

#### Returns

`void`

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`cacheRowIdEntity`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#cacherowidentity)

---

### canDropStorage() \{#candropstorage\}

```ts
canDropStorage(): boolean;
```

Defined in: [rx-adapter-sqlite-wasm/src/AiaoRxAdapterSqlite.ts:43](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/AiaoRxAdapterSqlite.ts#L43)

按当前 VFS，`dropStorage()` 删不删得掉本库（只读检出位建快照库之前问一次，US-313）。

#### Returns

`boolean`

`fs-handle` 为 `false`，其余 VFS 为 `true`

#### Overrides

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`canDropStorage`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#candropstorage)

---

### checkEntityConstraints() \{#checkentityconstraints\}

```ts
checkEntityConstraints(EntityTypes): Promise<void>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:161

只读漂移检查：元数据声明的存储约束与 `sqlite_master` 里的实际对象比对（US-030 AC#10）。

#### Parameters

| Parameter     | Type                                                 |
| ------------- | ---------------------------------------------------- |
| `EntityTypes` | [`EntityType`](/api/rx/type-aliases/EntityType.md)[] |

#### Returns

`Promise`&lt;`void`&gt;

#### Remarks

由核心在 `AiaoRx.connect()` 里、`reconcileEntityIndexes` 同一时机调用（用户迁移与
缺表补建之后）。比对 `ck_` CHECK、`uq_` 条件唯一索引、`ex_` 区间排他触发器；
不一致抛 AiaoRxConstraintDriftError。

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`checkEntityConstraints`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#checkentityconstraints)

---

### cleanAllCache() \{#cleanallcache\}

```ts
cleanAllCache(): void;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:303

#### Returns

`void`

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`cleanAllCache`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#cleanallcache)

---

### cleanupIncompleteRestore() \{#cleanupincompleterestore\}

```ts
cleanupIncompleteRestore(): Promise<boolean>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:227

清理一次没做完的恢复（页面在恢复中途关闭、或恢复失败后清理本身也失败）。

#### Returns

`Promise`&lt;`boolean`&gt;

确实清理了残留时为 `true`

#### Remarks

必须在连接之前调用。拿不到独占锁说明目标正被连接或正在恢复，报 `target_busy`；
没有未完成标记时什么都不做。内存存储没有残留可言，恒为 `false`。

#### Throws

AiaoRxBackupError `target_busy` / `unsupported_combination` / `cleanup_pending`

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`cleanupIncompleteRestore`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#cleanupincompleterestore)

---

### completeBootstrap() \{#completebootstrap\}

```ts
completeBootstrap(): void;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:152

**`Internal`**

关闭**引导窗**：`AiaoRx.connect()` 完成建表后调用一次。

#### Returns

`void`

#### Remarks

自带就绪门的适配器（SQLite family / PGlite）在引导窗内让 `query()` / `rawQuery()` /
`createTables()` 跳过就绪门 —— 那道门等的正是尚未 settle 的 `AiaoRx.connect()`。
本方法把状态翻到 `ready`，此后所有入口一律走正常的就绪等待。
没有就绪门的 adapter 保持默认的 no-op 实现。

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`completeBootstrap`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#completebootstrap)

---

### connect() \{#connect\}

```ts
connect(): Promise<IAiaoRxAdapter>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:151

建立连接并把系统表补到当前水位。

#### Returns

`Promise`&lt;[`IAiaoRxAdapter`](/api/rx/interfaces/IAiaoRxAdapter.md)&gt;

自身，便于链式使用

#### Remarks

建表与系统迁移都在这里发生（见 `isCurrentAiaoRxSystemVersion`），因此它可能很慢，
也可能因为库比本进程新而抛 `UnsupportedAiaoRxSystemVersionError`。

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`connect`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#connect)

---

### createClient() \{#createclient\}

```ts
protected createClient(): Promise<SqliteClientLike>;
```

Defined in: [rx-adapter-sqlite-wasm/src/AiaoRxAdapterSqlite.ts:94](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/AiaoRxAdapterSqlite.ts#L94)

创建或获取 SQLite 客户端。
具体 adapter 用各自后端的逻辑实现此方法。

#### Returns

`Promise`&lt;[`SqliteClientLike`](/api/rx-adapter-sqlite-core/interfaces/SqliteClientLike.md)&gt;

#### Overrides

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`createClient`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#createclient)

---

### createRestoreTargetClient() \{#createrestoretargetclient\}

```ts
protected createRestoreTargetClient(): Promise<SqliteClientLike>;
```

Defined in: [rx-adapter-sqlite-wasm/src/AiaoRxAdapterSqlite.ts:82](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/AiaoRxAdapterSqlite.ts#L82)

恢复需要关闭临时连接后重连；一次性 Worker 必须在写入前拒绝。

#### Returns

`Promise`&lt;[`SqliteClientLike`](/api/rx-adapter-sqlite-core/interfaces/SqliteClientLike.md)&gt;

#### Overrides

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`createRestoreTargetClient`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#createrestoretargetclient)

---

### createTables() \{#createtables\}

```ts
createTables<T>(EntityTypes, entities?): Promise<boolean>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:232

#### Type Parameters

| Type Parameter                                                                                   |
| ------------------------------------------------------------------------------------------------ |
| <a id="type-parameter-t-1"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

#### Parameters

| Parameter     | Type                        |
| ------------- | --------------------------- |
| `EntityTypes` | `T`[]                       |
| `entities?`   | `InstanceType`&lt;`T`&gt;[] |

#### Returns

`Promise`&lt;`boolean`&gt;

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`createTables`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#createtables)

---

### createUncachedRepository() \{#createuncachedrepository\}

```ts
createUncachedRepository<T>(EntityType, host): IRepository<T>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:150

**`Internal`**

新建一个绑定到 `host` 的仓库，**不写入** `repository_cache`。

#### Type Parameters

| Type Parameter                                                                                   |
| ------------------------------------------------------------------------------------------------ |
| <a id="type-parameter-t-2"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

#### Parameters

| Parameter    | Type                                                                                           | Description                                          |
| ------------ | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `EntityType` | `T`                                                                                            | 实体类型                                             |
| `host`       | [`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md) | 仓库要绑定到的适配器（事务场景下是 executor 的门面） |

#### Returns

[`IRepository`](/api/rx/interfaces/IRepository.md)&lt;`T`&gt;

#### Remarks

供 [SqliteTransactionExecutor.getRepository](/api/rx-adapter-sqlite-core/classes/SqliteTransactionExecutor.md#getrepository) 使用。之所以必须绕开缓存：缓存里的仓库
生命周期与适配器一样长，若把事务作用域的仓库写进去，事务结束后它仍留在缓存里指向一个
已提交/已回滚的事务上下文，之后的**外部**写会打到那上面。

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`createUncachedRepository`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#createuncachedrepository)

---

### createWorktreeTableSet() \{#createworktreetableset\}

```ts
createWorktreeTableSet(
   executor,
   tableSet,
   seed
): Promise<void>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:244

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

[AiaoRxAdapterSqliteError](/api/rx-adapter-sqlite-wasm/classes/AiaoRxAdapterSqliteError.md) 给的是主表集、成员里有不记变更日志的实体、增量落在表集之外，或主表缺列时

#### Remarks

不写持有键：打开检出位的流程在同一笔事务里自己写。主表集随建库建表（[AiaoRxAdapterSqliteBase.createTables](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#createtables)），不经这里。

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`createWorktreeTableSet`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#createworktreetableset)

---

### deleteByIds() \{#deletebyids\}

```ts
deleteByIds(entityName, ids): Observable<void>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:362

按 ID 列表批量删除（QueryCache 专用）

用于清理本地缓存中已被远程删除的数据。

#### Parameters

| Parameter    | Type       | Description      |
| ------------ | ---------- | ---------------- |
| `entityName` | `string`   | 实体名称         |
| `ids`        | `string`[] | 要删除的 ID 列表 |

#### Returns

`Observable`&lt;`void`&gt;

`Observable<void>`

#### Example

```typescript
adapter.deleteByIds('Product', ['p1', 'p2']).subscribe();
```

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`deleteByIds`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#deletebyids)

---

### disconnect() \{#disconnect\}

```ts
disconnect(): Promise<void>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:162

断开连接并释放底层句柄。

#### Returns

`Promise`&lt;`void`&gt;

#### Remarks

与 `AiaoRx.destroy()` 不同，断开是**可逆**的：同一个适配器实例之后还能再 `connect()`。
实现须幂等——未连接时调用是空操作而不是抛错。

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`disconnect`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#disconnect)

---

### dropStorage() \{#dropstorage\}

```ts
dropStorage(): Promise<void>;
```

Defined in: [rx-adapter-sqlite-wasm/src/AiaoRxAdapterSqlite.ts:57](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/AiaoRxAdapterSqlite.ts#L57)

删掉本库的持久存储（只读检出位回收快照库，US-313）。

#### Returns

`Promise`&lt;`void`&gt;

#### Throws

[AiaoRxAdapterSqliteError](/api/rx-adapter-sqlite-wasm/classes/AiaoRxAdapterSqliteError.md) 还连着；IndexedDB 库被别处挡住、OPFS 文件仍被占用；VFS 不支持删除

#### Remarks

位置与连接时同一套推导（库文件 `<库名>.sqlite`）：`idb` / `idb-memory` 是独立的 IndexedDB 库
`<库名>.sqlite.db`，`opfs` 是 OPFS 根目录下的库文件与 `-journal` / `-wal`；`memory` 断开即无。
`fs-handle` 的根目录由调用方给，不知道删哪里。

#### Overrides

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`dropStorage`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#dropstorage)

---

### dropWorktreeTableSet() \{#dropworktreetableset\}

```ts
dropWorktreeTableSet(executor, tableSet): Promise<void>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:255

在调用方的事务里删掉一套可写检出位的表（US-314 B1.5）：按目录找，先摘触发器再删表。

#### Parameters

| Parameter  | Type                                                               | Description                |
| ---------- | ------------------------------------------------------------------ | -------------------------- |
| `executor` | [`TransactionExecutor`](/api/rx/interfaces/TransactionExecutor.md) | 本适配器上一个事务的执行器 |
| `tableSet` | [`WorktreeTableSet`](/api/rx/classes/WorktreeTableSet.md)          | 要删的表集                 |

#### Returns

`Promise`&lt;`void`&gt;

#### Throws

[AiaoRxAdapterSqliteError](/api/rx-adapter-sqlite-wasm/classes/AiaoRxAdapterSqliteError.md) 给的是主表集时

#### Remarks

分支表上的持有键不归这里放，关闭检出位的流程在同一笔事务里自己放。

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`dropWorktreeTableSet`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#dropworktreetableset)

---

### emitChangeError() \{#emitchangeerror\}

```ts
emitChangeError(event): void;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:135

报告一次变更处理失败。

#### Parameters

| Parameter | Type                                                                                         | Description |
| --------- | -------------------------------------------------------------------------------------------- | ----------- |
| `event`   | [`SqliteChangeErrorEvent`](/api/rx-adapter-sqlite-core/interfaces/SqliteChangeErrorEvent.md) | 失败详情    |

#### Returns

`void`

#### Remarks

由变更处理管线（`handle_rx_change`）调用，不面向应用代码。本方法**永不抛出**：
它所在的路径没有调用方能接住异常，抛出只会变成 unhandled rejection。

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`emitChangeError`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#emitchangeerror)

---

### getAiaoRxChangeSequence() \{#getaiaorxchangesequence\}

```ts
getAiaoRxChangeSequence(): Promise<number>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:358

#### Returns

`Promise`&lt;`number`&gt;

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`getAiaoRxChangeSequence`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#getaiaorxchangesequence)

---

### getEntityByRowId() \{#getentitybyrowid\}

```ts
getEntityByRowId(rowId, EntityType): any;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:301

#### Parameters

| Parameter    | Type                                               |
| ------------ | -------------------------------------------------- |
| `rowId`      | `bigint`                                           |
| `EntityType` | [`EntityType`](/api/rx/type-aliases/EntityType.md) |

#### Returns

`any`

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`getEntityByRowId`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#getentitybyrowid)

---

### getMetadataByIds() \{#getmetadatabyids\}

```ts
getMetadataByIds(entityName, ids): Observable<Map<string, string>>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:360

获取指定 ID 列表的元数据（QueryCache 专用）

用于本地缓存新鲜度检查，返回 ID → updatedAt 映射。

#### Parameters

| Parameter    | Type       | Description  |
| ------------ | ---------- | ------------ |
| `entityName` | `string`   | 实体名称     |
| `ids`        | `string`[] | 实体 ID 列表 |

#### Returns

`Observable`&lt;`Map`&lt;`string`, `string`&gt;&gt;

`Observable<Map<string, string>>` - ID → updatedAt 映射

#### Example

```typescript
adapter.getMetadataByIds('Product', ['p1', 'p2']).subscribe(map => {
  // map: Map `{ 'p1' => '2026-01-12T10:00:00Z', 'p2' => '2026-01-12T09:30:00Z' }`
});
```

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`getMetadataByIds`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#getmetadatabyids)

---

### getRepository() \{#getrepository\}

```ts
getRepository<T, RT>(EntityType): RT;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:136

#### Type Parameters

| Type Parameter                                                                                   | Default type                                                                             |
| ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| <a id="type-parameter-t-3"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) | -                                                                                        |
| <a id="type-parameter-rt"></a> `RT`                                                              | [`SqliteRepository`](/api/rx-adapter-sqlite-wasm/classes/SqliteRepository.md)&lt;`T`&gt; |

#### Parameters

| Parameter    | Type |
| ------------ | ---- |
| `EntityType` | `T`  |

#### Returns

`RT`

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`getRepository`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#getrepository)

---

### getRowIdByEntity() \{#getrowidbyentity\}

```ts
getRowIdByEntity(entity): bigint | undefined;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:302

#### Parameters

| Parameter | Type  |
| --------- | ----- |
| `entity`  | `any` |

#### Returns

`bigint` \| `undefined`

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`getRowIdByEntity`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#getrowidbyentity)

---

### importWorktreeSnapshot() \{#importworktreesnapshot\}

```ts
importWorktreeSnapshot(snapshot): Promise<void>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:99

把主库读出的行与增量写进本库（只读检出位建快照，US-313）。

#### Parameters

| Parameter  | Type                                                                     | Description                |
| ---------- | ------------------------------------------------------------------------ | -------------------------- |
| `snapshot` | [`WorktreeSnapshotImport`](/api/rx/interfaces/WorktreeSnapshotImport.md) | 要复制的表与叠在上面的增量 |

#### Returns

`Promise`&lt;`void`&gt;

#### Throws

[AiaoRxAdapterSqliteError](/api/rx-adapter-sqlite-wasm/classes/AiaoRxAdapterSqliteError.md) 本库装着捕获运行时

#### Remarks

一个事务，不派发事件：快照实例的实体都是 `log: false`，没有变更日志可推出事件。
增量与切分支同一份 SQL 生成，只是加密列走信封直通。

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`importWorktreeSnapshot`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#importworktreesnapshot)

---

### internalQuery() \{#internalquery\}

```ts
internalQuery(sql, bindings?): Promise<SqliteSuccessResult>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:357

#### Parameters

| Parameter   | Type                                                                                         |
| ----------- | -------------------------------------------------------------------------------------------- |
| `sql`       | `string`                                                                                     |
| `bindings?` | [`SQLiteCompatibleType`](/api/rx-adapter-sqlite-core/type-aliases/SQLiteCompatibleType.md)[] |

#### Returns

`Promise`&lt;[`SqliteSuccessResult`](/api/rx-adapter-sqlite-core/interfaces/SqliteSuccessResult.md)&gt;

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`internalQuery`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#internalquery)

---

### isEncryptedAtRest() \{#isencryptedatrest\}

```ts
isEncryptedAtRest(value): boolean;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:78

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

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`isEncryptedAtRest`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#isencryptedatrest)

---

### isTableExisted() \{#istableexisted\}

```ts
isTableExisted<T>(EntityType): Promise<boolean>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:231

#### Type Parameters

| Type Parameter                                                                                   |
| ------------------------------------------------------------------------------------------------ |
| <a id="type-parameter-t-4"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

#### Parameters

| Parameter    | Type |
| ------------ | ---- |
| `EntityType` | `T`  |

#### Returns

`Promise`&lt;`boolean`&gt;

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`isTableExisted`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#istableexisted)

---

### listWorktreeTableSetSuffixes() \{#listworktreetablesetsuffixes\}

```ts
listWorktreeTableSetSuffixes(executor): Promise<readonly string[]>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:262

按目录列出现存的可写检出位表集（US-314 B2.6）：表名末尾是 `$<后缀>` 的表各属于哪一套。

#### Parameters

| Parameter  | Type                                                               | Description                |
| ---------- | ------------------------------------------------------------------ | -------------------------- |
| `executor` | [`TransactionExecutor`](/api/rx/interfaces/TransactionExecutor.md) | 本适配器上一个事务的执行器 |

#### Returns

`Promise`&lt;readonly `string`[]&gt;

表集后缀，排好序、不重复；配置里实体的主表恰好长成这个形状时不算

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`listWorktreeTableSetSuffixes`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#listworktreetablesetsuffixes)

---

### mergeChanges() \{#mergechanges\}

```ts
mergeChanges(
   actions,
   localChanges?,
   disableTriggers?
): Promise<void>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:298

应用压缩后的变更到本地实体表

实现策略（SQLite）：

1. 将 actions 转换为 SQL 操作
2. 在事务中：
   a) 执行 SQL 操作实体表（INSERT/UPDATE/DELETE）
   b) 批量插入 localChanges 到 AiaoRxChange 表（用于历史追踪）
3. 发送本地事件通知 UI 更新

#### Parameters

| Parameter          | Type                                                                      | Description                                               |
| ------------------ | ------------------------------------------------------------------------- | --------------------------------------------------------- |
| `actions`          | [`SwitchVersionActions`](/api/rx/interfaces/SwitchVersionActions.md)      | 压缩后的变更操作集合（从远程 pull 来的）                  |
| `localChanges?`    | `Omit`&lt;[`AiaoRxChange`](/api/rx/classes/AiaoRxChange.md), `"id"`&gt;[] | 需要保存到本地 AiaoRxChange 表的记录（可选）              |
| `disableTriggers?` | `boolean`                                                                 | 是否禁用触发器（用于 pull 等操作，避免创建 AiaoRxChange） |

#### Returns

`Promise`&lt;`void`&gt;

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`mergeChanges`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#mergechanges)

---

### migrateSystemSchema() \{#migratesystemschema\}

```ts
migrateSystemSchema(): Promise<void>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:280

在应用迁移或仓储运行前升级 AiaoRx 拥有的表。
不需要持久化系统 schema 状态的 adapter 保持默认的 no-op 实现。

#### Returns

`Promise`&lt;`void`&gt;

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`migrateSystemSchema`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#migratesystemschema)

---

### mutations() \{#mutations\}

```ts
mutations<T>(options): Promise<InstanceType<T>[]>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:230

批量修改实体（创建/更新/删除）

#### Type Parameters

| Type Parameter                                                                                   |
| ------------------------------------------------------------------------------------------------ |
| <a id="type-parameter-t-5"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

#### Parameters

| Parameter | Type                                                                        |
| --------- | --------------------------------------------------------------------------- |
| `options` | [`AiaoRxMutationsMap`](/api/rx/interfaces/AiaoRxMutationsMap.md)&lt;`T`&gt; |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;[]&gt;

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`mutations`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#mutations)

---

### persistentBackupStorage() \{#persistentbackupstorage\}

```ts
protected persistentBackupStorage(label): SqliteBackupStorage;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:389

生成持久化存储后端的描述。

#### Parameters

| Parameter | Type     | Description                                 |
| --------- | -------- | ------------------------------------------- |
| `label`   | `string` | 写进 manifest 的存储名，例如 `idb` / `opfs` |

#### Returns

[`SqliteBackupStorage`](/api/rx-adapter-sqlite-core/type-aliases/SqliteBackupStorage.md)

`storageKey` 为 `<adapter>:<label>:<dbName>` 的持久化后端

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`persistentBackupStorage`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#persistentbackupstorage)

---

### physicalTableNames() \{#physicaltablenames\}

```ts
physicalTableNames(metadata): readonly string[];
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:296

SQLite 家族把命名空间折进表名：`public$todos`。

#### Parameters

| Parameter  | Type                                                       | Description |
| ---------- | ---------------------------------------------------------- | ----------- |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md) | 实体元数据  |

#### Returns

readonly `string`[]

逻辑名（基类那一份）加上本家族真正建出来的那个名字

#### Remarks

覆写的全部意义是**让规则只有一份**：名字由 get\_table\_name\_by\_metadata 给出，
与建表、查询、触发器用的是同一个函数。在它之前，`@aiao/rx-plugin-working-tree` 的
版本化域按 `'$'` 自己拼了一份；拼法一改，那份不会报错，只会开始认不出这张表，于是
raw 写门禁对它静默放行。

保留基类给的逻辑名而不是只交折叠名：raw 判定宁可**多认**一个名字——多认只是多挡下
一条在本后端本来也跑不通的语句；少认的那一个恰好是绕过捕获的写会用的名字。

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`physicalTableNames`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#physicaltablenames)

---

### query() \{#query\}

```ts
query(sql, bindings?): Promise<SqliteSuccessResult>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:310

#### Parameters

| Parameter   | Type                                                                                         |
| ----------- | -------------------------------------------------------------------------------------------- |
| `sql`       | `string`                                                                                     |
| `bindings?` | [`SQLiteCompatibleType`](/api/rx-adapter-sqlite-core/type-aliases/SQLiteCompatibleType.md)[] |

#### Returns

`Promise`&lt;[`SqliteSuccessResult`](/api/rx-adapter-sqlite-core/interfaces/SqliteSuccessResult.md)&gt;

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`query`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#query)

---

### rawQuery() \{#rawquery\}

```ts
rawQuery(sql, params?): Promise<RawQueryResult>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:328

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
`gateRawWrite` 是本类唯一要写对的地方。判定本身一个字都不在这里重写——六份实现里只要有一份
把词法归一化写松，整条防线就有洞，而那个洞不会在任何一个后端自己的测试里现形。

这一句覆盖 **5 个 v1 适配器**（wa-sqlite / sqlite-wasm / sqlite / sqliteai / electron）：
它们都继承本类且都不覆写 `rawQuery`。在五个子类里各写一遍是 T064「不各写一份」明确排除的
形态；哪天某个子类真的覆写了 `rawQuery`，它就得自己接上，这一点由 T068 的 6 个一致性调用点兜住。

已登记的业务表在开事务前拒绝；原本会放行的调用在执行事务内重读物理目录，再过同一道门禁，
防止漏掉别的实例新建的影子表。两次判定都在业务语句下发之前。引导窗内未装捕获时保持原行为。

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`rawQuery`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#rawquery)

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

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:88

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

SQLite 原值的行，按 rowid 分页

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`readWorktreeSnapshotPage`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#readworktreesnapshotpage)

---

### ready() \{#ready\}

```ts
protected ready(): Promise<void>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:426

就绪门：**必须在获取队列槽位之前调用，绝不能在队列任务内部调用**。

#### Returns

`Promise`&lt;`void`&gt;

#### Remarks

队列并发度为 1。在临界区里等 `AiaoRx.connect()` 会成环：`AiaoRx.connect()` 的首装路径要靠
队列后方的水位线事务才能完成，而那个事务永远拿不到被占住的槽位（实测轨迹见设计文档 §1.2）。

门等的是**整个 `AiaoRx.connect()`**，不是「本适配器的 client 连上了没」。两者之间隔着建表、
系统迁移与水位线；曾经按 client 状态放行，于是这段窗口内到达的外部写直接打在还没建出来的
表上（`no such table`）。`AiaoRx.connect()` 自身按名字缓存 promise，已完成时这里只是多一次
微任务跳转。

引导链路自己**不得**走这道门（那是等自己），一律经 [bootstrapTransaction](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#bootstraptransaction)。

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`ready`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#ready)

---

### reconcileEntityIndexes()? \{#reconcileentityindexes\}

```ts
reconcileEntityIndexes ? EntityTypes : Promise<void>;
```

Defined in: packages/rx/dist/rx-adapter.d.ts:631

在用户迁移和缺表补建后幂等收敛实体索引。

#### Parameters

| Parameter     | Type                                                 |
| ------------- | ---------------------------------------------------- |
| `EntityTypes` | [`EntityType`](/api/rx/type-aliases/EntityType.md)[] |

#### Returns

`Promise`&lt;`void`&gt;

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`reconcileEntityIndexes`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#reconcileentityindexes)

---

### removeCacheEntity() \{#removecacheentity\}

```ts
removeCacheEntity(entity): void;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:300

#### Parameters

| Parameter | Type  |
| --------- | ----- |
| `entity`  | `any` |

#### Returns

`void`

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`removeCacheEntity`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#removecacheentity)

---

### removeChangeErrorListener() \{#removechangeerrorlistener\}

```ts
removeChangeErrorListener(listener): void;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:125

取消 [addChangeErrorListener](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#addchangeerrorlistener) 的订阅。

#### Parameters

| Parameter  | Type                                                                                                 | Description                |
| ---------- | ---------------------------------------------------------------------------------------------------- | -------------------------- |
| `listener` | [`SqliteChangeErrorListener`](/api/rx-adapter-sqlite-core/type-aliases/SqliteChangeErrorListener.md) | 注册时传入的同一个函数引用 |

#### Returns

`void`

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`removeChangeErrorListener`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#removechangeerrorlistener)

---

### removeMany() \{#removemany\}

```ts
removeMany<T>(entities): Promise<InstanceType<T>[]>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:229

批量删除实体。

#### Type Parameters

| Type Parameter                                                                                   |
| ------------------------------------------------------------------------------------------------ |
| <a id="type-parameter-t-6"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

#### Parameters

| Parameter  | Type                        |
| ---------- | --------------------------- |
| `entities` | `InstanceType`&lt;`T`&gt;[] |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;[]&gt;

被删除的实体

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`removeMany`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#removemany)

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
| `RepositoryClass` | [`AdapterRepositoryConstructor`](/api/rx/type-aliases/AdapterRepositoryConstructor.md)&lt;`AiaoRxAdapterSqlite`, `RT`&gt; |

#### Returns

`void`

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`repository`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#repository)

---

### restore() \{#restore\}

```ts
restore(source, options?): Promise<AiaoRxRestoreResult>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:216

把 [backup](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#backup) 产出的归档恢复进本 adapter 配置的空存储。

#### Parameters

| Parameter  | Type                                                                                     | Description                              |
| ---------- | ---------------------------------------------------------------------------------------- | ---------------------------------------- |
| `source`   | `ReadableStream`&lt;`Uint8Array`&lt;`ArrayBufferLike`&gt;&gt;                            | 归档字节流                               |
| `options?` | [`SqliteRestoreOptions`](/api/rx-adapter-sqlite-core/interfaces/SqliteRestoreOptions.md) | 取消信号、阶段回调和可选的 SQLite 迁移源 |

#### Returns

`Promise`&lt;[`AiaoRxRestoreResult`](/api/rx/interfaces/AiaoRxRestoreResult.md)&gt;

结束标记与 manifest

#### Remarks

必须在 `rx.connect()` 之前调用（经 `rx.getAdapter(name)` 拿到尚未连接的实例）：已连接或正在恢复时
报 `target_busy`。只写入**空**目标，兼容性（adapter、引擎大版本、虚表模块、系统表 / 变更编码版本、
实体结构指纹、加密认证域）在写入第一条语句之前判定，全部核对通过后才提交。默认要求源适配器同名；
已知的 SQLite 迁移可显式指定 `options.sourceAdapterName`，不会放宽其余校验。

- 持久化存储：恢复完成后正常 `rx.connect()` 即可；恢复中途页面被关，之后的连接报 `restore_incomplete`，
  需先 [cleanupIncompleteRestore](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#cleanupincompleterestore)。
- 内存存储：恢复出来的库只活在本实例里，由下一次 `rx.connect()` 接管；不连接时 [disconnect](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#disconnect) 释放它。

恢复出来的行不产生变更历史；加密库保持锁定。输入流在失败时被取消，成功时只释放读锁。

#### Throws

AiaoRxBackupError 见 AiaoRxBackupErrorCode；`cleanup_pending` 表示失败后连清理也没做完

#### Example

```typescript
rx.adapter('wa-sqlite', db => new AiaoRxAdapterWaSqlite(db, { vfs: 'IDBBatchAtomicVFS' }));
const adapter = await rx.getAdapter('wa-sqlite');
await adapter.restore(file.stream());
await rx.connect('wa-sqlite');
```

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`restore`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#restore)

---

### runInTransaction() \{#runintransaction\}

```ts
runInTransaction<T>(transactionFun, transactionLog?): Promise<Awaited<ReturnType<T>>>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:356

执行事务工作。

#### Type Parameters

| Type Parameter                                                                                                               |
| ---------------------------------------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t-7"></a> `T` _extends_ [`TransactionFun`](/api/rx-adapter-sqlite-core/type-aliases/TransactionFun.md) |

#### Parameters

| Parameter         | Type      | Description                       |
| ----------------- | --------- | --------------------------------- |
| `transactionFun`  | `T`       | 事务工作，参数是当前事务 executor |
| `transactionLog?` | `boolean` | -                                 |

#### Returns

`Promise`&lt;`Awaited`&lt;`ReturnType`&lt;`T`&gt;&gt;&gt;

事务工作的返回值

#### Remarks

真实适配器入口总是新开事务；executor 门面会把事务内的 `runInTransaction()` 映射为
`executor.run()`，复用当前事务且不重新入队。

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`runInTransaction`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#runintransaction)

---

### saveMany() \{#savemany\}

```ts
saveMany<T>(entities): Promise<InstanceType<T>[]>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:228

批量写入实体（不存在则插入，存在则更新）。

#### Type Parameters

| Type Parameter                                                                                   |
| ------------------------------------------------------------------------------------------------ |
| <a id="type-parameter-t-8"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

#### Parameters

| Parameter  | Type                        |
| ---------- | --------------------------- |
| `entities` | `InstanceType`&lt;`T`&gt;[] |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;[]&gt;

落库后的实体；主键、数据库端默认值等由库回填的字段在这里才有值

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`saveMany`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#savemany)

---

### sealWorktreeReadOnly() \{#sealworktreereadonly\}

```ts
sealWorktreeReadOnly(): Promise<void>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:110

把本库封成只读（只读检出位，US-313）：此后这条连接上的写语句被 SQLite 拒绝。

#### Returns

`Promise`&lt;`void`&gt;

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`sealWorktreeReadOnly`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#sealworktreereadonly)

---

### setAiaoRxChangeSequence() \{#setaiaorxchangesequence\}

```ts
setAiaoRxChangeSequence(sequence): Promise<void>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:359

#### Parameters

| Parameter  | Type     |
| ---------- | -------- |
| `sequence` | `number` |

#### Returns

`Promise`&lt;`void`&gt;

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`setAiaoRxChangeSequence`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#setaiaorxchangesequence)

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

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`settleRepositoryTransaction`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#settlerepositorytransaction)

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

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`setWorkingTreeCaptureHook`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#setworkingtreecapturehook)

---

### shadowTablesWritable() \{#shadowtableswritable\}

```ts
protected shadowTablesWritable(): boolean;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:400

本后端能否写虚表的影子表（FTS5 的 `_data`、`_idx` 等）。

#### Returns

`boolean`

能写为 `true`

#### Remarks

归档按行原样保存影子表，恢复时要整表改写它们。默认可以；以 defensive 模式运行 SQLite 的后端改不了影子表，
覆盖为 `false`：含影子表的库备份与恢复都报 `unsupported_combination`，而不是产出一份自己恢复不了的归档，
或写到一半才失败。

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`shadowTablesWritable`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#shadowtableswritable)

---

### sharedClientLockName() \{#sharedclientlockname\}

```ts
protected sharedClientLockName(): string | undefined;
```

Defined in: [rx-adapter-sqlite-wasm/src/AiaoRxAdapterSqlite.ts:110](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/AiaoRxAdapterSqlite.ts#L110)

SharedWorker 传输下多个标签页共用 worker 里那一个客户端：给出跨标签页串行事务的锁名（US-314 B2.3b）。

#### Returns

`string` \| `undefined`

按库名区分的锁名；不走 SharedWorker 时为 `undefined`

#### Remarks

判据与连接时实际走的 transport 同一份：只给 `sharedWorkerInstance`、没写 `sharedWorker: true` 也是共用连接。

#### Overrides

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`sharedClientLockName`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#sharedclientlockname)

---

### switchBranch() \{#switchbranch\}

```ts
switchBranch(options): Promise<void>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:297

#### Parameters

| Parameter | Type                                                               |
| --------- | ------------------------------------------------------------------ |
| `options` | [`SwitchBranchOptions`](/api/rx/interfaces/SwitchBranchOptions.md) |

#### Returns

`Promise`&lt;`void`&gt;

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`switchBranch`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#switchbranch)

---

### transaction() \{#transaction\}

```ts
transaction<T>(transactionFun, transactionLog?): Promise<Awaited<ReturnType<T>>>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:329

通过执行器在同一事务内读写。

#### Type Parameters

| Type Parameter                                                                                                               |
| ---------------------------------------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t-9"></a> `T` _extends_ [`TransactionFun`](/api/rx-adapter-sqlite-core/type-aliases/TransactionFun.md) |

#### Parameters

| Parameter         | Type      | Description            |
| ----------------- | --------- | ---------------------- |
| `transactionFun`  | `T`       | 持有本事务执行器的回调 |
| `transactionLog?` | `boolean` | 是否记录事务日志       |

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

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`transaction`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#transaction)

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
| <a id="type-parameter-t-10"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |
| <a id="type-parameter-r"></a> `R` _extends_ `object`                                              |

#### Parameters

| Parameter    | Type |
| ------------ | ---- |
| `EntityType` | `T`  |
| `repository` | `R`  |

#### Returns

`R`

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`transactionalRepository`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#transactionalrepository)

---

### transactionBusyError() \{#transactionbusyerror\}

```ts
protected transactionBusyError(error): unknown;
```

Defined in: [rx-adapter-sqlite-wasm/src/AiaoRxAdapterSqlite.ts:115](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/AiaoRxAdapterSqlite.ts#L115)

主线程 IndexedDB 的写事务耗尽序幕退避时，交回可以重试的类型化超时。

#### Parameters

| Parameter | Type      |
| --------- | --------- |
| `error`   | `unknown` |

#### Returns

`unknown`

#### Overrides

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`transactionBusyError`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#transactionbusyerror)

---

### upgradeLegacySystemNames() \{#upgradelegacysystemnames\}

```ts
upgradeLegacySystemNames(): Promise<void>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:279

把改名之前（`rx` 改名、系统 schema 10 之前）落盘的系统对象就地升级成现名。

#### Returns

`Promise`&lt;`void`&gt;

#### Remarks

由 `AiaoRx.connect()` 在读迁移表之前调用。新库与已经是现名的库只问一次目录就返回（升级过的库再读一次两行的墓碑），
不开事务。要干活时在与 [migrateSystemSchema](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#migratesystemschema) 同一种独占事务里做完：拿不到锁抛
AiaoRxSystemMigrationLockError、库一行未动；任一步失败整段回滚，库停在改名前的完整状态，下次连接重来。
系统 schema 水位不在这里写，由随后的 [migrateSystemSchema](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#migratesystemschema) 写。

判据（按目录、不看版本号）与改名步骤见 `system/legacy-system-upgrade.ts`，旧名清单见 `system/legacy-system-names.ts`。

#### Throws

AiaoRxSystemMigrationLockError 拿不到独占锁时

#### Throws

AiaoRxBackupError `restore_incomplete`：库里留着恢复进行中标记

#### Throws

[AiaoRxAdapterSqliteError](/api/rx-adapter-sqlite-wasm/classes/AiaoRxAdapterSqliteError.md) `legacy_system_names_conflict`：新旧两套系统表都有内容

#### Throws

EncryptedConfigurationError `keyring_singleton_conflict`：新旧两张密钥环表都有单例行

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`upgradeLegacySystemNames`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#upgradelegacysystemnames)

---

### upsertMany() \{#upsertmany\}

```ts
upsertMany<T>(entityName, data): Observable<void>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:361

批量 upsert 数据（QueryCache 专用）

执行 INSERT OR REPLACE 语义，用于缓存远程拉取的数据。

#### Type Parameters

| Type Parameter                       |
| ------------------------------------ |
| <a id="type-parameter-t-11"></a> `T` |

#### Parameters

| Parameter    | Type     | Description      |
| ------------ | -------- | ---------------- |
| `entityName` | `string` | 实体名称         |
| `data`       | `T`[]    | 要写入的数据列表 |

#### Returns

`Observable`&lt;`void`&gt;

`Observable<void>`

#### Example

```typescript
adapter.upsertMany('Product', [product1, product2]).subscribe();
```

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`upsertMany`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#upsertmany)

---

### version() \{#version\}

```ts
version(): Promise<string>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:163

底层数据库引擎的版本号（如 SQLite 的 `3.45.0`），用于诊断与能力判断。

#### Returns

`Promise`&lt;`string`&gt;

#### Remarks

与系统表水位号（`RX_SYSTEM_SCHEMA_VERSION`）无关，那是 AiaoRx 自己的号。

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`version`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#version)

---

### worktreeTableSetMounted() \{#worktreetablesetmounted\}

```ts
worktreeTableSetMounted(): void;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:309

**`Internal`**

本实例换挂表集之后清掉行号缓存（US-314 B1.4）：行号按物理表记，换了一套表，同一个行号指的是另一行。

#### Returns

`void`

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`worktreeTableSetMounted`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#worktreetablesetmounted)

---

### writeQuery() \{#writequery\}

```ts
writeQuery(sql, bindings?): Promise<SqliteSuccessResult>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/AiaoRxAdapterSqliteBase.d.ts:311

#### Parameters

| Parameter   | Type                                                                                         |
| ----------- | -------------------------------------------------------------------------------------------- |
| `sql`       | `string`                                                                                     |
| `bindings?` | [`SQLiteCompatibleType`](/api/rx-adapter-sqlite-core/type-aliases/SQLiteCompatibleType.md)[] |

#### Returns

`Promise`&lt;[`SqliteSuccessResult`](/api/rx-adapter-sqlite-core/interfaces/SqliteSuccessResult.md)&gt;

#### Inherited from

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md).[`writeQuery`](/api/rx-adapter-sqlite-wasm/interfaces/AiaoRxAdapterSqliteBase.md#writequery)
