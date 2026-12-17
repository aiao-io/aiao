# TREE_QUERY_TYPE_LIST

```ts
const TREE_QUERY_TYPE_LIST: readonly ['findDescendants', 'findAncestors', 'countDescendants', 'countAncestors'];
```

Defined in: [rx-plugin-tree/src/constants.ts:19](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-tree/src/constants.ts#L19)

树查询任务类型的**单一来源**。

## Remarks

这四个名字要被三处消费：`*Query` 接口的 `type` 字段（类型侧）、
[TREE\_QUERY\_TYPES](/api/rx-plugin-tree/variables/TREE_QUERY_TYPES.md)（三个 merge 的首道过滤）、`TreeRepository._STATIC_METHODS`
（挂到实体上的静态方法名）。它们此前各写一份，加第五种树查询时漏掉其中一处
**不会报错**，只会让新任务静默落回核心默认 merge、或者压根不挂到实体上。

现在后两者从这里派生，接口侧用 `Extract<TreeQueryType, …>` 与它绑定，
双向一致性由 `__tests__/contracts/tree-query-type-parity.spec.ts` 在编译期钉死。
