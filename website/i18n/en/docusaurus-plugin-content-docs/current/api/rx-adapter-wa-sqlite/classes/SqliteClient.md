# SqliteClient

Defined in: [rx-adapter-wa-sqlite/src/SqliteClient.ts:141](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-wa-sqlite/src/SqliteClient.ts#L141)

浏览器 wa-sqlite 客户端。

## Extends

- `WaSqliteClientBase`&lt;[`LoadModuleOptions`](/api/rx-adapter-wa-sqlite/type-aliases/LoadModuleOptions.md)&gt;

## Constructors

### Constructor

```ts
new SqliteClient(): WaSqliteClient;
```

Defined in: [rx-adapter-wa-sqlite/src/SqliteClient.ts:142](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-wa-sqlite/src/SqliteClient.ts#L142)

#### Returns

`WaSqliteClient`

#### Overrides

`WaSqliteClientBase<LoadModuleOptions>.constructor`

## Methods

### addEventListener() \{#addeventlistener\}

```ts
addEventListener<T>(
   type,
   listener,
   owner?
): void;
```

Defined in: [rx-adapter-wa-sqlite/src/WaSqliteClientBase.ts:157](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-wa-sqlite/src/WaSqliteClientBase.ts#L157)

登记变更监听。

#### Type Parameters

| Type Parameter                                                           |
| ------------------------------------------------------------------------ |
| <a id="type-parameter-t"></a> `T` _extends_ keyof `WaSqliteClientEvents` |

#### Parameters

| Parameter  | Type                                                                                             | Description                                                                      |
| ---------- | ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| `type`     | `T`                                                                                              | 变更类型                                                                         |
| `listener` | [`EventListener`](/api/utils/type-aliases/EventListener.md)&lt;`WaSqliteClientEvents`\[`T`\]&gt; | 监听器                                                                           |
| `owner?`   | `string`                                                                                         | 登记它的持有者；给了的话交还时一并摘掉（[WaSqliteClientBase.release](#release)） |

#### Returns

`void`

#### Inherited from

`WaSqliteClientBase.addEventListener`

---

### beginSystemMigrationTransactionSql() \{#beginsystemmigrationtransactionsql\}

```ts
beginSystemMigrationTransactionSql(): string;
```

Defined in: [rx-adapter-wa-sqlite/src/WaSqliteClientBase.ts:236](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-wa-sqlite/src/WaSqliteClientBase.ts#L236)

获取系统迁移事务所需的最高强度锁语句。

#### Returns

`string`

#### Inherited from

`WaSqliteClientBase.beginSystemMigrationTransactionSql`

---

### beginTransactionSql() \{#begintransactionsql\}

```ts
beginTransactionSql(): string;
```

Defined in: [rx-adapter-wa-sqlite/src/WaSqliteClientBase.ts:227](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-wa-sqlite/src/WaSqliteClientBase.ts#L227)

获取当前 VFS 所需的事务开始语句。

#### Returns

`string`

#### Inherited from

`WaSqliteClientBase.beginTransactionSql`

---

### describeBlankDatabase() \{#describeblankdatabase\}

```ts
describeBlankDatabase(): Promise<SqliteBlankDatabase>;
```

Defined in: [rx-adapter-wa-sqlite/src/WaSqliteClientBase.ts:250](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-wa-sqlite/src/WaSqliteClientBase.ts#L250)

在同一个模块上开一条临时 `:memory:` 连接，描述引擎新建空库本来的样子。

#### Returns

`Promise`&lt;[`SqliteBlankDatabase`](/api/rx-adapter-sqlite-core/interfaces/SqliteBlankDatabase.md)&gt;

空库的对象列表与描述

#### Throws

Error 客户端未就绪

#### Inherited from

`WaSqliteClientBase.describeBlankDatabase`

---

### disconnect() \{#disconnect\}

```ts
disconnect(): Promise<void>;
```

Defined in: [rx-adapter-wa-sqlite/src/WaSqliteClientBase.ts:263](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-wa-sqlite/src/WaSqliteClientBase.ts#L263)

等待现有任务结束并关闭数据库与 VFS；不论持有者，关了就不能再用。

#### Returns

`Promise`&lt;`void`&gt;

#### Inherited from

`WaSqliteClientBase.disconnect`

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

| Type Parameter                                                             |
| -------------------------------------------------------------------------- |
| <a id="type-parameter-t-1"></a> `T` _extends_ keyof `WaSqliteClientEvents` |

#### Parameters

| Parameter | Type                          | Description |
| --------- | ----------------------------- | ----------- |
| `type`    | `T`                           | 事件名      |
| `data`    | `WaSqliteClientEvents`\[`T`\] | 事件数据    |

#### Returns

`void`

#### Throws

监听器抛出的任意异常，原样向上冒泡；其后的监听器不再执行

#### Inherited from

`WaSqliteClientBase.dispatchEvent`

---

### execute() \{#execute\}

```ts
execute(sql, bindings?): Promise<SqliteSuccessResult>;
```

Defined in: [rx-adapter-wa-sqlite/src/WaSqliteClientBase.ts:281](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-wa-sqlite/src/WaSqliteClientBase.ts#L281)

串行执行 SQL。

#### Parameters

| Parameter   | Type                                                                                         |
| ----------- | -------------------------------------------------------------------------------------------- |
| `sql`       | `string`                                                                                     |
| `bindings?` | [`SQLiteCompatibleType`](/api/rx-adapter-sqlite-core/type-aliases/SQLiteCompatibleType.md)[] |

#### Returns

`Promise`&lt;[`SqliteSuccessResult`](/api/rx-adapter-sqlite-core/interfaces/SqliteSuccessResult.md)&gt;

#### Inherited from

`WaSqliteClientBase.execute`

---

### hasEventListener() \{#haseventlistener\}

```ts
hasEventListener<T>(type, listener): boolean;
```

Defined in: packages/utils/dist/tools/event.d.ts:40

查询监听器是否已注册。不会为未知事件名建立集合。

#### Type Parameters

| Type Parameter                                                             |
| -------------------------------------------------------------------------- |
| <a id="type-parameter-t-2"></a> `T` _extends_ keyof `WaSqliteClientEvents` |

#### Parameters

| Parameter  | Type                                                                                             | Description |
| ---------- | ------------------------------------------------------------------------------------------------ | ----------- |
| `type`     | `T`                                                                                              | 事件名      |
| `listener` | [`EventListener`](/api/utils/type-aliases/EventListener.md)&lt;`WaSqliteClientEvents`\[`T`\]&gt; | 监听器      |

#### Returns

`boolean`

是否已注册

#### Inherited from

`WaSqliteClientBase.hasEventListener`

---

### init() \{#init\}

```ts
init(
   dbName,
   options,
   owner?
): Promise<void>;
```

Defined in: [rx-adapter-wa-sqlite/src/WaSqliteClientBase.ts:120](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-wa-sqlite/src/WaSqliteClientBase.ts#L120)

初始化数据库。相同 identity 可重复调用，冲突配置会明确拒绝。

#### Parameters

| Parameter | Type       | Description                                                                                               |
| --------- | ---------- | --------------------------------------------------------------------------------------------------------- |
| `dbName`  | `string`   | 库名                                                                                                      |
| `options` | `TOptions` | 平台加载配置                                                                                              |
| `owner?`  | `string`   | 持有者键：SharedWorker 上每个标签页的适配器各给一个，交还时凭它（[WaSqliteClientBase.release](#release)） |

#### Returns

`Promise`&lt;`void`&gt;

#### Inherited from

`WaSqliteClientBase.init`

---

### release() \{#release\}

```ts
release(owner): Promise<void>;
```

Defined in: [rx-adapter-wa-sqlite/src/WaSqliteClientBase.ts:179](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-wa-sqlite/src/WaSqliteClientBase.ts#L179)

一个持有者退出：摘掉它带键登记的监听，交还它那一份持有；最后一份交还时关库，关完还能再 `init`（US-314 B2.3b）。

#### Parameters

| Parameter | Type     | Description                                             |
| --------- | -------- | ------------------------------------------------------- |
| `owner`   | `string` | `init` 时给的持有者键；没持有过的、已经交还过的只摘监听 |

#### Returns

`Promise`&lt;`void`&gt;

#### Remarks

SharedWorker 里只有这一个客户端，每个标签页都连着它：一个标签页断开只交还自己那一份，不关别人还在用的连接。
监听经 Comlink 传进来时是 worker 里新造的代理，摘下之后一并释放，标签页那头暴露监听的端口随之关掉。
[WaSqliteClientBase.disconnect](#disconnect) 照旧是不论持有者、整个关掉且不能再用。

#### Inherited from

`WaSqliteClientBase.release`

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

`WaSqliteClientBase.removeAllEventListeners`

---

### removeEventListener() \{#removeeventlistener\}

```ts
removeEventListener<T>(type, listener): void;
```

Defined in: packages/utils/dist/tools/event.d.ts:49

移除监听器。未知事件名或未注册的监听器都是无操作，且不会建立空集合。

若在 `dispatchEvent` 过程中移除，被移除者**仍会**收到本次事件（快照语义）。

#### Type Parameters

| Type Parameter                                                             |
| -------------------------------------------------------------------------- |
| <a id="type-parameter-t-3"></a> `T` _extends_ keyof `WaSqliteClientEvents` |

#### Parameters

| Parameter  | Type                                                                                             | Description |
| ---------- | ------------------------------------------------------------------------------------------------ | ----------- |
| `type`     | `T`                                                                                              | 事件名      |
| `listener` | [`EventListener`](/api/utils/type-aliases/EventListener.md)&lt;`WaSqliteClientEvents`\[`T`\]&gt; | 监听器      |

#### Returns

`void`

#### Inherited from

`WaSqliteClientBase.removeEventListener`

---

### rollbackOrphanTransaction() \{#rollbackorphantransaction\}

```ts
rollbackOrphanTransaction(): Promise<boolean>;
```

Defined in: [rx-adapter-wa-sqlite/src/WaSqliteClientBase.ts:199](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-wa-sqlite/src/WaSqliteClientBase.ts#L199)

连接上有没结束的事务就回滚它（US-314 B2.3b）。

#### Returns

`Promise`&lt;`boolean`&gt;

回滚了为 `true`；连接本来就在自动提交状态为 `false`

#### Throws

Error 客户端未就绪

#### Remarks

排在已经送到这个客户端的语句后面判：死掉的标签页送来的语句先跑完，再看它留下的事务还开着没有。
调用方要拿着跨标签页的锁，否则回滚的可能是别的标签页正在跑的事务。

#### Inherited from

`WaSqliteClientBase.rollbackOrphanTransaction`

---

### setChangeEventsMuted() \{#setchangeeventsmuted\}

```ts
setChangeEventsMuted(muted): void;
```

Defined in: [rx-adapter-wa-sqlite/src/WaSqliteClientBase.ts:222](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-wa-sqlite/src/WaSqliteClientBase.ts#L222)

暂停 / 恢复变更事件采集。

#### Parameters

| Parameter | Type      | Description                                        |
| --------- | --------- | -------------------------------------------------- |
| `muted`   | `boolean` | `true` 时 update hook 直接忽略写入，不入批也不派发 |

#### Returns

`void`

#### Remarks

静音是整个客户端的，不分持有者；SharedWorker 传输不支持恢复，共用的客户端不会被静音。

#### Inherited from

`WaSqliteClientBase.setChangeEventsMuted`

---

### version() \{#version\}

```ts
version(): Promise<string>;
```

Defined in: [rx-adapter-wa-sqlite/src/WaSqliteClientBase.ts:209](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-wa-sqlite/src/WaSqliteClientBase.ts#L209)

获取 SQLite 版本号。

#### Returns

`Promise`&lt;`string`&gt;

#### Inherited from

`WaSqliteClientBase.version`
