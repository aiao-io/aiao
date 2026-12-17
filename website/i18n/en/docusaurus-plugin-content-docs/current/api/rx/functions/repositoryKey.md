# repositoryKey()

```ts
function repositoryKey(repository): string;
```

Defined in: [rx/src/sync-contract/cascade-contract.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-contract/cascade-contract.ts#L42)

把仓库标识渲染成 `namespace:entity`（依赖图与错误消息共用的键格式）

## Parameters

| Parameter    | Type                                                                 | Description |
| ------------ | -------------------------------------------------------------------- | ----------- |
| `repository` | [`RepositoryIdentifier`](/api/rx/interfaces/RepositoryIdentifier.md) | 仓库标识    |

## Returns

`string`

`namespace:entity` 形式的键
