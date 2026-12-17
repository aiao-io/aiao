# RecordDeletePredicate

```ts
type RecordDeletePredicate = (record) => boolean;
```

Defined in: [rx-model/src/entity-table/columns/column-utils.ts:687](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/columns/column-utils.ts#L687)

判定某一行能否删除；`actionsColumn` 逐行调用

## Parameters

| Parameter | Type                                                  |
| --------- | ----------------------------------------------------- |
| `record`  | `Readonly`&lt;`Record`&lt;`string`, `unknown`&gt;&gt; |

## Returns

`boolean`
