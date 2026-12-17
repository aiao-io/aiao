---
sidebar_label: 'TransactionExecutorFun⟨T⟩'
---

# TransactionExecutorFun`<T>`

```ts
type TransactionExecutorFun<T> = (executor) => Promise<T>;
```

Defined in: [rx/src/transaction/transaction-executor.interface.ts:177](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/transaction/transaction-executor.interface.ts#L177)

事务回调：参数是本次事务的 executor。

## Type Parameters

| Type Parameter                    | Default type |
| --------------------------------- | ------------ |
| <a id="type-parameter-t"></a> `T` | `unknown`    |

## Parameters

| Parameter  | Type                                                               |
| ---------- | ------------------------------------------------------------------ |
| `executor` | [`TransactionExecutor`](/api/rx/interfaces/TransactionExecutor.md) |

## Returns

`Promise`&lt;`T`&gt;
