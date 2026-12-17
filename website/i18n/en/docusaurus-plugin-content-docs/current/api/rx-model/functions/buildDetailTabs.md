# buildDetailTabs()

```ts
function buildDetailTabs(metadata, i18n?): DetailTab[];
```

Defined in: [rx-model/src/entity-detail/detail-tabs.ts:18](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/detail-tabs.ts#L18)

根据实体元数据构建详情页标签列表

## Parameters

| Parameter  | Type                                                       | Description |
| ---------- | ---------------------------------------------------------- | ----------- |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md) | 实体元数据  |
| `i18n?`    | [`ModelI18n`](/api/rx-model/interfaces/ModelI18n.md)       | -           |

## Returns

[`DetailTab`](/api/rx-model/type-aliases/DetailTab.md)[]

详情页标签配置列表

## Remarks

基本信息表单标签固定排在首位，其后为每个一对多 / 多对多关系生成一个表格标签
