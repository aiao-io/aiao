# SqliteBackend

Defined in: [rx-adapter-sqlite-core/src/sqlite-backend.interface.ts:55](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-backend.interface.ts#L55)

SQLite WASM 后端实现的抽象接口。

实现：

- WaSqliteBackend（packages/rx-adapter-wa-sqlite）
- SqliteaiBackend（packages/rx-adapter-sqliteai）

## Methods

### changes() \{#changes\}

```ts
changes(): number;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-backend.interface.ts:99](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-backend.interface.ts#L99)

返回最近一次 INSERT/UPDATE/DELETE 影响的行数。

#### Returns

`number`

---

### close() \{#close\}

```ts
close(): Promise<void>;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-backend.interface.ts:67](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-backend.interface.ts#L67)

关闭数据库连接并释放资源。
close() 之后调用其他方法必须抛错。

#### Returns

`Promise`&lt;`void`&gt;

---

### createFunction() \{#createfunction\}

```ts
createFunction(name, fn): void;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-backend.interface.ts:89](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-backend.interface.ts#L89)

注册自定义标量 SQL 函数。

#### Parameters

| Parameter | Type                                                                                                      | Description                         |
| --------- | --------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| `name`    | `string`                                                                                                  | SQL 中可用的函数名（例如 'regexp'） |
| `fn`      | (...`args`) => [`SQLiteCompatibleType`](/api/rx-adapter-sqlite-core/type-aliases/SQLiteCompatibleType.md) | 实现函数                            |

#### Returns

`void`

---

### exec() \{#exec\}

```ts
exec(sql, bindings?): Promise<SqliteExecResult>;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-backend.interface.ts:75](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-backend.interface.ts#L75)

执行 SQL 语句并返回结果。

#### Parameters

| Parameter   | Type                                                                                         | Description       |
| ----------- | -------------------------------------------------------------------------------------------- | ----------------- |
| `sql`       | `string`                                                                                     | 要执行的 SQL 语句 |
| `bindings?` | [`SQLiteCompatibleType`](/api/rx-adapter-sqlite-core/type-aliases/SQLiteCompatibleType.md)[] | 可选的参数绑定    |

#### Returns

`Promise`&lt;[`SqliteExecResult`](/api/rx-adapter-sqlite-core/interfaces/SqliteExecResult.md)&gt;

包含受影响行数的执行结果

---

### open() \{#open\}

```ts
open(filename, options?): Promise<void>;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-backend.interface.ts:61](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-backend.interface.ts#L61)

初始化并打开 SQLite 数据库。

#### Parameters

| Parameter  | Type                                                                                     | Description                                      |
| ---------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `filename` | `string`                                                                                 | 数据库文件名（例如 ':memory:'、'/mydb.sqlite3'） |
| `options?` | [`SqliteBackendOptions`](/api/rx-adapter-sqlite-core/interfaces/SqliteBackendOptions.md) | 与后端相关的初始化选项                           |

#### Returns

`Promise`&lt;`void`&gt;

---

### setUpdateHook() \{#setupdatehook\}

```ts
setUpdateHook(callback): void;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-backend.interface.ts:82](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-backend.interface.ts#L82)

注册或注销数据变更通知回调。
在 INSERT、UPDATE、DELETE 操作时调用。

#### Parameters

| Parameter  | Type                                                                                             | Description            |
| ---------- | ------------------------------------------------------------------------------------------------ | ---------------------- |
| `callback` | [`UpdateHookCallback`](/api/rx-adapter-sqlite-core/type-aliases/UpdateHookCallback.md) \| `null` | 钩子函数，传 null 注销 |

#### Returns

`void`

---

### version() \{#version\}

```ts
version(): Promise<string>;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-backend.interface.ts:94](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-backend.interface.ts#L94)

返回 SQLite 版本字符串。

#### Returns

`Promise`&lt;`string`&gt;
