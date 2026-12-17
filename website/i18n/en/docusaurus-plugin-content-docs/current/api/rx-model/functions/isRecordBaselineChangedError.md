# isRecordBaselineChangedError()

```ts
function isRecordBaselineChangedError(error): error is WorkingTreeRecordBaselineChangedError;
```

Defined in: [rx-model/src/entity-detail/write-conflict.ts:124](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/write-conflict.ts#L124)

是不是能力插件的「记录基线已变」

## Parameters

| Parameter | Type      | Description    |
| --------- | --------- | -------------- |
| `error`   | `unknown` | 保存抛出的错误 |

## Returns

`error is WorkingTreeRecordBaselineChangedError`
