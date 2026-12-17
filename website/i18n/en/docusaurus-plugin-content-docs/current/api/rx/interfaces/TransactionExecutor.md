# TransactionExecutor

Defined in: [rx/src/transaction/transaction-executor.interface.ts:43](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/transaction/transaction-executor.interface.ts#L43)

一次事务的作用域句柄。

## Remarks

**持有它 = 有权在该事务内执行；未持有 = 必须重新排队。**
事务入口与正反例见 [AiaoRxAdapterLocalBase.transaction](/api/rx/classes/AiaoRxAdapterLocalBase.md#transaction)；事务回调不能等待 `entity.save()`。
事务身份由**对象标识**表示，不再由适配器实例上的布尔环境态（`#transaction_lock`）推断。

存在的理由：旧的布尔环境态跨 `await` 无法区分两类调用 —— 当时的事务体内嵌套
（`record.save()` → `entityManager.mutations` → `adapter.mutations`）与外部并发写
（QueryCache / 远端同步在事务窗口内的独立写入）。两者走同一个入口，一律按「嵌套」处理
会让外部写入被卷进他人事务并跟着 ROLLBACK 一起丢失（`SQLC-001` / `PGL-001`），
一律按「外部」处理又会把启动流程锁死。

设计见 `code-reviews/transaction-executor-design.md` §4。

## Example

```ts
await adapter.transaction(async executor => {
  // 走 executor 的读写归属本事务
  const repository = executor.getRepository(Todo);
  const todos = await repository.find({ where: { combinator: 'and', rules: [] } });
  await repository.update(todos[0], { done: true });
});
```

## Properties

### id \{#id\}

```ts
readonly id: string;
```

Defined in: [rx/src/transaction/transaction-executor.interface.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/transaction/transaction-executor.interface.ts#L50)

事务标识，用于日志与断言。

#### Remarks

**不要**用它判断两个 executor 是否同一个事务 —— 用对象标识（`a === b`）。

---

### state \{#state\}

```ts
readonly state: TransactionExecutorState;
```

Defined in: [rx/src/transaction/transaction-executor.interface.ts:53](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/transaction/transaction-executor.interface.ts#L53)

生命周期状态。

---

### tableSet \{#tableset\}

```ts
readonly tableSet: WorktreeTableSet;
```

Defined in: [rx/src/transaction/transaction-executor.interface.ts:62](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/transaction/transaction-executor.interface.ts#L62)

本事务落在哪一套业务表上：发起它的实例挂的那一套（US-314 可写检出位）

#### Remarks

事务内要读「当前分支」的代码用它的 `heldBranchWhere`：挂在可写检出位上时，当前分支是那套表持有的分支，
不是主检出位激活的那一条。[tableRef](#tableref) 拼物理名用的也是它。

## Methods

### getRepository() \{#getrepository\}

```ts
getRepository<T>(EntityType): IRepository<T>;
```

Defined in: [rx/src/transaction/transaction-executor.interface.ts:121](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/transaction/transaction-executor.interface.ts#L121)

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
`remove()`，或本 executor 的 [saveMany](#savemany) / [removeMany](#removemany) / [mutations](#mutations)。

#### Example

```ts
await adapter.transaction(async executor => {
  const repository = executor.getRepository(Todo);
  const [todo] = await repository.find({ where: { combinator: 'and', rules: [] } });
  await repository.update(todo, { done: true }); // ✅ 属于本事务，回滚时一起撤销
  // await todo.save(); // ❌ 外部调用：排在本事务之后，回调里等它会挂起
});
```

---

### mergeChanges() \{#mergechanges\}

```ts
mergeChanges(
   actions,
   localChanges?,
   disableTriggers?
): Promise<void>;
```

Defined in: [rx/src/transaction/transaction-executor.interface.ts:156](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/transaction/transaction-executor.interface.ts#L156)

在本事务内应用压缩后的变更。

#### Parameters

| Parameter          | Type                                                                      | Description                              |
| ------------------ | ------------------------------------------------------------------------- | ---------------------------------------- |
| `actions`          | [`SwitchVersionActions`](/api/rx/interfaces/SwitchVersionActions.md)      | 压缩后的变更操作集合                     |
| `localChanges?`    | `Omit`&lt;[`AiaoRxChange`](/api/rx/classes/AiaoRxChange.md), `"id"`&gt;[] | 需要一并写入本地 `AiaoRxChange` 表的记录 |
| `disableTriggers?` | `boolean`                                                                 | 是否禁用变更触发器（pull 等场景）        |

#### Returns

`Promise`&lt;`void`&gt;

#### Remarks

之所以放在 executor 上而不是给 `adapter.mergeChanges()` 加一个 executor 形参：
「持有 executor 才算在本事务内」这条判据必须只有**一处**。散成两处之后，
「传了 executor 形参」与「调的是 executor 的方法」会各自演化出不同的边界。

同步链路里 4 个事务体的主力写就是它（`merge-branch` / `cleanup-expired` /
`pull-batch` / `pull-repository`）。

---

### mutations() \{#mutations\}

```ts
mutations<T>(options): Promise<InstanceType<T>[]>;
```

Defined in: [rx/src/transaction/transaction-executor.interface.ts:95](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/transaction/transaction-executor.interface.ts#L95)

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

---

### query() \{#query\}

```ts
query(sql, params?): Promise<RawQueryResult>;
```

Defined in: [rx/src/transaction/transaction-executor.interface.ts:70](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/transaction/transaction-executor.interface.ts#L70)

在本事务内执行原始查询，不再入队。

#### Parameters

| Parameter | Type                 | Description |
| --------- | -------------------- | ----------- |
| `sql`     | `string`             | SQL 语句    |
| `params?` | readonly `unknown`[] | 绑定参数    |

#### Returns

`Promise`&lt;[`RawQueryResult`](/api/rx/interfaces/RawQueryResult.md)&gt;

---

### removeMany() \{#removemany\}

```ts
removeMany<T>(entities): Promise<InstanceType<T>[]>;
```

Defined in: [rx/src/transaction/transaction-executor.interface.ts:139](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/transaction/transaction-executor.interface.ts#L139)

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

---

### run() \{#run\}

```ts
run<T>(fun): Promise<T>;
```

Defined in: [rx/src/transaction/transaction-executor.interface.ts:171](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/transaction/transaction-executor.interface.ts#L171)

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

---

### saveMany() \{#savemany\}

```ts
saveMany<T>(entities): Promise<InstanceType<T>[]>;
```

Defined in: [rx/src/transaction/transaction-executor.interface.ts:132](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/transaction/transaction-executor.interface.ts#L132)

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

---

### tableRef() \{#tableref\}

```ts
tableRef(EntityType): string;
```

Defined in: [rx/src/transaction/transaction-executor.interface.ts:88](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/transaction/transaction-executor.interface.ts#L88)

把实体解析成本后端的**物理表引用**，已按方言加好引号，可直接拼进 SQL。

#### Parameters

| Parameter    | Type                                               | Description |
| ------------ | -------------------------------------------------- | ----------- |
| `EntityType` | [`EntityType`](/api/rx/type-aliases/EntityType.md) | 实体类型    |

#### Returns

`string`

可直接插入 SQL 的表引用

#### Remarks

`metadata.tableName` 是**逻辑**表名，不是任何后端的物理表名：PGlite 把 `namespace`
建成 schema（`"rx"."rx_commit_capability"`），SQLite 家族把它拼成表名前缀
（`"rx$rx_commit_capability"`）。拿 `tableName` 直接拼 SQL 在**两边都**找不到表。

命名规则属于适配器，不属于本包 —— 所以由 executor 回答，而不是在 `packages/rx`
里按后端分叉再抄一份。只服务 `system/sql-literal.ts` 说的那一类语句（单条、无占位符
的 CAS）；普通读写走 [getRepository](#getrepository) / [mutations](#mutations)，那里的表名由适配器
自己解析，调用方不需要知道物理命名。
