# SqliteClient

Defined in: [rx-adapter-sqlite-wasm/src/SqliteClient.ts:167](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/SqliteClient.ts#L167)

类型安全的同步事件调度器。

派发语义与 DOM `EventTarget` 对齐：

- `dispatchEvent` 对监听器集合取**快照**后再遍历。派发过程中新增的监听器
  不会收到本次事件，要等下一次派发；派发过程中移除的监听器**仍会**被本次调用到。
- 监听器抛出的异常不被吞掉，直接向调用方冒泡，后续监听器不再执行。
- 只有 `addEventListener` 会为事件名建立集合；集合被删空后立即回收该事件名，
  避免事件名无界时 Map 持续增长。

## Extends

- [`EventDispatcher`](/api/utils/classes/EventDispatcher.md)&lt;`SqliteClientEvents`&gt;

## Constructors

### Constructor

```ts
new SqliteClient(): SqliteClient;
```

#### Returns

`SqliteClient`

#### Inherited from

[`EventDispatcher`](/api/utils/classes/EventDispatcher.md).[`constructor`](/api/utils/classes/EventDispatcher.md#constructor)

## Methods

### addEventListener() \{#addeventlistener\}

```ts
addEventListener<T>(
   type,
   listener,
   owner?
): void;
```

Defined in: [rx-adapter-sqlite-wasm/src/SqliteClient.ts:245](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/SqliteClient.ts#L245)

登记变更监听。

#### Type Parameters

| Type Parameter                                                         |
| ---------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ keyof `SqliteClientEvents` |

#### Parameters

| Parameter  | Type                                                                                           | Description                                                                |
| ---------- | ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `type`     | `T`                                                                                            | 变更类型                                                                   |
| `listener` | [`EventListener`](/api/utils/type-aliases/EventListener.md)&lt;`SqliteClientEvents`\[`T`\]&gt; | 监听器                                                                     |
| `owner?`   | `string`                                                                                       | 登记它的持有者；给了的话交还时一并摘掉（[SqliteClient.release](#release)） |

#### Returns

`void`

#### Overrides

[`EventDispatcher`](/api/utils/classes/EventDispatcher.md).[`addEventListener`](/api/utils/classes/EventDispatcher.md#addeventlistener)

---

### beginSystemMigrationTransactionSql() \{#beginsystemmigrationtransactionsql\}

```ts
beginSystemMigrationTransactionSql(): string;
```

Defined in: [rx-adapter-sqlite-wasm/src/SqliteClient.ts:343](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/SqliteClient.ts#L343)

系统迁移事务的开始语句（最高强度的锁；写提示同 [SqliteClient.beginTransactionSql](#begintransactionsql)）。

#### Returns

`string`

---

### beginTransactionSql() \{#begintransactionsql\}

```ts
beginTransactionSql(): string;
```

Defined in: [rx-adapter-sqlite-wasm/src/SqliteClient.ts:338](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/SqliteClient.ts#L338)

事务开始语句。`idb` 在 `shared+hint` 锁策略（默认）下先发 `PRAGMA write_hint`：VFS 由共享锁升到保留锁是「拿不到就立即失败」
（免得两个持共享锁的连接互等），同一个库文件的另一条连接（另一个标签页）正在写时，延迟取锁的 `BEGIN` 会在事务中途的第一条写语句上
撞锁；有了写提示，VFS 在取共享锁之前先排队拿写提示锁，写者在起点排队，`IMMEDIATE` 再把保留锁挪到起点。与 wa-sqlite 适配器相同。

#### Returns

`string`

---

### describeBlankDatabase() \{#describeblankdatabase\}

```ts
describeBlankDatabase(): Promise<SqliteBlankDatabase>;
```

Defined in: [rx-adapter-sqlite-wasm/src/SqliteClient.ts:321](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/SqliteClient.ts#L321)

在同一个模块上开一条临时 `:memory:` 连接，描述引擎新建空库本来的样子。

#### Returns

`Promise`&lt;[`SqliteBlankDatabase`](/api/rx-adapter-sqlite-core/interfaces/SqliteBlankDatabase.md)&gt;

空库的对象列表与描述

#### Throws

Error 客户端未初始化

---

### disconnect() \{#disconnect\}

```ts
disconnect(): Promise<void>;
```

Defined in: [rx-adapter-sqlite-wasm/src/SqliteClient.ts:356](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/SqliteClient.ts#L356)

断开数据库连接

幂等：重复调用只关闭一次连接；未初始化时是安全空操作。
init 进行中调用会先等待其结束，避免漏关刚打开的连接。

排空执行队列后同步派发最后一批已提交变更。
监听器异常会被记录，但不会阻断连接关闭。

#### Returns

`Promise`&lt;`void`&gt;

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

| Type Parameter                                                           |
| ------------------------------------------------------------------------ |
| <a id="type-parameter-t-1"></a> `T` _extends_ keyof `SqliteClientEvents` |

#### Parameters

| Parameter | Type                        | Description |
| --------- | --------------------------- | ----------- |
| `type`    | `T`                         | 事件名      |
| `data`    | `SqliteClientEvents`\[`T`\] | 事件数据    |

#### Returns

`void`

#### Throws

监听器抛出的任意异常，原样向上冒泡；其后的监听器不再执行

#### Inherited from

[`EventDispatcher`](/api/utils/classes/EventDispatcher.md).[`dispatchEvent`](/api/utils/classes/EventDispatcher.md#dispatchevent)

---

### execute() \{#execute\}

```ts
execute(sql, bindings?): Promise<SqliteSuccessResult>;
```

Defined in: [rx-adapter-sqlite-wasm/src/SqliteClient.ts:381](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/SqliteClient.ts#L381)

执行 SQL 语句

所有查询自动排队，保证串行执行避免并发冲突

#### Parameters

| Parameter   | Type                                                                                         |
| ----------- | -------------------------------------------------------------------------------------------- |
| `sql`       | `string`                                                                                     |
| `bindings?` | [`SQLiteCompatibleType`](/api/rx-adapter-sqlite-core/type-aliases/SQLiteCompatibleType.md)[] |

#### Returns

`Promise`&lt;[`SqliteSuccessResult`](/api/rx-adapter-sqlite-core/interfaces/SqliteSuccessResult.md)&gt;

#### Throws

客户端未初始化或已断开

---

### hasEventListener() \{#haseventlistener\}

```ts
hasEventListener<T>(type, listener): boolean;
```

Defined in: packages/utils/dist/tools/event.d.ts:40

查询监听器是否已注册。不会为未知事件名建立集合。

#### Type Parameters

| Type Parameter                                                           |
| ------------------------------------------------------------------------ |
| <a id="type-parameter-t-2"></a> `T` _extends_ keyof `SqliteClientEvents` |

#### Parameters

| Parameter  | Type                                                                                           | Description |
| ---------- | ---------------------------------------------------------------------------------------------- | ----------- |
| `type`     | `T`                                                                                            | 事件名      |
| `listener` | [`EventListener`](/api/utils/type-aliases/EventListener.md)&lt;`SqliteClientEvents`\[`T`\]&gt; | 监听器      |

#### Returns

`boolean`

是否已注册

#### Inherited from

[`EventDispatcher`](/api/utils/classes/EventDispatcher.md).[`hasEventListener`](/api/utils/classes/EventDispatcher.md#haseventlistener)

---

### init() \{#init\}

```ts
init(
   dbName,
   options,
   owner?
): Promise<void>;
```

Defined in: [rx-adapter-sqlite-wasm/src/SqliteClient.ts:200](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/SqliteClient.ts#L200)

初始化数据库

#### Parameters

| Parameter | Type                | Description                                                                                         |
| --------- | ------------------- | --------------------------------------------------------------------------------------------------- |
| `dbName`  | `string`            | 数据库名称（不含 .sqlite 扩展名）                                                                   |
| `options` | `LoadModuleOptions` | 加载选项                                                                                            |
| `owner?`  | `string`            | 持有者键：SharedWorker 上每个标签页的适配器各给一个，交还时凭它（[SqliteClient.release](#release)） |

#### Returns

`Promise`&lt;`void`&gt;

#### Throws

disconnect 进行中的客户端不可初始化

#### Throws

[AiaoRxAdapterSqliteError](/api/rx-adapter-sqlite-wasm/classes/AiaoRxAdapterSqliteError.md) 客户端已打开（或正在打开）另一个身份的库：库名、VFS、只读、资源与锁配置
任一不同都拒绝，不登记持有者；断开之后才能换库

---

### release() \{#release\}

```ts
release(owner): Promise<void>;
```

Defined in: [rx-adapter-sqlite-wasm/src/SqliteClient.ts:266](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/SqliteClient.ts#L266)

一个持有者退出：摘掉它带键登记的监听，交还它那一份持有；最后一份交还时断开，之后还能再 `init`（US-314 B2.3b）。

#### Parameters

| Parameter | Type     | Description                                             |
| --------- | -------- | ------------------------------------------------------- |
| `owner`   | `string` | `init` 时给的持有者键；没持有过的、已经交还过的只摘监听 |

#### Returns

`Promise`&lt;`void`&gt;

#### Remarks

SharedWorker 里只有这一个客户端，每个标签页都连着它：一个标签页断开只交还自己那一份，不关别人还在用的连接。
监听经 Comlink 传进来时是 worker 里新造的代理，摘下之后一并释放，标签页那头暴露监听的端口随之关掉。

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

| Type Parameter                                                           |
| ------------------------------------------------------------------------ |
| <a id="type-parameter-t-3"></a> `T` _extends_ keyof `SqliteClientEvents` |

#### Parameters

| Parameter  | Type                                                                                           | Description |
| ---------- | ---------------------------------------------------------------------------------------------- | ----------- |
| `type`     | `T`                                                                                            | 事件名      |
| `listener` | [`EventListener`](/api/utils/type-aliases/EventListener.md)&lt;`SqliteClientEvents`\[`T`\]&gt; | 监听器      |

#### Returns

`void`

#### Inherited from

[`EventDispatcher`](/api/utils/classes/EventDispatcher.md).[`removeEventListener`](/api/utils/classes/EventDispatcher.md#removeeventlistener)

---

### rollbackOrphanTransaction() \{#rollbackorphantransaction\}

```ts
rollbackOrphanTransaction(): Promise<boolean>;
```

Defined in: [rx-adapter-sqlite-wasm/src/SqliteClient.ts:286](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/SqliteClient.ts#L286)

连接上有没结束的事务就回滚它（US-314 B2.3b）。

#### Returns

`Promise`&lt;`boolean`&gt;

回滚了为 `true`；连接本来就在自动提交状态为 `false`

#### Throws

客户端未初始化或已断开

#### Remarks

排在已经送到这个客户端的语句后面判：死掉的标签页送来的语句先跑完，再看它留下的事务还开着没有。
调用方要拿着跨标签页的锁，否则回滚的可能是别的标签页正在跑的事务。

---

### setChangeEventsMuted() \{#setchangeeventsmuted\}

```ts
setChangeEventsMuted(muted): void;
```

Defined in: [rx-adapter-sqlite-wasm/src/SqliteClient.ts:311](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/SqliteClient.ts#L311)

暂停 / 恢复变更事件采集。

#### Parameters

| Parameter | Type      | Description                                        |
| --------- | --------- | -------------------------------------------------- |
| `muted`   | `boolean` | `true` 时 update hook 直接忽略写入，不入批也不派发 |

#### Returns

`void`

#### Remarks

静音是整个客户端的，不分持有者；SharedWorker 传输不支持恢复，共用的客户端不会被静音。

---

### version() \{#version\}

```ts
version(): Promise<string>;
```

Defined in: [rx-adapter-sqlite-wasm/src/SqliteClient.ts:298](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-wasm/src/SqliteClient.ts#L298)

获取 SQLite 版本号

#### Returns

`Promise`&lt;`string`&gt;
