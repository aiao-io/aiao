# SqliteaiClient

Defined in: [rx-adapter-sqliteai/src/SqliteaiClient.ts:13](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqliteai/src/SqliteaiClient.ts#L13)

SqliteAI 的 oo1 客户端实现。

仅声明 `clientName` 与 `loadModule`，其余生命周期（init / disconnect / 事件批处理 /
队列 / 自定义函数注册 / OPFS fallback）全部由 `Oo1ClientBase` 提供。

## Extends

- [`Oo1ClientBase`](/api/rx-adapter-sqlite-core/classes/Oo1ClientBase.md)&lt;[`SqliteaiLoadOptions`](/api/rx-adapter-sqliteai/type-aliases/SqliteaiLoadOptions.md)&gt;

## Constructors

### Constructor

```ts
new SqliteaiClient(): SqliteaiClient;
```

#### Returns

`SqliteaiClient`

#### Inherited from

[`Oo1ClientBase`](/api/rx-adapter-sqlite-core/classes/Oo1ClientBase.md).[`constructor`](/api/rx-adapter-sqlite-core/classes/Oo1ClientBase.md#constructor)

## Properties

### db \{#db\}

```ts
protected db: Oo1Database;
```

Defined in: packages/rx-adapter-sqlite-core/dist/Oo1ClientBase.d.ts:69

#### Inherited from

[`Oo1ClientBase`](/api/rx-adapter-sqlite-core/classes/Oo1ClientBase.md).[`db`](/api/rx-adapter-sqlite-core/classes/Oo1ClientBase.md#db)

---

### sqlite3 \{#sqlite3\}

```ts
protected sqlite3: Oo1Static;
```

Defined in: packages/rx-adapter-sqlite-core/dist/Oo1ClientBase.d.ts:68

#### Inherited from

[`Oo1ClientBase`](/api/rx-adapter-sqlite-core/classes/Oo1ClientBase.md).[`sqlite3`](/api/rx-adapter-sqlite-core/classes/Oo1ClientBase.md#sqlite3)

## Accessors

### clientName \{#clientname\}

#### Get Signature

```ts
get protected clientName(): string;
```

Defined in: [rx-adapter-sqliteai/src/SqliteaiClient.ts:14](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqliteai/src/SqliteaiClient.ts#L14)

错误信息中使用的简短标识（例如 `'sqliteai'`）。

##### Returns

`string`

#### Overrides

[`Oo1ClientBase`](/api/rx-adapter-sqlite-core/classes/Oo1ClientBase.md).[`clientName`](/api/rx-adapter-sqlite-core/classes/Oo1ClientBase.md#clientname)

## Methods

### addEventListener() \{#addeventlistener\}

```ts
addEventListener(type, handler): void;
```

Defined in: packages/rx-adapter-sqlite-core/dist/Oo1ClientBase.d.ts:76

对外覆盖，与 [SqliteClientLike](/api/rx-adapter-sqlite-core/interfaces/SqliteClientLike.md) 签名保持一致。
委托给 [EventDispatcher](/api/utils/classes/EventDispatcher.md) 中的泛型实现。

#### Parameters

| Parameter | Type                                                                               |
| --------- | ---------------------------------------------------------------------------------- |
| `type`    | [`SQLiteChangeType`](/api/rx-adapter-sqlite-core/enumerations/SQLiteChangeType.md) |
| `handler` | (`event`) => `void`                                                                |

#### Returns

`void`

#### Inherited from

[`Oo1ClientBase`](/api/rx-adapter-sqlite-core/classes/Oo1ClientBase.md).[`addEventListener`](/api/rx-adapter-sqlite-core/classes/Oo1ClientBase.md#addeventlistener)

---

### beginSystemMigrationTransactionSql() \{#beginsystemmigrationtransactionsql\}

```ts
beginSystemMigrationTransactionSql(): string;
```

Defined in: packages/rx-adapter-sqlite-core/dist/Oo1ClientBase.d.ts:86

获取系统 schema 升级时后端支持的最高强度锁。

#### Returns

`string`

#### Inherited from

[`Oo1ClientBase`](/api/rx-adapter-sqlite-core/classes/Oo1ClientBase.md).[`beginSystemMigrationTransactionSql`](/api/rx-adapter-sqlite-core/classes/Oo1ClientBase.md#beginsystemmigrationtransactionsql)

---

### beginTransactionSql() \{#begintransactionsql\}

```ts
beginTransactionSql(): string;
```

Defined in: packages/rx-adapter-sqlite-core/dist/Oo1ClientBase.d.ts:79

开启事务时使用的 SQL，默认 `'BEGIN;'`。

#### Returns

`string`

#### Remarks

后端可覆写以插入自身特有的锁策略前置语句——例如 wa-sqlite 的
`IDBBatchAtomicVFS`/`OPFSAdaptiveVFS` 选用 `shared+hint` 锁策略时，
需要在拿共享锁阶段先发 `PRAGMA write_hint;` 才能在 SHARED→RESERVED
升级时避免 `SQLITE_BUSY`（见 wa-sqlite `WebLocksMixin`）。

Comlink 远端客户端即便实现是同步的也会返回 Promise，注册方必须 await。

#### Inherited from

[`Oo1ClientBase`](/api/rx-adapter-sqlite-core/classes/Oo1ClientBase.md).[`beginTransactionSql`](/api/rx-adapter-sqlite-core/classes/Oo1ClientBase.md#begintransactionsql)

---

### describeBlankDatabase() \{#describeblankdatabase\}

```ts
describeBlankDatabase(): Promise<SqliteBlankDatabase>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/Oo1ClientBase.d.ts:92

在同一个模块上开一条临时 `:memory:` 连接，描述引擎新建空库本来的样子。

#### Returns

`Promise`&lt;[`SqliteBlankDatabase`](/api/rx-adapter-sqlite-core/interfaces/SqliteBlankDatabase.md)&gt;

空库的对象列表与描述

#### Inherited from

[`Oo1ClientBase`](/api/rx-adapter-sqlite-core/classes/Oo1ClientBase.md).[`describeBlankDatabase`](/api/rx-adapter-sqlite-core/classes/Oo1ClientBase.md#describeblankdatabase)

---

### disconnect() \{#disconnect\}

```ts
disconnect(): Promise<void>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/Oo1ClientBase.d.ts:93

#### Returns

`Promise`&lt;`void`&gt;

#### Inherited from

[`Oo1ClientBase`](/api/rx-adapter-sqlite-core/classes/Oo1ClientBase.md).[`disconnect`](/api/rx-adapter-sqlite-core/classes/Oo1ClientBase.md#disconnect)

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

| Type Parameter                                                                                                                   |
| -------------------------------------------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ keyof [`Oo1ClientEvents`](/api/rx-adapter-sqlite-core/interfaces/Oo1ClientEvents.md) |

#### Parameters

| Parameter | Type                                                                                  | Description |
| --------- | ------------------------------------------------------------------------------------- | ----------- |
| `type`    | `T`                                                                                   | 事件名      |
| `data`    | [`Oo1ClientEvents`](/api/rx-adapter-sqlite-core/interfaces/Oo1ClientEvents.md)\[`T`\] | 事件数据    |

#### Returns

`void`

#### Throws

监听器抛出的任意异常，原样向上冒泡；其后的监听器不再执行

#### Inherited from

[`Oo1ClientBase`](/api/rx-adapter-sqlite-core/classes/Oo1ClientBase.md).[`dispatchEvent`](/api/rx-adapter-sqlite-core/classes/Oo1ClientBase.md#dispatchevent)

---

### execute() \{#execute\}

```ts
execute(sql, bindings?): Promise<SqliteSuccessResult>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/Oo1ClientBase.d.ts:102

执行 SQL。

#### Parameters

| Parameter   | Type                                                                                         | Description |
| ----------- | -------------------------------------------------------------------------------------------- | ----------- |
| `sql`       | `string`                                                                                     | SQL 语句    |
| `bindings?` | [`SQLiteCompatibleType`](/api/rx-adapter-sqlite-core/type-aliases/SQLiteCompatibleType.md)[] | 绑定参数    |

#### Returns

`Promise`&lt;[`SqliteSuccessResult`](/api/rx-adapter-sqlite-core/interfaces/SqliteSuccessResult.md)&gt;

执行结果

#### Throws

客户端已断开，或尚未 `init` 完成

#### Inherited from

[`Oo1ClientBase`](/api/rx-adapter-sqlite-core/classes/Oo1ClientBase.md).[`execute`](/api/rx-adapter-sqlite-core/classes/Oo1ClientBase.md#execute)

---

### hasEventListener() \{#haseventlistener\}

```ts
hasEventListener<T>(type, listener): boolean;
```

Defined in: packages/utils/dist/tools/event.d.ts:40

查询监听器是否已注册。不会为未知事件名建立集合。

#### Type Parameters

| Type Parameter                                                                                                                     |
| ---------------------------------------------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t-1"></a> `T` _extends_ keyof [`Oo1ClientEvents`](/api/rx-adapter-sqlite-core/interfaces/Oo1ClientEvents.md) |

#### Parameters

| Parameter  | Type                                                                                                                                                     | Description |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `type`     | `T`                                                                                                                                                      | 事件名      |
| `listener` | [`EventListener`](/api/utils/type-aliases/EventListener.md)&lt;[`Oo1ClientEvents`](/api/rx-adapter-sqlite-core/interfaces/Oo1ClientEvents.md)\[`T`\]&gt; | 监听器      |

#### Returns

`boolean`

是否已注册

#### Inherited from

[`Oo1ClientBase`](/api/rx-adapter-sqlite-core/classes/Oo1ClientBase.md).[`hasEventListener`](/api/rx-adapter-sqlite-core/classes/Oo1ClientBase.md#haseventlistener)

---

### init() \{#init\}

```ts
init(dbName, options?): Promise<void>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/Oo1ClientBase.d.ts:77

#### Parameters

| Parameter  | Type                                                                                  |
| ---------- | ------------------------------------------------------------------------------------- |
| `dbName`   | `string`                                                                              |
| `options?` | [`SqliteaiLoadOptions`](/api/rx-adapter-sqliteai/type-aliases/SqliteaiLoadOptions.md) |

#### Returns

`Promise`&lt;`void`&gt;

#### Inherited from

[`Oo1ClientBase`](/api/rx-adapter-sqlite-core/classes/Oo1ClientBase.md).[`init`](/api/rx-adapter-sqlite-core/classes/Oo1ClientBase.md#init)

---

### loadModule() \{#loadmodule\}

```ts
protected loadModule(options?): Promise<Oo1Static>;
```

Defined in: [rx-adapter-sqliteai/src/SqliteaiClient.ts:18](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqliteai/src/SqliteaiClient.ts#L18)

加载并初始化底层的 sqlite-wasm 模块。

#### Parameters

| Parameter  | Type                                                                                  |
| ---------- | ------------------------------------------------------------------------------------- |
| `options?` | [`SqliteaiLoadOptions`](/api/rx-adapter-sqliteai/type-aliases/SqliteaiLoadOptions.md) |

#### Returns

`Promise`&lt;[`Oo1Static`](/api/rx-adapter-sqlite-core/interfaces/Oo1Static.md)&gt;

#### Overrides

[`Oo1ClientBase`](/api/rx-adapter-sqlite-core/classes/Oo1ClientBase.md).[`loadModule`](/api/rx-adapter-sqlite-core/classes/Oo1ClientBase.md#loadmodule)

---

### normalizeRowId() \{#normalizerowid\}

```ts
protected normalizeRowId(rowId): bigint;
```

Defined in: packages/rx-adapter-sqlite-core/dist/Oo1ClientBase.d.ts:111

把 `sqlite3_update_hook` 输出的 rowId 统一成 bigint。

`@sqlite.org/sqlite-wasm` 在 rowId 较小时可能给出普通 `number`，
官方客户端会覆盖本方法强制转成 `bigint`；运行时本身总输出 `bigint` 的子类可以保留默认。

#### Parameters

| Parameter | Type                 |
| --------- | -------------------- |
| `rowId`   | `number` \| `bigint` |

#### Returns

`bigint`

#### Inherited from

[`Oo1ClientBase`](/api/rx-adapter-sqlite-core/classes/Oo1ClientBase.md).[`normalizeRowId`](/api/rx-adapter-sqlite-core/classes/Oo1ClientBase.md#normalizerowid)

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

[`Oo1ClientBase`](/api/rx-adapter-sqlite-core/classes/Oo1ClientBase.md).[`removeAllEventListeners`](/api/rx-adapter-sqlite-core/classes/Oo1ClientBase.md#removealleventlisteners)

---

### removeEventListener() \{#removeeventlistener\}

```ts
removeEventListener<T>(type, listener): void;
```

Defined in: packages/utils/dist/tools/event.d.ts:49

移除监听器。未知事件名或未注册的监听器都是无操作，且不会建立空集合。

若在 `dispatchEvent` 过程中移除，被移除者**仍会**收到本次事件（快照语义）。

#### Type Parameters

| Type Parameter                                                                                                                     |
| ---------------------------------------------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t-2"></a> `T` _extends_ keyof [`Oo1ClientEvents`](/api/rx-adapter-sqlite-core/interfaces/Oo1ClientEvents.md) |

#### Parameters

| Parameter  | Type                                                                                                                                                     | Description |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `type`     | `T`                                                                                                                                                      | 事件名      |
| `listener` | [`EventListener`](/api/utils/type-aliases/EventListener.md)&lt;[`Oo1ClientEvents`](/api/rx-adapter-sqlite-core/interfaces/Oo1ClientEvents.md)\[`T`\]&gt; | 监听器      |

#### Returns

`void`

#### Inherited from

[`Oo1ClientBase`](/api/rx-adapter-sqlite-core/classes/Oo1ClientBase.md).[`removeEventListener`](/api/rx-adapter-sqlite-core/classes/Oo1ClientBase.md#removeeventlistener)

---

### setChangeEventsMuted() \{#setchangeeventsmuted\}

```ts
setChangeEventsMuted(muted): void;
```

Defined in: packages/rx-adapter-sqlite-core/dist/Oo1ClientBase.d.ts:85

暂停 / 恢复变更事件采集。

#### Parameters

| Parameter | Type      | Description                                        |
| --------- | --------- | -------------------------------------------------- |
| `muted`   | `boolean` | `true` 时 update hook 直接忽略写入，不入批也不派发 |

#### Returns

`void`

#### Inherited from

[`Oo1ClientBase`](/api/rx-adapter-sqlite-core/classes/Oo1ClientBase.md).[`setChangeEventsMuted`](/api/rx-adapter-sqlite-core/classes/Oo1ClientBase.md#setchangeeventsmuted)

---

### version() \{#version\}

```ts
version(): Promise<string>;
```

Defined in: packages/rx-adapter-sqlite-core/dist/Oo1ClientBase.d.ts:78

#### Returns

`Promise`&lt;`string`&gt;

#### Inherited from

[`Oo1ClientBase`](/api/rx-adapter-sqlite-core/classes/Oo1ClientBase.md).[`version`](/api/rx-adapter-sqlite-core/classes/Oo1ClientBase.md#version)
