# IPGliteClient

Defined in: [rx-adapter-pglite/src/PGliteClient.ts:238](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/PGliteClient.ts#L238)

PGlite 客户端的最小公开契约。

抽象出 [PGliteClient](/api/rx-adapter-pglite/classes/PGliteClient.md) 的核心方法，便于在测试中替换 mock 或在跨适配器代码中
以接口形式注入。所有方法签名都直接转发到底层 `@electric-sql/pglite` 同名 API。

## Properties

### pendingNotificationCount? \{#pendingnotificationcount\}

```ts
readonly pendingNotificationCount?: number;
```

Defined in: [rx-adapter-pglite/src/PGliteClient.ts:320](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/PGliteClient.ts#L320)

尚未分发的 NOTIFY 行事件数量。

## Methods

### describeQuery()? \{#describequery\}

```ts
describeQuery?(query, options?): Promise<DescribeQueryResult>;
```

Defined in: [rx-adapter-pglite/src/PGliteClient.ts:283](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/PGliteClient.ts#L283)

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

---

### disconnect() \{#disconnect\}

```ts
disconnect(): Promise<void>;
```

Defined in: [rx-adapter-pglite/src/PGliteClient.ts:340](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/PGliteClient.ts#L340)

#### Returns

`Promise`&lt;`void`&gt;

---

### exec() \{#exec\}

```ts
exec(query, options?): Promise<Results[]>;
```

Defined in: [rx-adapter-pglite/src/PGliteClient.ts:271](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/PGliteClient.ts#L271)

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

---

### forceClose() \{#forceclose\}

```ts
forceClose(): Promise<void>;
```

Defined in: [rx-adapter-pglite/src/PGliteClient.ts:339](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/PGliteClient.ts#L339)

不执行持久化同步，直接释放客户端资源。

#### Returns

`Promise`&lt;`void`&gt;

---

### hasStoragePeer()? \{#hasstoragepeer\}

```ts
hasStoragePeer?(): boolean;
```

Defined in: [rx-adapter-pglite/src/PGliteClient.ts:307](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/PGliteClient.ts#L307)

当前 realm 中是否有其他客户端持有同一份持久化存储。

#### Returns

`boolean`

---

### init() \{#init\}

```ts
init(dbName, options): Promise<void>;
```

Defined in: [rx-adapter-pglite/src/PGliteClient.ts:239](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/PGliteClient.ts#L239)

#### Parameters

| Parameter | Type                                                                              |
| --------- | --------------------------------------------------------------------------------- |
| `dbName`  | `string`                                                                          |
| `options` | [`PGliteClientOptions`](/api/rx-adapter-pglite/interfaces/PGliteClientOptions.md) |

#### Returns

`Promise`&lt;`void`&gt;

---

### liveQuery()? \{#livequery\}

```ts
liveQuery?<T>(
   query,
   params?,
   callback?
): Promise<LiveQuery<T>>;
```

Defined in: [rx-adapter-pglite/src/PGliteClient.ts:332](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/PGliteClient.ts#L332)

创建 PGlite live query，数据变化时自动回调

#### Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

#### Parameters

| Parameter   | Type                  | Description |
| ----------- | --------------------- | ----------- |
| `query`     | `string`              | SQL         |
| `params?`   | `unknown`[] \| `null` | 参数        |
| `callback?` | (`results`) => `void` | 结果回调    |

#### Returns

`Promise`&lt;`LiveQuery`&lt;`T`&gt;&gt;

#### Remarks

可选：`LiveQuery` 句柄带着订阅与 `unsubscribe`，代理实现需要自建一整套跨进程订阅
生命周期。[AiaoRxAdapterPGlite.liveQuery](/api/rx-adapter-pglite/classes/AiaoRxAdapterPGlite.md#livequery) 已按能力判定并快速失败。

---

### query() \{#query\}

```ts
query<T>(
   query,
   params?,
   options?
): Promise<Results<T>>;
```

Defined in: [rx-adapter-pglite/src/PGliteClient.ts:248](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/PGliteClient.ts#L248)

执行单个 SQL 语句
使用 PostgreSQL 的"扩展查询"协议消息

#### Type Parameters

| Type Parameter                      |
| ----------------------------------- |
| <a id="type-parameter-t-1"></a> `T` |

#### Parameters

| Parameter  | Type           | Description      |
| ---------- | -------------- | ---------------- |
| `query`    | `string`       | 要执行的查询语句 |
| `params?`  | `unknown`[]    | 查询的可选参数   |
| `options?` | `QueryOptions` | -                |

#### Returns

`Promise`&lt;`Results`&lt;`T`&gt;&gt;

查询的结果

---

### runExclusive()? \{#runexclusive\}

```ts
runExclusive ? <T>fn : Promise<T>;
```

Defined in: [rx-adapter-pglite/src/PGliteClient.ts:304](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/PGliteClient.ts#L304)

独占运行函数，在函数运行期间不允许其他事务或查询
这在使用 execProtocol 方法时特别有用，因为它们不会被阻塞，
也不会阻塞事务和查询使用的锁

#### Type Parameters

| Type Parameter                      |
| ----------------------------------- |
| <a id="type-parameter-t-2"></a> `T` |

#### Parameters

| Parameter | Type                       | Description  |
| --------- | -------------------------- | ------------ |
| `fn`      | () => `Promise`&lt;`T`&gt; | 要运行的函数 |

#### Returns

`Promise`&lt;`T`&gt;

函数的结果

#### Remarks

可选，理由与 [IPGliteClient.describeQuery](#describequery) 同类但更硬：`fn` 是调用方的闭包，
跨进程传不过去；真要代理，只能让 renderer 在整个 `fn` 期间扣住主进程那条唯一连接，
而 renderer 崩溃时这把锁就永远松不开了。

---

### snapshotDataDir()? \{#snapshotdatadir\}

```ts
snapshotDataDir ? <T>fn : Promise<T>;
```

Defined in: [rx-adapter-pglite/src/PGliteClient.ts:317](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/PGliteClient.ts#L317)

在一致快照上读取数据目录。

#### Type Parameters

| Type Parameter                      |
| ----------------------------------- |
| <a id="type-parameter-t-3"></a> `T` |

#### Parameters

| Parameter | Type                              |
| --------- | --------------------------------- |
| `fn`      | (`items`) => `Promise`&lt;`T`&gt; |

#### Returns

`Promise`&lt;`T`&gt;

#### Remarks

可选：主线程 PGlite 直接遍历 Emscripten 文件系统，桌面代理客户端由 host 在事务快照上逐块流回；
Worker 客户端不提供，[AiaoRxAdapterPGlite.backup](/api/rx-adapter-pglite/classes/AiaoRxAdapterPGlite.md#backup) 据此报 `unsupported_combination`。
`fn` 返回之前快照一直有效，期间数据库被独占。

---

### sql() \{#sql\}

```ts
sql<T>(sqlStrings, ...params): Promise<Results<T>>;
```

Defined in: [rx-adapter-pglite/src/PGliteClient.ts:263](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/PGliteClient.ts#L263)

执行单个 SQL 语句，类似于 query，但使用模板语句，其中模板值将被视为参数

使用 PostgreSQL 的"扩展查询"协议消息

#### Type Parameters

| Type Parameter                      |
| ----------------------------------- |
| <a id="type-parameter-t-4"></a> `T` |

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

---

### transaction() \{#transaction\}

```ts
transaction<T>(callback): Promise<T>;
```

Defined in: [rx-adapter-pglite/src/PGliteClient.ts:290](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/PGliteClient.ts#L290)

执行事务

#### Type Parameters

| Type Parameter                      |
| ----------------------------------- |
| <a id="type-parameter-t-5"></a> `T` |

#### Parameters

| Parameter  | Type                           | Description            |
| ---------- | ------------------------------ | ---------------------- |
| `callback` | (`tx`) => `Promise`&lt;`T`&gt; | 接收事务对象的回调函数 |

#### Returns

`Promise`&lt;`T`&gt;

事务的结果

---

### version() \{#version\}

```ts
version(): Promise<string>;
```

Defined in: [rx-adapter-pglite/src/PGliteClient.ts:341](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/PGliteClient.ts#L341)

#### Returns

`Promise`&lt;`string`&gt;
