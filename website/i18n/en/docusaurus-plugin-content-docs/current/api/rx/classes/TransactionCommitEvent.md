# TransactionCommitEvent

Defined in: [rx/src/rx-events.ts:400](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L400)

事务提交事件

## Constructors

### Constructor

```ts
new TransactionCommitEvent(transactionId?): TransactionCommitEvent;
```

Defined in: [rx/src/rx-events.ts:404](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L404)

#### Parameters

| Parameter        | Type     | Description                                                                                         |
| ---------------- | -------- | --------------------------------------------------------------------------------------------------- |
| `transactionId?` | `string` | 要提交的事务身份，须与对应的 [TransactionBeginEvent](/api/rx/classes/TransactionBeginEvent.md) 一致 |

#### Returns

`TransactionCommitEvent`

## Properties

### transactionId? \{#transactionid\}

```ts
readonly transactionId?: string;
```

Defined in: [rx/src/rx-events.ts:404](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L404)

要提交的事务身份，须与对应的 [TransactionBeginEvent](/api/rx/classes/TransactionBeginEvent.md) 一致

---

### type \{#type\}

```ts
type: 'TRANSACTION_COMMIT' = TRANSACTION_COMMIT;
```

Defined in: [rx/src/rx-events.ts:401](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L401)
