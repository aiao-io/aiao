---
sidebar_label: 'Oo1ClientBase⟨TLoadOptions⟩'
---

# Oo1ClientBase`<TLoadOptions>`

Defined in: [rx-adapter-sqlite-core/src/Oo1ClientBase.ts:86](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/Oo1ClientBase.ts#L86)

包装 `oo1.DB` 风格运行时（`@sqlite.org/sqlite-wasm`、`@sqliteai/sqlite-wasm` 等）的
SQLite 客户端基类。

## 为什么叫 Oo1

`oo1` 是上游官方 SQLite WASM 的 **Object Oriented API v1** 命名
（`sqlite3.oo1.DB` / `OpfsDb`），不是本仓库自创缩写。
凡走这层面的适配器（sqlite / sqliteai）都继承本基类；
wa-sqlite 走 C API，**不**复用这里。

子类只需实现 [loadModule](#loadmodule) 与 [clientName](#clientname)；
其余部分（队列管理、init/disconnect 生命周期、变更事件批处理、
自定义函数注册、OPFS fallback）都在这里。

## See

[Oo1Static](/api/rx-adapter-sqlite-core/interfaces/Oo1Static.md) — `oo1` 运行时最小契约

## Extends

- [`EventDispatcher`](/api/utils/classes/EventDispatcher.md)&lt;[`Oo1ClientEvents`](/api/rx-adapter-sqlite-core/interfaces/Oo1ClientEvents.md)&gt;

## Extended by

- [`SqliteClient`](/api/rx-adapter-sqlite/classes/SqliteClient.md)
- [`SqliteaiClient`](/api/rx-adapter-sqliteai/classes/SqliteaiClient.md)

## Type Parameters

| Type Parameter                                                                                                                                             | Default type                                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| <a id="type-parameter-tloadoptions"></a> `TLoadOptions` _extends_ [`Oo1ClientLoadOptions`](/api/rx-adapter-sqlite-core/interfaces/Oo1ClientLoadOptions.md) | [`Oo1ClientLoadOptions`](/api/rx-adapter-sqlite-core/interfaces/Oo1ClientLoadOptions.md) |

## Implements

- [`SqliteClientLike`](/api/rx-adapter-sqlite-core/interfaces/SqliteClientLike.md)

## Constructors

### Constructor

```ts
new Oo1ClientBase<TLoadOptions>(): Oo1ClientBase<TLoadOptions>;
```

#### Returns

`Oo1ClientBase`&lt;`TLoadOptions`&gt;

#### Inherited from

[`EventDispatcher`](/api/utils/classes/EventDispatcher.md).[`constructor`](/api/utils/classes/EventDispatcher.md#constructor)

## Properties

### db \{#db\}

```ts
protected db: Oo1Database;
```

Defined in: [rx-adapter-sqlite-core/src/Oo1ClientBase.ts:100](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/Oo1ClientBase.ts#L100)

---

### sqlite3 \{#sqlite3\}

```ts
protected sqlite3: Oo1Static;
```

Defined in: [rx-adapter-sqlite-core/src/Oo1ClientBase.ts:99](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/Oo1ClientBase.ts#L99)

## Accessors

### clientName \{#clientname\}

#### Get Signature

```ts
get abstract protected clientName(): string;
```

Defined in: [rx-adapter-sqlite-core/src/Oo1ClientBase.ts:103](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/Oo1ClientBase.ts#L103)

错误信息中使用的简短标识（例如 `'sqliteai'`）。

##### Returns

`string`

## Methods

### addEventListener() \{#addeventlistener\}

```ts
addEventListener(type, handler): void;
```

Defined in: [rx-adapter-sqlite-core/src/Oo1ClientBase.ts:109](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/Oo1ClientBase.ts#L109)

对外覆盖，与 [SqliteClientLike](/api/rx-adapter-sqlite-core/interfaces/SqliteClientLike.md) 签名保持一致。
委托给 [EventDispatcher](/api/utils/classes/EventDispatcher.md) 中的泛型实现。

#### Parameters

| Parameter | Type                                                                               |
| --------- | ---------------------------------------------------------------------------------- |
| `type`    | [`SQLiteChangeType`](/api/rx-adapter-sqlite-core/enumerations/SQLiteChangeType.md) |
| `handler` | (`event`) => `void`                                                                |

#### Returns

`void`

#### Implementation of

[`SqliteClientLike`](/api/rx-adapter-sqlite-core/interfaces/SqliteClientLike.md).[`addEventListener`](/api/rx-adapter-sqlite-core/interfaces/SqliteClientLike.md#addeventlistener)

#### Overrides

[`EventDispatcher`](/api/utils/classes/EventDispatcher.md).[`addEventListener`](/api/utils/classes/EventDispatcher.md#addeventlistener)

---

### beginSystemMigrationTransactionSql() \{#beginsystemmigrationtransactionsql\}

```ts
beginSystemMigrationTransactionSql(): string;
```

Defined in: [rx-adapter-sqlite-core/src/Oo1ClientBase.ts:160](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/Oo1ClientBase.ts#L160)

获取系统 schema 升级时后端支持的最高强度锁。

#### Returns

`string`

#### Implementation of

[`SqliteClientLike`](/api/rx-adapter-sqlite-core/interfaces/SqliteClientLike.md).[`beginSystemMigrationTransactionSql`](/api/rx-adapter-sqlite-core/interfaces/SqliteClientLike.md#beginsystemmigrationtransactionsql)

---

### beginTransactionSql() \{#begintransactionsql\}

```ts
beginTransactionSql(): string;
```

Defined in: [rx-adapter-sqlite-core/src/Oo1ClientBase.ts:147](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/Oo1ClientBase.ts#L147)

开启事务时使用的 SQL，默认 `'BEGIN;'`。

#### Returns

`string`

#### Remarks

后端可覆写以插入自身特有的锁策略前置语句——例如 wa-sqlite 的
`IDBBatchAtomicVFS`/`OPFSAdaptiveVFS` 选用 `shared+hint` 锁策略时，
需要在拿共享锁阶段先发 `PRAGMA write_hint;` 才能在 SHARED→RESERVED
升级时避免 `SQLITE_BUSY`（见 wa-sqlite `WebLocksMixin`）。

Comlink 远端客户端即便实现是同步的也会返回 Promise，注册方必须 await。

#### Implementation of

[`SqliteClientLike`](/api/rx-adapter-sqlite-core/interfaces/SqliteClientLike.md).[`beginTransactionSql`](/api/rx-adapter-sqlite-core/interfaces/SqliteClientLike.md#begintransactionsql)

---

### describeBlankDatabase() \{#describeblankdatabase\}

```ts
describeBlankDatabase(): Promise<SqliteBlankDatabase>;
```

Defined in: [rx-adapter-sqlite-core/src/Oo1ClientBase.ts:169](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/Oo1ClientBase.ts#L169)

在同一个模块上开一条临时 `:memory:` 连接，描述引擎新建空库本来的样子。

#### Returns

`Promise`&lt;[`SqliteBlankDatabase`](/api/rx-adapter-sqlite-core/interfaces/SqliteBlankDatabase.md)&gt;

空库的对象列表与描述

#### Implementation of

[`SqliteClientLike`](/api/rx-adapter-sqlite-core/interfaces/SqliteClientLike.md).[`describeBlankDatabase`](/api/rx-adapter-sqlite-core/interfaces/SqliteClientLike.md#describeblankdatabase)

---

### disconnect() \{#disconnect\}

```ts
disconnect(): Promise<void>;
```

Defined in: [rx-adapter-sqlite-core/src/Oo1ClientBase.ts:180](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/Oo1ClientBase.ts#L180)

#### Returns

`Promise`&lt;`void`&gt;

#### Implementation of

[`SqliteClientLike`](/api/rx-adapter-sqlite-core/interfaces/SqliteClientLike.md).[`disconnect`](/api/rx-adapter-sqlite-core/interfaces/SqliteClientLike.md#disconnect)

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

[`EventDispatcher`](/api/utils/classes/EventDispatcher.md).[`dispatchEvent`](/api/utils/classes/EventDispatcher.md#dispatchevent)

---

### execute() \{#execute\}

```ts
execute(sql, bindings?): Promise<SqliteSuccessResult>;
```

Defined in: [rx-adapter-sqlite-core/src/Oo1ClientBase.ts:228](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/Oo1ClientBase.ts#L228)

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

#### Implementation of

[`SqliteClientLike`](/api/rx-adapter-sqlite-core/interfaces/SqliteClientLike.md).[`execute`](/api/rx-adapter-sqlite-core/interfaces/SqliteClientLike.md#execute)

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

[`EventDispatcher`](/api/utils/classes/EventDispatcher.md).[`hasEventListener`](/api/utils/classes/EventDispatcher.md#haseventlistener)

---

### init() \{#init\}

```ts
init(dbName, options?): Promise<void>;
```

Defined in: [rx-adapter-sqlite-core/src/Oo1ClientBase.ts:113](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/Oo1ClientBase.ts#L113)

#### Parameters

| Parameter  | Type           |
| ---------- | -------------- |
| `dbName`   | `string`       |
| `options?` | `TLoadOptions` |

#### Returns

`Promise`&lt;`void`&gt;

---

### loadModule() \{#loadmodule\}

```ts
abstract protected loadModule(options?): Promise<Oo1Static>;
```

Defined in: [rx-adapter-sqlite-core/src/Oo1ClientBase.ts:241](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/Oo1ClientBase.ts#L241)

加载并初始化底层的 sqlite-wasm 模块。

#### Parameters

| Parameter  | Type           |
| ---------- | -------------- |
| `options?` | `TLoadOptions` |

#### Returns

`Promise`&lt;[`Oo1Static`](/api/rx-adapter-sqlite-core/interfaces/Oo1Static.md)&gt;

---

### normalizeRowId() \{#normalizerowid\}

```ts
protected normalizeRowId(rowId): bigint;
```

Defined in: [rx-adapter-sqlite-core/src/Oo1ClientBase.ts:249](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/Oo1ClientBase.ts#L249)

把 `sqlite3_update_hook` 输出的 rowId 统一成 bigint。

`@sqlite.org/sqlite-wasm` 在 rowId 较小时可能给出普通 `number`，
官方客户端会覆盖本方法强制转成 `bigint`；运行时本身总输出 `bigint` 的子类可以保留默认。

#### Parameters

| Parameter | Type                 |
| --------- | -------------------- |
| `rowId`   | `number` \| `bigint` |

#### Returns

`bigint`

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

[`EventDispatcher`](/api/utils/classes/EventDispatcher.md).[`removeEventListener`](/api/utils/classes/EventDispatcher.md#removeeventlistener)

---

### setChangeEventsMuted() \{#setchangeeventsmuted\}

```ts
setChangeEventsMuted(muted): void;
```

Defined in: [rx-adapter-sqlite-core/src/Oo1ClientBase.ts:156](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/Oo1ClientBase.ts#L156)

暂停 / 恢复变更事件采集。

#### Parameters

| Parameter | Type      | Description                                        |
| --------- | --------- | -------------------------------------------------- |
| `muted`   | `boolean` | `true` 时 update hook 直接忽略写入，不入批也不派发 |

#### Returns

`void`

#### Implementation of

[`SqliteClientLike`](/api/rx-adapter-sqlite-core/interfaces/SqliteClientLike.md).[`setChangeEventsMuted`](/api/rx-adapter-sqlite-core/interfaces/SqliteClientLike.md#setchangeeventsmuted)

---

### version() \{#version\}

```ts
version(): Promise<string>;
```

Defined in: [rx-adapter-sqlite-core/src/Oo1ClientBase.ts:142](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/Oo1ClientBase.ts#L142)

#### Returns

`Promise`&lt;`string`&gt;

#### Implementation of

[`SqliteClientLike`](/api/rx-adapter-sqlite-core/interfaces/SqliteClientLike.md).[`version`](/api/rx-adapter-sqlite-core/interfaces/SqliteClientLike.md#version)
