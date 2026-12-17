# TRANSACTION_BEGIN

```ts
const TRANSACTION_BEGIN: 'TRANSACTION_BEGIN';
```

Defined in: [rx/src/rx-events.ts:51](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L51)

事务开始

## Remarks

可以嵌套：带同一 `transactionId` 的再次 BEGIN 表示 savepoint，不同身份的各自成队
（见 [TransactionBeginEvent](/api/rx/classes/TransactionBeginEvent.md)）。因此收到 N 条 BEGIN 不代表有 N 个独立事务。
