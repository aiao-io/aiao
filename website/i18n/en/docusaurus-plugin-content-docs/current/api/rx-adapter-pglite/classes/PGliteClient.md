# PGliteClient

Defined in: [rx-adapter-pglite/src/PGliteClient.ts:390](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/PGliteClient.ts#L390)

PGlite 客户端：封装 `@electric-sql/pglite` 实例，提供：

- 统一的 query/exec/transaction API（对齐 [IPGliteClient](/api/rx-adapter-pglite/interfaces/IPGliteClient.md)）
- 系统表（rx_change/rx_branch/rx_migration）NOTIFY 监听 + 批量分发
  （16ms trailing 防抖，另有 max-wait 与容量上限兜底，见 [PGliteNotificationBatcher](/api/rx-adapter-pglite/classes/PGliteNotificationBatcher.md)）
- 安全的 disconnect（先 `syncToFs` 再 `close`，避免 IDBFS 关闭后回调抛错）
- LiveQuery 支持（依赖 init 阶段注入的 `live` extension）

通过 `addEventListener(PGliteChangeType.INSERT, fn)` 订阅变更事件，
类型由 [PGliteClientEvents](/api/rx-adapter-pglite/interfaces/PGliteClientEvents.md) 推导。

## Extends

- [`EventDispatcher`](/api/utils/classes/EventDispatcher.md)&lt;[`PGliteClientEvents`](/api/rx-adapter-pglite/interfaces/PGliteClientEvents.md)&gt;

## Implements

- [`IPGliteClient`](/api/rx-adapter-pglite/interfaces/IPGliteClient.md)

## Constructors

### Constructor

```ts
new PGliteClient(serverExtensions?): PGliteClient;
```

Defined in: [rx-adapter-pglite/src/PGliteClient.ts:428](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/PGliteClient.ts#L428)

#### Parameters

| Parameter           | Type                                                                                                          | Default value                 | Description                                                                          |
| ------------------- | ------------------------------------------------------------------------------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------------ |
| `serverExtensions?` | [`PGliteServerExtensionRequirements`](/api/rx-adapter-pglite/interfaces/PGliteServerExtensionRequirements.md) | `NO_PGLITE_SERVER_EXTENSIONS` | 适配器按实体元数据装载的服务端扩展（区间排他要的 `btree_gist`）； 默认不装载任何扩展 |

#### Returns

`PGliteClient`

#### Overrides

[`EventDispatcher`](/api/utils/classes/EventDispatcher.md).[`constructor`](/api/utils/classes/EventDispatcher.md#constructor)

## Accessors

### pendingNotificationCount \{#pendingnotificationcount\}

#### Get Signature

```ts
get pendingNotificationCount(): number;
```

Defined in: [rx-adapter-pglite/src/PGliteClient.ts:420](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/PGliteClient.ts#L420)

尚未分发的 NOTIFY 行事件数量。

##### Returns

`number`

尚未分发的 NOTIFY 行事件数量。

#### Implementation of

[`IPGliteClient`](/api/rx-adapter-pglite/interfaces/IPGliteClient.md).[`pendingNotificationCount`](/api/rx-adapter-pglite/interfaces/IPGliteClient.md#pendingnotificationcount)

## Methods

### addEventListener() \{#addeventlistener\}

```ts
addEventListener<T>(type, listener): void;
```

Defined in: packages/utils/dist/tools/event.d.ts:32

注册监听器。同一 `listener` 重复注册只保留一份（集合语义）。

#### Type Parameters

| Type Parameter                                                                                                                    |
| --------------------------------------------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ keyof [`PGliteClientEvents`](/api/rx-adapter-pglite/interfaces/PGliteClientEvents.md) |

#### Parameters

| Parameter  | Type                                                                                                                                                      | Description |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `type`     | `T`                                                                                                                                                       | 事件名      |
| `listener` | [`EventListener`](/api/utils/type-aliases/EventListener.md)&lt;[`PGliteClientEvents`](/api/rx-adapter-pglite/interfaces/PGliteClientEvents.md)\[`T`\]&gt; | 监听器      |

#### Returns

`void`

#### Inherited from

[`EventDispatcher`](/api/utils/classes/EventDispatcher.md).[`addEventListener`](/api/utils/classes/EventDispatcher.md#addeventlistener)

---

### describeQuery() \{#describequery\}

```ts
describeQuery(query, options?): Promise<DescribeQueryResult>;
```

Defined in: [rx-adapter-pglite/src/PGliteClient.ts:468](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/PGliteClient.ts#L468)

描述查询

#### Parameters

| Parameter  | Type           | Description  |
| ---------- | -------------- | ------------ |
| `query`    | `string`       | 要描述的查询 |
| `options?` | `QueryOptions` | -            |

#### Returns

`Promise`&lt;`DescribeQueryResult`&gt;

查询结果类型的描述

#### Remarks

可选：`DescribeQueryResult` 里挂着解析器函数，跨不了结构化克隆，因此 US-208 的桌面
代理客户端提供不了它。适配器自身一处都没调用，声明成必需只会把「本地实现不了」
变成「必须编一个假的」。

#### Implementation of

[`IPGliteClient`](/api/rx-adapter-pglite/interfaces/IPGliteClient.md).[`describeQuery`](/api/rx-adapter-pglite/interfaces/IPGliteClient.md#describequery)

---

### disconnect() \{#disconnect\}

```ts
disconnect(): Promise<void>;
```

Defined in: [rx-adapter-pglite/src/PGliteClient.ts:565](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/PGliteClient.ts#L565)

安全断开 PGlite 连接：取消订阅、清空待处理事件、`syncToFs` 后 close。

在 `relaxedDurability` + IDBFS 后端下，必须先 `syncToFs` 把 cursor 写回，
否则关闭后 Emscripten 残余回调会抛 `InvalidStateError`。
durability flush 失败时仍会释放全部资源，随后抛出 `DURABILITY_LOST`。

#### Returns

`Promise`&lt;`void`&gt;

#### Implementation of

[`IPGliteClient`](/api/rx-adapter-pglite/interfaces/IPGliteClient.md).[`disconnect`](/api/rx-adapter-pglite/interfaces/IPGliteClient.md#disconnect)

---

### dispatchEvent() \{#dispatchevent\}

```ts
dispatchEvent<T>(type, data): void;
```

Defined in: packages/utils/dist/tools/event.d.ts:60

同步派发事件。

遍历的是快照而非实时集合：监听器在处理过程中 `addEventListener` 不会自喂
本轮迭代（否则单次同步派发可被第三方监听器无限延长，UTL-011）。

#### Type Parameters

| Type Parameter                                                                                                                      |
| ----------------------------------------------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t-1"></a> `T` _extends_ keyof [`PGliteClientEvents`](/api/rx-adapter-pglite/interfaces/PGliteClientEvents.md) |

#### Parameters

| Parameter | Type                                                                                   | Description |
| --------- | -------------------------------------------------------------------------------------- | ----------- |
| `type`    | `T`                                                                                    | 事件名      |
| `data`    | [`PGliteClientEvents`](/api/rx-adapter-pglite/interfaces/PGliteClientEvents.md)\[`T`\] | 事件数据    |

#### Returns

`void`

#### Throws

监听器抛出的任意异常，原样向上冒泡；其后的监听器不再执行

#### Inherited from

[`EventDispatcher`](/api/utils/classes/EventDispatcher.md).[`dispatchEvent`](/api/utils/classes/EventDispatcher.md#dispatchevent)

---

### exec() \{#exec\}

```ts
exec(query, options?): Promise<Results[]>;
```

Defined in: [rx-adapter-pglite/src/PGliteClient.ts:460](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/PGliteClient.ts#L460)

执行 SQL 查询，可以包含多个语句
使用 PostgreSQL 的"简单查询"协议消息

#### Parameters

| Parameter  | Type           | Description  |
| ---------- | -------------- | ------------ |
| `query`    | `string`       | 要执行的查询 |
| `options?` | `QueryOptions` | -            |

#### Returns

`Promise`&lt;`Results`[]&gt;

查询的结果

#### Implementation of

[`IPGliteClient`](/api/rx-adapter-pglite/interfaces/IPGliteClient.md).[`exec`](/api/rx-adapter-pglite/interfaces/IPGliteClient.md#exec)

---

### flushPendingNotifications() \{#flushpendingnotifications\}

```ts
flushPendingNotifications(): Promise<boolean>;
```

Defined in: [rx-adapter-pglite/src/PGliteClient.ts:547](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/PGliteClient.ts#L547)

立即冲刷未发送的 NOTIFY 事件，绕过 16ms 防抖。

用于测试断言"事件已分发"的场景，或在关键路径（事务提交后）需要立即感知变更。

#### Returns

`Promise`&lt;`boolean`&gt;

调用时是否存在待处理事件

---

### forceClose() \{#forceclose\}

```ts
forceClose(): Promise<void>;
```

Defined in: [rx-adapter-pglite/src/PGliteClient.ts:573](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/PGliteClient.ts#L573)

跳过 durability flush，直接取消订阅并关闭 runtime。
调用方必须显式接受尚未落盘的数据可能丢失。

#### Returns

`Promise`&lt;`void`&gt;

#### Implementation of

[`IPGliteClient`](/api/rx-adapter-pglite/interfaces/IPGliteClient.md).[`forceClose`](/api/rx-adapter-pglite/interfaces/IPGliteClient.md#forceclose)

---

### hasEventListener() \{#haseventlistener\}

```ts
hasEventListener<T>(type, listener): boolean;
```

Defined in: packages/utils/dist/tools/event.d.ts:40

查询监听器是否已注册。不会为未知事件名建立集合。

#### Type Parameters

| Type Parameter                                                                                                                      |
| ----------------------------------------------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t-2"></a> `T` _extends_ keyof [`PGliteClientEvents`](/api/rx-adapter-pglite/interfaces/PGliteClientEvents.md) |

#### Parameters

| Parameter  | Type                                                                                                                                                      | Description |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `type`     | `T`                                                                                                                                                       | 事件名      |
| `listener` | [`EventListener`](/api/utils/type-aliases/EventListener.md)&lt;[`PGliteClientEvents`](/api/rx-adapter-pglite/interfaces/PGliteClientEvents.md)\[`T`\]&gt; | 监听器      |

#### Returns

`boolean`

是否已注册

#### Inherited from

[`EventDispatcher`](/api/utils/classes/EventDispatcher.md).[`hasEventListener`](/api/utils/classes/EventDispatcher.md#haseventlistener)

---

### hasStoragePeer() \{#hasstoragepeer\}

```ts
hasStoragePeer(): boolean;
```

Defined in: [rx-adapter-pglite/src/PGliteClient.ts:481](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/PGliteClient.ts#L481)

判断当前是否有其他存活客户端持有同一份持久化存储。

#### Returns

`boolean`

#### Implementation of

[`IPGliteClient`](/api/rx-adapter-pglite/interfaces/IPGliteClient.md).[`hasStoragePeer`](/api/rx-adapter-pglite/interfaces/IPGliteClient.md#hasstoragepeer)

---

### init() \{#init\}

```ts
init(dbName, options): Promise<void>;
```

Defined in: [rx-adapter-pglite/src/PGliteClient.ts:442](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/PGliteClient.ts#L442)

初始化 PGlite 运行时并订阅系统表 NOTIFY 频道。

必须在任何 query/exec 之前调用。重复调用会先完整关闭旧运行时，
并发调用共享同一个初始化任务。

#### Parameters

| Parameter | Type                                                                              | Description                                           |
| --------- | --------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `dbName`  | `string`                                                                          | 数据库名（用于 IndexedDB 持久化与 Worker 命名）       |
| `options` | [`PGliteClientOptions`](/api/rx-adapter-pglite/interfaces/PGliteClientOptions.md) | PGlite 选项；`store: 'memory'` 用于测试，其他值持久化 |

#### Returns

`Promise`&lt;`void`&gt;

#### Implementation of

[`IPGliteClient`](/api/rx-adapter-pglite/interfaces/IPGliteClient.md).[`init`](/api/rx-adapter-pglite/interfaces/IPGliteClient.md#init)

---

### liveQuery() \{#livequery\}

```ts
liveQuery<T>(
   query,
   params?,
   callback?
): Promise<LiveQuery<T>>;
```

Defined in: [rx-adapter-pglite/src/PGliteClient.ts:532](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/PGliteClient.ts#L532)

创建 live query，借助 @electric-sql/pglite/live 插件。
依赖 init() 时已加载的 `live` extension。

#### Type Parameters

| Type Parameter                      |
| ----------------------------------- |
| <a id="type-parameter-t-3"></a> `T` |

#### Parameters

| Parameter   | Type                  |
| ----------- | --------------------- |
| `query`     | `string`              |
| `params?`   | `unknown`[] \| `null` |
| `callback?` | (`results`) => `void` |

#### Returns

`Promise`&lt;`LiveQuery`&lt;`T`&gt;&gt;

#### Implementation of

[`IPGliteClient`](/api/rx-adapter-pglite/interfaces/IPGliteClient.md).[`liveQuery`](/api/rx-adapter-pglite/interfaces/IPGliteClient.md#livequery)

---

### query() \{#query\}

```ts
query<T>(
   query,
   params?,
   options?
): Promise<Results<T>>;
```

Defined in: [rx-adapter-pglite/src/PGliteClient.ts:464](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/PGliteClient.ts#L464)

执行单个 SQL 语句
使用 PostgreSQL 的"扩展查询"协议消息

#### Type Parameters

| Type Parameter                      |
| ----------------------------------- |
| <a id="type-parameter-t-4"></a> `T` |

#### Parameters

| Parameter  | Type           | Description      |
| ---------- | -------------- | ---------------- |
| `query`    | `string`       | 要执行的查询语句 |
| `params?`  | `unknown`[]    | 查询的可选参数   |
| `options?` | `QueryOptions` | -                |

#### Returns

`Promise`&lt;`Results`&lt;`T`&gt;&gt;

查询的结果

#### Implementation of

[`IPGliteClient`](/api/rx-adapter-pglite/interfaces/IPGliteClient.md).[`query`](/api/rx-adapter-pglite/interfaces/IPGliteClient.md#query)

---

### removeAllEventListeners() \{#removealleventlisteners\}

```ts
removeAllEventListeners(): void;
```

Defined in: packages/utils/dist/tools/event.d.ts:62

清空所有事件名下的全部监听器。

#### Returns

`void`

#### Inherited from

[`EventDispatcher`](/api/utils/classes/EventDispatcher.md).[`removeAllEventListeners`](/api/utils/classes/EventDispatcher.md#removealleventlisteners)

---

### removeEventListener() \{#removeeventlistener\}

```ts
removeEventListener<T>(type, listener): void;
```

Defined in: packages/utils/dist/tools/event.d.ts:49

移除监听器。未知事件名或未注册的监听器都是无操作，且不会建立空集合。

若在 `dispatchEvent` 过程中移除，被移除者**仍会**收到本次事件（快照语义）。

#### Type Parameters

| Type Parameter                                                                                                                      |
| ----------------------------------------------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t-5"></a> `T` _extends_ keyof [`PGliteClientEvents`](/api/rx-adapter-pglite/interfaces/PGliteClientEvents.md) |

#### Parameters

| Parameter  | Type                                                                                                                                                      | Description |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `type`     | `T`                                                                                                                                                       | 事件名      |
| `listener` | [`EventListener`](/api/utils/type-aliases/EventListener.md)&lt;[`PGliteClientEvents`](/api/rx-adapter-pglite/interfaces/PGliteClientEvents.md)\[`T`\]&gt; | 监听器      |

#### Returns

`void`

#### Inherited from

[`EventDispatcher`](/api/utils/classes/EventDispatcher.md).[`removeEventListener`](/api/utils/classes/EventDispatcher.md#removeeventlistener)

---

### runExclusive() \{#runexclusive\}

```ts
runExclusive<T>(fn): Promise<T>;
```

Defined in: [rx-adapter-pglite/src/PGliteClient.ts:476](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/PGliteClient.ts#L476)

独占运行函数，在函数运行期间不允许其他事务或查询
这在使用 execProtocol 方法时特别有用，因为它们不会被阻塞，
也不会阻塞事务和查询使用的锁

#### Type Parameters

| Type Parameter                      |
| ----------------------------------- |
| <a id="type-parameter-t-6"></a> `T` |

#### Parameters

| Parameter | Type                       | Description  |
| --------- | -------------------------- | ------------ |
| `fn`      | () => `Promise`&lt;`T`&gt; | 要运行的函数 |

#### Returns

`Promise`&lt;`T`&gt;

函数的结果

#### Remarks

可选，理由与 [IPGliteClient.describeQuery](/api/rx-adapter-pglite/interfaces/IPGliteClient.md#describequery) 同类但更硬：`fn` 是调用方的闭包，
跨进程传不过去；真要代理，只能让 renderer 在整个 `fn` 期间扣住主进程那条唯一连接，
而 renderer 崩溃时这把锁就永远松不开了。

#### Implementation of

[`IPGliteClient`](/api/rx-adapter-pglite/interfaces/IPGliteClient.md).[`runExclusive`](/api/rx-adapter-pglite/interfaces/IPGliteClient.md#runexclusive)

---

### snapshotDataDir() \{#snapshotdatadir\}

```ts
snapshotDataDir<T>(fn): Promise<T>;
```

Defined in: [rx-adapter-pglite/src/PGliteClient.ts:510](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/PGliteClient.ts#L510)

独占运行时、做一次 `CHECKPOINT`，然后把 Emscripten 数据目录的遍历交给 `fn`。

#### Type Parameters

| Type Parameter                      |
| ----------------------------------- |
| <a id="type-parameter-t-7"></a> `T` |

#### Parameters

| Parameter | Type                              | Description        |
| --------- | --------------------------------- | ------------------ |
| `fn`      | (`items`) => `Promise`&lt;`T`&gt; | 读取数据目录的回调 |

#### Returns

`Promise`&lt;`T`&gt;

`fn` 的结果

#### Remarks

同时拿住 PGlite 的查询锁与事务锁：`fn` 运行期间没有任何语句能改动数据目录，
于是它看到的就是 checkpoint 之后的一致快照。`fn` 越慢，数据库被挡住越久。

这两把锁只管得住本运行时。IndexedDB 存储上每个连接各有一份内存文件系统，别的连接（同页面的
另一个实例、其他标签页或 Worker）提交后同步进 IndexedDB，却不会出现在本运行时的视图里，
所以存储还有别的持有者、或本连接打开时 / 打开之后有过别的持有者（哪怕它们已经关闭）时，
快照都不代表库的已提交状态，只能拒绝，重新连接后再备份。SQLite 各后端没有这个问题：
所有连接共享同一个数据库文件。

#### Throws

AiaoRxBackupError `unsupported_combination` 运行时不在当前线程（OPFS-AHP Worker），或当前 PGlite 版本缺少快照依赖的内部件；
`target_busy` 同一份 IndexedDB 存储还有其他连接，或本连接打开以来有过其他连接；
`unsupported_combination` IndexedDB 存储所在环境没有 `navigator.locks.query()`

#### Implementation of

[`IPGliteClient`](/api/rx-adapter-pglite/interfaces/IPGliteClient.md).[`snapshotDataDir`](/api/rx-adapter-pglite/interfaces/IPGliteClient.md#snapshotdatadir)

---

### sql() \{#sql\}

```ts
sql<T>(sqlStrings, ...params): Promise<Results<T>>;
```

Defined in: [rx-adapter-pglite/src/PGliteClient.ts:456](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/PGliteClient.ts#L456)

执行单个 SQL 语句，类似于 query，但使用模板语句，其中模板值将被视为参数

使用 PostgreSQL 的"扩展查询"协议消息

#### Type Parameters

| Type Parameter                      |
| ----------------------------------- |
| <a id="type-parameter-t-8"></a> `T` |

#### Parameters

| Parameter    | Type                   |
| ------------ | ---------------------- |
| `sqlStrings` | `TemplateStringsArray` |
| ...`params`  | `unknown`[]            |

#### Returns

`Promise`&lt;`Results`&lt;`T`&gt;&gt;

查询的结果

#### Example

```ts
const results = await db.sql`SELECT * FROM ${identifier`foo`} WHERE id = ${id}`;
```

#### Implementation of

[`IPGliteClient`](/api/rx-adapter-pglite/interfaces/IPGliteClient.md).[`sql`](/api/rx-adapter-pglite/interfaces/IPGliteClient.md#sql)

---

### transaction() \{#transaction\}

```ts
transaction<T>(callback): Promise<T>;
```

Defined in: [rx-adapter-pglite/src/PGliteClient.ts:472](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/PGliteClient.ts#L472)

执行事务

#### Type Parameters

| Type Parameter                      |
| ----------------------------------- |
| <a id="type-parameter-t-9"></a> `T` |

#### Parameters

| Parameter  | Type                           | Description            |
| ---------- | ------------------------------ | ---------------------- |
| `callback` | (`tx`) => `Promise`&lt;`T`&gt; | 接收事务对象的回调函数 |

#### Returns

`Promise`&lt;`T`&gt;

事务的结果

#### Implementation of

[`IPGliteClient`](/api/rx-adapter-pglite/interfaces/IPGliteClient.md).[`transaction`](/api/rx-adapter-pglite/interfaces/IPGliteClient.md#transaction)

---

### version() \{#version\}

```ts
version(): Promise<string>;
```

Defined in: [rx-adapter-pglite/src/PGliteClient.ts:582](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/PGliteClient.ts#L582)

返回底层 PostgreSQL 版本字符串（执行 `SELECT version()`）。

主要用于诊断与日志，不要在热路径调用。

#### Returns

`Promise`&lt;`string`&gt;

#### Implementation of

[`IPGliteClient`](/api/rx-adapter-pglite/interfaces/IPGliteClient.md).[`version`](/api/rx-adapter-pglite/interfaces/IPGliteClient.md#version)
