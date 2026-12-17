# TransactionBeginEvent

Defined in: [rx/src/rx-events.ts:385](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L385)

事务开始事件

## Constructors

### Constructor

```ts
new TransactionBeginEvent(transactionId?): TransactionBeginEvent;
```

Defined in: [rx/src/rx-events.ts:396](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L396)

#### Parameters

| Parameter        | Type     | Description    |
| ---------------- | -------- | -------------- |
| `transactionId?` | `string` | 本次事务的身份 |

#### Returns

`TransactionBeginEvent`

#### Remarks

带身份时，只有**同一身份**的再次 BEGIN 才算 savepoint 嵌套，不同身份各自成队；
省略时所有匿名事务共用一个上下文——这正是本 finding 描述的旧行为，保留它是为了
让尚未升级的派发方（以及只有单个派发者的部署）行为不变。

## Properties

### transactionId? \{#transactionid\}

```ts
readonly transactionId?: string;
```

Defined in: [rx/src/rx-events.ts:396](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L396)

本次事务的身份

---

### type \{#type\}

```ts
type: 'TRANSACTION_BEGIN' = TRANSACTION_BEGIN;
```

Defined in: [rx/src/rx-events.ts:386](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L386)
