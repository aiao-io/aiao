# formatMetadataViolations()

```ts
function formatMetadataViolations(errors): string;
```

Defined in: [rx/src/entity/metadata-validate.ts:1044](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/metadata-validate.ts#L1044)

把跨实体聚合后的违规渲染成单条异常消息。

## Parameters

| Parameter | Type                                                                                              | Description      |
| --------- | ------------------------------------------------------------------------------------------------- | ---------------- |
| `errors`  | readonly [`EntityMetadataValidationError`](/api/rx/interfaces/EntityMetadataValidationError.md)[] | 已聚合的违规列表 |

## Returns

`string`
