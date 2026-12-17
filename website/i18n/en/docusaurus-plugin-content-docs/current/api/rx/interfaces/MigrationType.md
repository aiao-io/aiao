# MigrationType

Defined in: [rx/src/rx.interface.ts:22](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx.interface.ts#L22)

升级脚本

同一个 `name` 在历史里只能被记录一次；重复执行同名迁移会被跳过。
`name` 用作 `AiaoRxMigration` 表的主键，所以**不可改名**。

## Properties

### name \{#name\}

```ts
name: string;
```

Defined in: [rx/src/rx.interface.ts:26](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx.interface.ts#L26)

迁移名，全库唯一

## Methods

### down() \{#down\}

```ts
down(): Promise<void>;
```

Defined in: [rx/src/rx.interface.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx.interface.ts#L48)

向后回滚

#### Returns

`Promise`&lt;`void`&gt;

#### Remarks

当前 AiaoRx 暂不主动触发 `down()`；保留它是为未来的"反向迁移"做准备，
业务方应当实现幂等的回滚路径，便于分支合并时撤销未完成的变更。

---

### up() \{#up\}

```ts
up(executor): Promise<void>;
```

Defined in: [rx/src/rx.interface.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx.interface.ts#L40)

向前迁移。

#### Parameters

| Parameter  | Type                                                               | Description              |
| ---------- | ------------------------------------------------------------------ | ------------------------ |
| `executor` | [`TransactionExecutor`](/api/rx/interfaces/TransactionExecutor.md) | 本次迁移所在事务的执行器 |

#### Returns

`Promise`&lt;`void`&gt;

#### Remarks

`up()` 是**唯一**能在事务体内运行的用户代码。迁移里的所有数据写入必须经
`executor.getRepository(X)` / `executor.query()` 发出 —— 直接 `entity.save()` 或
`adapter.query()` 会落回适配器队列，而队列的唯一槽位正被本次迁移所在的事务占用，
于是永久挂起（设计见 `code-reviews/transaction-executor-design.md` 裁决④）。

形参可以省略（TS 允许形参更少的实现），不写数据的迁移无需关心它。
