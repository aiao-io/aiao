# assertMutationsTableSet()

```ts
function assertMutationsTableSet<T>(rx, options): void;
```

Defined in: [rx/src/entity/worktree-table-set-guard.ts:49](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/worktree-table-set-guard.ts#L49)

在批量写实际执行时核对实体所属表集；必须与写入共用事务边界。

## Type Parameters

| Type Parameter                                                                                 |
| ---------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |

## Parameters

| Parameter | Type                                                                        | Description    |
| --------- | --------------------------------------------------------------------------- | -------------- |
| `rx`      | [`AiaoRx`](/api/rx/classes/AiaoRx.md)                                       | 发起写入的实例 |
| `options` | [`AiaoRxMutationsMap`](/api/rx/interfaces/AiaoRxMutationsMap.md)&lt;`T`&gt; | 整批实体变更   |

## Returns

`void`

## Throws

[WorktreeTableSetMismatchError](/api/rx/classes/WorktreeTableSetMismatchError.md) 实体来自另一套表时，整批拒绝
