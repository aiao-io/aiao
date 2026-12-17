# isStaleActiveBranchError()

```ts
function isStaleActiveBranchError(error): error is StaleActiveBranchError;
```

Defined in: [rx-model/src/entity-detail/write-conflict.ts:134](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/write-conflict.ts#L134)

是不是能力插件的「预期分支不符」

## Parameters

| Parameter | Type      | Description    |
| --------- | --------- | -------------- |
| `error`   | `unknown` | 保存抛出的错误 |

## Returns

`error is StaleActiveBranchError`
