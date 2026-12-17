# SqlExecutor

```ts
type SqlExecutor = object;
```

Defined in: [rx-adapter-sqlite-core/src/version/with\_triggers\_disabled.ts:15](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/version/with_triggers_disabled.ts#L15)

能直发 SQL 的事务门面。

## Remarks

只声明 `execute` 而不收整个 `SqliteTransactionExecutor`：这里需要的全部能力就是
「在**当前**事务连接上发一条 SQL」，收窄到这一个方法让测试可以传最小替身。

## Methods

### execute() \{#execute\}

```ts
execute(sql, bindings?): Promise<SqliteSuccessResult>;
```

Defined in: [rx-adapter-sqlite-core/src/version/with\_triggers\_disabled.ts:16](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/version/with_triggers_disabled.ts#L16)

#### Parameters

| Parameter   | Type                                                                                         |
| ----------- | -------------------------------------------------------------------------------------------- |
| `sql`       | `string`                                                                                     |
| `bindings?` | [`SQLiteCompatibleType`](/api/rx-adapter-sqlite-core/type-aliases/SQLiteCompatibleType.md)[] |

#### Returns

`Promise`&lt;[`SqliteSuccessResult`](/api/rx-adapter-sqlite-core/interfaces/SqliteSuccessResult.md)&gt;
