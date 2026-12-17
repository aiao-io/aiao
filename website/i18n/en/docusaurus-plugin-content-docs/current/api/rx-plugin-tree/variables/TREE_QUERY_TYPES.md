# TREE_QUERY_TYPES

```ts
const TREE_QUERY_TYPES: ReadonlySet<string>;
```

Defined in: [rx-plugin-tree/src/constants.ts:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-tree/src/constants.ts#L37)

树查询任务类型集合

## Remarks

三个 merge 函数用它做首道过滤：`TreeRepository` 把自己注册到 `QueryManager` 时是
按 task 类型逐个登记的，但同一个 Repository 上也跑着 `findAll` / `count` 这类通用查询，
它们必须原样落回核心的默认 merge。没有这一句，树的增量逻辑会去接管非树任务。

元素类型声明成 `string` 而不是 [TreeQueryType](/api/rx-plugin-tree/type-aliases/TreeQueryType.md)：调用方传进来的是
`QueryTask.type`（`string`），收窄成联合反而让 `has()` 在调用点编译失败。
