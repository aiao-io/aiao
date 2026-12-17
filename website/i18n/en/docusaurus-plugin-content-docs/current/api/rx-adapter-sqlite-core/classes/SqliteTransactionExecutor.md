# SqliteTransactionExecutor

Defined in: [rx-adapter-sqlite-core/src/transaction/SqliteTransactionExecutor.ts:81](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/transaction/SqliteTransactionExecutor.ts#L81)

SQLite 侧的 [TransactionExecutor](/api/rx/interfaces/TransactionExecutor.md) 实现。

## Remarks

持有它 = 有权在该事务内执行；未持有的调用一律重新排队。事务身份由**对象标识**表示，
不再由适配器实例上的 `#transaction_lock` 布尔环境态推断
（设计见 `code-reviews/transaction-executor-design.md` §4）。

## Implements

- [`TransactionExecutor`](/api/rx/interfaces/TransactionExecutor.md)

## Constructors

### Constructor

```ts
new SqliteTransactionExecutor(
   adapter,
   client,
   id
): SqliteTransactionExecutor;
```

Defined in: [rx-adapter-sqlite-core/src/transaction/SqliteTransactionExecutor.ts:108](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/transaction/SqliteTransactionExecutor.ts#L108)

#### Parameters

| Parameter | Type                                                                                        |
| --------- | ------------------------------------------------------------------------------------------- |
| `adapter` | [`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-core/classes/AiaoRxAdapterSqliteBase.md) |
| `client`  | [`SqliteClientLike`](/api/rx-adapter-sqlite-core/interfaces/SqliteClientLike.md)            |
| `id`      | `string`                                                                                    |

#### Returns

`SqliteTransactionExecutor`

## Properties

### id \{#id\}

```ts
readonly id: string;
```

Defined in: [rx-adapter-sqlite-core/src/transaction/SqliteTransactionExecutor.ts:88](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/transaction/SqliteTransactionExecutor.ts#L88)

事务标识，用于日志与断言。

#### Remarks

**不要**用它判断两个 executor 是否同一个事务 —— 用对象标识（`a === b`）。

#### Implementation of

[`TransactionExecutor`](/api/rx/interfaces/TransactionExecutor.md).[`id`](/api/rx/interfaces/TransactionExecutor.md#id)

## Accessors

### adapter \{#adapter\}

#### Get Signature

```ts
get adapter(): AiaoRxAdapterSqliteBase;
```

Defined in: [rx-adapter-sqlite-core/src/transaction/SqliteTransactionExecutor.ts:104](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/transaction/SqliteTransactionExecutor.ts#L104)

**`Internal`**

事务作用域内的适配器门面：把它交给内部 helper，helper 的每次 `query()` 都落在本事务里。

##### Returns

[`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-core/classes/AiaoRxAdapterSqliteBase.md)

---

### state \{#state\}

#### Get Signature

```ts
get state(): TransactionExecutorState;
```

Defined in: [rx-adapter-sqlite-core/src/transaction/SqliteTransactionExecutor.ts:90](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/transaction/SqliteTransactionExecutor.ts#L90)

生命周期状态。

##### Returns

[`TransactionExecutorState`](/api/rx/type-aliases/TransactionExecutorState.md)

生命周期状态。

#### Implementation of

[`TransactionExecutor`](/api/rx/interfaces/TransactionExecutor.md).[`state`](/api/rx/interfaces/TransactionExecutor.md#state)

---

### tableSet \{#tableset\}

#### Get Signature

```ts
get tableSet(): WorktreeTableSet;
```

Defined in: [rx-adapter-sqlite-core/src/transaction/SqliteTransactionExecutor.ts:95](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/transaction/SqliteTransactionExecutor.ts#L95)

本事务落在哪一套业务表上：适配器所属实例挂的那一套

##### Returns

[`WorktreeTableSet`](/api/rx/classes/WorktreeTableSet.md)

本事务落在哪一套业务表上：发起它的实例挂的那一套（US-314 可写检出位）

#### Remarks

事务内要读「当前分支」的代码用它的 `heldBranchWhere`：挂在可写检出位上时，当前分支是那套表持有的分支，
不是主检出位激活的那一条。[tableRef](/api/rx/interfaces/TransactionExecutor.md#tableref) 拼物理名用的也是它。

#### Implementation of

[`TransactionExecutor`](/api/rx/interfaces/TransactionExecutor.md).[`tableSet`](/api/rx/interfaces/TransactionExecutor.md#tableset)

## Methods

### execute() \{#execute\}

```ts
execute(sql, bindings?): Promise<SqliteSuccessResult>;
```

Defined in: [rx-adapter-sqlite-core/src/transaction/SqliteTransactionExecutor.ts:122](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/transaction/SqliteTransactionExecutor.ts#L122)

直接在本事务的连接上执行语句。

#### Parameters

| Parameter   | Type                                                                                         |
| ----------- | -------------------------------------------------------------------------------------------- |
| `sql`       | `string`                                                                                     |
| `bindings?` | [`SQLiteCompatibleType`](/api/rx-adapter-sqlite-core/type-aliases/SQLiteCompatibleType.md)[] |

#### Returns

`Promise`&lt;[`SqliteSuccessResult`](/api/rx-adapter-sqlite-core/interfaces/SqliteSuccessResult.md)&gt;

#### Remarks

SQLite 侧特有的透传入口，与既有的 `transaction(async tx => tx.execute(sql))` 写法保持兼容。
跨适配器可移植的入口是 [query](#query)。

---

### getRepository() \{#getrepository\}

```ts
getRepository<T>(EntityType): IRepository<T>;
```

Defined in: [rx-adapter-sqlite-core/src/transaction/SqliteTransactionExecutor.ts:154](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/transaction/SqliteTransactionExecutor.ts#L154)

在本事务内取仓库。

#### Type Parameters

| Type Parameter                                                                                 |
| ---------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

#### Parameters

| Parameter    | Type | Description |
| ------------ | ---- | ----------- |
| `EntityType` | `T`  | 实体类型    |

#### Returns

[`IRepository`](/api/rx/interfaces/IRepository.md)&lt;`T`&gt;

#### Remarks

由该仓库发出的读写一律归属本事务，**读也一样** —— 事务体内经普通 `adapter.query()`
的读会排在自己这个事务后面，造成挂起（队列并发度为 1）。

归属只跟着**调用入口**走，不跟着实体走：经本仓库读出或建出的实体与别处来的实体没有区别，
它们的 `entity.save()` / `entity.remove()` 一律是外部调用，会重新排队、排在本事务之后——
事务回调里等待它们会挂起（见类级说明）。要在本事务内写，用本仓库的 `create()` / `update()` /
`remove()`，或本 executor 的 [saveMany](/api/rx/interfaces/TransactionExecutor.md#savemany) / [removeMany](/api/rx/interfaces/TransactionExecutor.md#removemany) / [mutations](/api/rx/interfaces/TransactionExecutor.md#mutations)。

#### Example

```ts
await adapter.transaction(async executor => {
  const repository = executor.getRepository(Todo);
  const [todo] = await repository.find({ where: { combinator: 'and', rules: [] } });
  await repository.update(todo, { done: true }); // ✅ 属于本事务，回滚时一起撤销
  // await todo.save(); // ❌ 外部调用：排在本事务之后，回调里等它会挂起
});
```

#### Implementation of

[`TransactionExecutor`](/api/rx/interfaces/TransactionExecutor.md).[`getRepository`](/api/rx/interfaces/TransactionExecutor.md#getrepository)

---

### mergeChanges() \{#mergechanges\}

```ts
mergeChanges(
   actions,
   localChanges?,
   disableTriggers?
): Promise<void>;
```

Defined in: [rx-adapter-sqlite-core/src/transaction/SqliteTransactionExecutor.ts:174](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/transaction/SqliteTransactionExecutor.ts#L174)

在本事务内应用压缩后的变更。

#### Parameters

| Parameter          | Type                                                                      | Default value | Description                              |
| ------------------ | ------------------------------------------------------------------------- | ------------- | ---------------------------------------- |
| `actions`          | [`SwitchVersionActions`](/api/rx/interfaces/SwitchVersionActions.md)      | `undefined`   | 压缩后的变更操作集合                     |
| `localChanges?`    | `Omit`&lt;[`AiaoRxChange`](/api/rx/classes/AiaoRxChange.md), `"id"`&gt;[] | `undefined`   | 需要一并写入本地 `AiaoRxChange` 表的记录 |
| `disableTriggers?` | `boolean`                                                                 | `false`       | 是否禁用变更触发器（pull 等场景）        |

#### Returns

`Promise`&lt;`void`&gt;

#### Remarks

之所以放在 executor 上而不是给 `adapter.mergeChanges()` 加一个 executor 形参：
「持有 executor 才算在本事务内」这条判据必须只有**一处**。散成两处之后，
「传了 executor 形参」与「调的是 executor 的方法」会各自演化出不同的边界。

同步链路里 4 个事务体的主力写就是它（`merge-branch` / `cleanup-expired` /
`pull-batch` / `pull-repository`）。

#### Implementation of

[`TransactionExecutor`](/api/rx/interfaces/TransactionExecutor.md).[`mergeChanges`](/api/rx/interfaces/TransactionExecutor.md#mergechanges)

---

### mutations() \{#mutations\}

```ts
mutations<T>(options): Promise<InstanceType<T>[]>;
```

Defined in: [rx-adapter-sqlite-core/src/transaction/SqliteTransactionExecutor.ts:149](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/transaction/SqliteTransactionExecutor.ts#L149)

在本事务内执行实体变更。

#### Type Parameters

| Type Parameter                                                                                   |
| ------------------------------------------------------------------------------------------------ |
| <a id="type-parameter-t-1"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

#### Parameters

| Parameter | Type                                                                        | Description  |
| --------- | --------------------------------------------------------------------------- | ------------ |
| `options` | [`AiaoRxMutationsMap`](/api/rx/interfaces/AiaoRxMutationsMap.md)&lt;`T`&gt; | 批量变更集合 |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;[]&gt;

#### Implementation of

[`TransactionExecutor`](/api/rx/interfaces/TransactionExecutor.md).[`mutations`](/api/rx/interfaces/TransactionExecutor.md#mutations)

---

### query() \{#query\}

```ts
query(sql, params?): Promise<RawQueryResult>;
```

Defined in: [rx-adapter-sqlite-core/src/transaction/SqliteTransactionExecutor.ts:128](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/transaction/SqliteTransactionExecutor.ts#L128)

在本事务内执行原始查询，不再入队。

#### Parameters

| Parameter | Type                 | Description |
| --------- | -------------------- | ----------- |
| `sql`     | `string`             | SQL 语句    |
| `params?` | readonly `unknown`[] | 绑定参数    |

#### Returns

`Promise`&lt;[`RawQueryResult`](/api/rx/interfaces/RawQueryResult.md)&gt;

#### Implementation of

[`TransactionExecutor`](/api/rx/interfaces/TransactionExecutor.md).[`query`](/api/rx/interfaces/TransactionExecutor.md#query)

---

### removeMany() \{#removemany\}

```ts
removeMany<T>(entities): Promise<InstanceType<T>[]>;
```

Defined in: [rx-adapter-sqlite-core/src/transaction/SqliteTransactionExecutor.ts:169](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/transaction/SqliteTransactionExecutor.ts#L169)

在本事务内删除多个实体。

#### Type Parameters

| Type Parameter                                                                                   |
| ------------------------------------------------------------------------------------------------ |
| <a id="type-parameter-t-2"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

#### Parameters

| Parameter  | Type                        | Description  |
| ---------- | --------------------------- | ------------ |
| `entities` | `InstanceType`&lt;`T`&gt;[] | 待删除的实体 |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;[]&gt;

#### Implementation of

[`TransactionExecutor`](/api/rx/interfaces/TransactionExecutor.md).[`removeMany`](/api/rx/interfaces/TransactionExecutor.md#removemany)

---

### run() \{#run\}

```ts
run<T>(fun): Promise<T>;
```

Defined in: [rx-adapter-sqlite-core/src/transaction/SqliteTransactionExecutor.ts:188](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/transaction/SqliteTransactionExecutor.ts#L188)

嵌套内层工作：复用本事务，不新开，也不入队。

#### Type Parameters

| Type Parameter                      |
| ----------------------------------- |
| <a id="type-parameter-t-3"></a> `T` |

#### Parameters

| Parameter | Type                                 | Description                           |
| --------- | ------------------------------------ | ------------------------------------- |
| `fun`     | (`executor`) => `Promise`&lt;`T`&gt; | 内层工作，参数是同一个事务的 executor |

#### Returns

`Promise`&lt;`T`&gt;

#### Remarks

取代旧的 `runInTransaction()` —— 后者靠环境态判断「是否已在事务中」，
拿它开一个语义上独立的并发事务会被静默并进当前事务。

#### Implementation of

[`TransactionExecutor`](/api/rx/interfaces/TransactionExecutor.md).[`run`](/api/rx/interfaces/TransactionExecutor.md#run)

---

### saveMany() \{#savemany\}

```ts
saveMany<T>(entities): Promise<InstanceType<T>[]>;
```

Defined in: [rx-adapter-sqlite-core/src/transaction/SqliteTransactionExecutor.ts:164](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/transaction/SqliteTransactionExecutor.ts#L164)

在本事务内保存多个实体。

#### Type Parameters

| Type Parameter                                                                                   |
| ------------------------------------------------------------------------------------------------ |
| <a id="type-parameter-t-4"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

#### Parameters

| Parameter  | Type                        | Description  |
| ---------- | --------------------------- | ------------ |
| `entities` | `InstanceType`&lt;`T`&gt;[] | 待保存的实体 |

#### Returns

`Promise`&lt;`InstanceType`&lt;`T`&gt;[]&gt;

#### Remarks

与 `adapter.saveMany()` 同语义，区别只在归属：这一份属于本事务。
事务体内调 `adapter.saveMany()` 是**外部调用**，会重新排队并排在本事务之后。

#### Implementation of

[`TransactionExecutor`](/api/rx/interfaces/TransactionExecutor.md).[`saveMany`](/api/rx/interfaces/TransactionExecutor.md#savemany)

---

### settle() \{#settle\}

```ts
settle(state): void;
```

Defined in: [rx-adapter-sqlite-core/src/transaction/SqliteTransactionExecutor.ts:198](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/transaction/SqliteTransactionExecutor.ts#L198)

**`Internal`**

把 executor 推入终态。只允许适配器的事务执行体调用。

#### Parameters

| Parameter | Type                             |
| --------- | -------------------------------- |
| `state`   | `"committed"` \| `"rolled-back"` |

#### Returns

`void`

---

### tableRef() \{#tableref\}

```ts
tableRef(EntityType): string;
```

Defined in: [rx-adapter-sqlite-core/src/transaction/SqliteTransactionExecutor.ts:145](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/transaction/SqliteTransactionExecutor.ts#L145)

SQLite 家族的物理表引用：`namespace` 是表名前缀，拼成 `"rx$rx_change"`。

#### Parameters

| Parameter    | Type                                               |
| ------------ | -------------------------------------------------- |
| `EntityType` | [`EntityType`](/api/rx/type-aliases/EntityType.md) |

#### Returns

`string`

#### Remarks

与建表路径（`table/create_table_sql.ts`）取同一对 [get\_table\_name\_by\_metadata](/api/rx-adapter-sqlite-core/functions/get_table_name_by_metadata.md)
与 [quote\_sql\_identifier](/api/rx-adapter-sqlite-core/functions/quote_sql_identifier.md)，不另写一份拼法 —— 两份拼法一旦分叉，CAS 会打在一张
不存在的表上。`$` 在未加引号的标识符里不是合法字符，引号不能省。

#### Implementation of

[`TransactionExecutor`](/api/rx/interfaces/TransactionExecutor.md).[`tableRef`](/api/rx/interfaces/TransactionExecutor.md#tableref)
