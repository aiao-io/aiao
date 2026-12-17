# EdgeFilterOptions

```ts
type EdgeFilterOptions = object;
```

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L36)

边过滤条件基础接口(无权重、无属性)

## Remarks

当前版本暂不支持复杂查询,仅支持简单的键值匹配
复杂查询请直接使用 SQL 查询边表(\{EntityName\}_edges)
