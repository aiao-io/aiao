# countAiaoRxChangeRecords()

```ts
function countAiaoRxChangeRecords<W>(count, where): Promise<number>;
```

Defined in: [rx/src/sync-contract/change-records.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/change-records.ts#L44)

数变更日志里的记录：同一事务里的变更算一条，不在事务里的变更各算一条。

## Type Parameters

| Type Parameter                                                                                               |
| ------------------------------------------------------------------------------------------------------------ |
| <a id="type-parameter-w"></a> `W` _extends_ [`AiaoRxChangeWhere`](/api/rx/type-aliases/AiaoRxChangeWhere.md) |

## Parameters

| Parameter | Type                                                                            | Description    |
| --------- | ------------------------------------------------------------------------------- | -------------- |
| `count`   | [`AiaoRxChangeCounter`](/api/rx/type-aliases/AiaoRxChangeCounter.md)&lt;`W`&gt; | 按条件数变更行 |
| `where`   | `W`                                                                             | 要数的那批变更 |

## Returns

`Promise`&lt;`number`&gt;

记录条数

## Throws

透传 `count` 的错误

## Remarks

一次 `saveMany()` 在一个事务里落库，操作历史里是一条「事务: 创建10条」，待推数也按这个口径：
批量添加 10 条是 1 条记录。分组计数会把 `transactionId` 为空的行并成一组，所以分两次数。

## Example

```ts
const repository = rx.entityManager.getRepository(AiaoRxChange);
const records = await countAiaoRxChangeRecords(options => firstValueFrom(repository.count(options)), {
  combinator: 'and',
  rules: [{ field: 'remoteId', operator: '=', value: null }]
});
```
