# SqliteClientLike

Defined in: [rx-adapter-sqlite-core/src/sqlite-core.types.ts:12](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-core.types.ts#L12)

SQLite 适配器的最小客户端接口。
wa-sqlite 的 SqliteClient 与 sqliteai 的 SqliteaiClient 都满足该契约。

## Methods

### addEventListener() \{#addeventlistener\}

```ts
addEventListener(
   type,
   handler,
   owner?
): void | Promise<void>;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-core.types.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-core.types.ts#L23)

登记变更监听。Comlink 远端客户端返回 Promise，注册方必须 await，否则监听可能尚未生效就开始写库。

#### Parameters

| Parameter | Type                                                                               | Description                                                                               |
| --------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `type`    | [`SQLiteChangeType`](/api/rx-adapter-sqlite-core/enumerations/SQLiteChangeType.md) | 变更类型                                                                                  |
| `handler` | (`event`) => `void`                                                                | 监听器                                                                                    |
| `owner?`  | `string`                                                                           | 登记它的持有者（见 [SqliteClientLike.release](#release)）；不认识持有者的客户端忽略这一项 |

#### Returns

`void` \| `Promise`&lt;`void`&gt;

---

### beginSystemMigrationTransactionSql()? \{#beginsystemmigrationtransactionsql\}

```ts
beginSystemMigrationTransactionSql?(): string | Promise<string>;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-core.types.ts:62](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-core.types.ts#L62)

获取系统 schema 升级时后端支持的最高强度锁。

#### Returns

`string` \| `Promise`&lt;`string`&gt;

---

### beginTransactionSql()? \{#begintransactionsql\}

```ts
beginTransactionSql?(): string | Promise<string>;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-core.types.ts:60](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-core.types.ts#L60)

开启事务时使用的 SQL，默认 `'BEGIN;'`。

#### Returns

`string` \| `Promise`&lt;`string`&gt;

#### Remarks

后端可覆写以插入自身特有的锁策略前置语句——例如 wa-sqlite 的
`IDBBatchAtomicVFS`/`OPFSAdaptiveVFS` 选用 `shared+hint` 锁策略时，
需要在拿共享锁阶段先发 `PRAGMA write_hint;` 才能在 SHARED→RESERVED
升级时避免 `SQLITE_BUSY`（见 wa-sqlite `WebLocksMixin`）。

Comlink 远端客户端即便实现是同步的也会返回 Promise，注册方必须 await。

---

### describeBlankDatabase()? \{#describeblankdatabase\}

```ts
describeBlankDatabase?(): Promise<SqliteBlankDatabase>;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-core.types.ts:82](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-core.types.ts#L82)

描述同一个引擎上新建空库本来的样子。

#### Returns

`Promise`&lt;[`SqliteBlankDatabase`](/api/rx-adapter-sqlite-core/interfaces/SqliteBlankDatabase.md)&gt;

#### Remarks

有的引擎（例如 sqliteai 的内置扩展）在每条新连接上自动建表并写入初始行，这样的库仍然是「空」的。
实现在同一个已加载的模块上开一条临时 `:memory:` 连接，用 `describeSqliteDatabase()` 描述后关闭。
恢复只把恰好等于这份描述的目标当作空库。不实现此方法的客户端不支持恢复。

---

### disconnect() \{#disconnect\}

```ts
disconnect(): Promise<void>;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-core.types.ts:14](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-core.types.ts#L14)

#### Returns

`Promise`&lt;`void`&gt;

---

### execute() \{#execute\}

```ts
execute(sql, bindings?): Promise<SqliteSuccessResult>;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-core.types.ts:13](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-core.types.ts#L13)

#### Parameters

| Parameter   | Type                                                                                         |
| ----------- | -------------------------------------------------------------------------------------------- |
| `sql`       | `string`                                                                                     |
| `bindings?` | [`SQLiteCompatibleType`](/api/rx-adapter-sqlite-core/type-aliases/SQLiteCompatibleType.md)[] |

#### Returns

`Promise`&lt;[`SqliteSuccessResult`](/api/rx-adapter-sqlite-core/interfaces/SqliteSuccessResult.md)&gt;

---

### release()? \{#release\}

```ts
release ? owner : Promise<void>;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-core.types.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-core.types.ts#L40)

一个持有者退出共用的客户端：摘掉它带 `owner` 登记的监听，交还它在 `init` 时拿的那一份持有；
最后一份交还时才关库，关了之后还能再 `init`（US-314 B2.3b）。

#### Parameters

| Parameter | Type     | Description                                                                     |
| --------- | -------- | ------------------------------------------------------------------------------- |
| `owner`   | `string` | `init` 与 `addEventListener` 时给的持有者键；没持有过的、已经交还过的什么都不做 |

#### Returns

`Promise`&lt;`void`&gt;

#### Remarks

SharedWorker 里只有一个客户端，每个连上来的标签页拿到的都是它：一个标签页断开只能交还自己那一份，
不能像 [SqliteClientLike.disconnect](#disconnect) 那样把别的标签页还在用的连接关掉。
监听要按持有者摘：Comlink 每传一次监听都在 worker 里造一个新代理，按引用摘不掉。
不实现此方法的客户端不能经 SharedWorker 共用。

---

### rollbackOrphanTransaction()? \{#rollbackorphantransaction\}

```ts
rollbackOrphanTransaction?(): Promise<boolean>;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-core.types.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-core.types.ts#L48)

连接上有没结束的事务就回滚它，答回滚了没有（US-314 B2.3b）。

#### Returns

`Promise`&lt;`boolean`&gt;

#### Remarks

共用一条连接的标签页死在事务中间，它那笔事务就一直开着：语句已经送到连接上，`COMMIT` / `ROLLBACK` 再也不会来。
跨标签页的锁随标签页一起放开，下一个拿到锁的先调它。只在拿着跨标签页的锁时调，否则会回滚别人正在跑的事务。

---

### setChangeEventsMuted()? \{#setchangeeventsmuted\}

```ts
setChangeEventsMuted?(muted): void | Promise<void>;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-core.types.ts:73](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-core.types.ts#L73)

暂停 / 恢复变更事件采集。

#### Parameters

| Parameter | Type      |
| --------- | --------- |
| `muted`   | `boolean` |

#### Returns

`void` \| `Promise`&lt;`void`&gt;

#### Remarks

恢复整库时静音：恢复出来的系统表行不是新变更，不能在之后被当成事件派发给监听器。
不实现此方法的客户端不支持恢复。Comlink 远端客户端返回 Promise，调用方必须 await。

静音是整个客户端的，不分持有者。SharedWorker 上共用的客户端不会被静音：SharedWorker 传输不支持备份与恢复
（`unsupported_combination`，`field` 为 `transport`）。

---

### version() \{#version\}

```ts
version(): Promise<string>;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-core.types.ts:15](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-core.types.ts#L15)

#### Returns

`Promise`&lt;`string`&gt;
