# GRAPH_ENTITY_BASE_OPTIONS

```ts
const GRAPH_ENTITY_BASE_OPTIONS: EntityMetadataOptions;
```

Defined in: [rx-plugin-graph/src/constants.ts:15](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/constants.ts#L15)

图实体基类的元数据选项

## Remarks

放在这个零依赖模块里，`/generator` 子路径才能读到它而不必导入 [GraphEntityBase](/api/rx-plugin-graph/classes/GraphEntityBase.md)
——后者会连带求值装饰器与 rxjs，而生成器只在构建期跑。
