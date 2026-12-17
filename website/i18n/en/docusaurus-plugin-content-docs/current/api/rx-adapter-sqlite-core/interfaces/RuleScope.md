# RuleScope

Defined in: [rx-adapter-sqlite-core/src/query/sql\_alias.utils.ts:25](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/query/sql_alias.utils.ts#L25)

规则编译所在的查询层

## Remarks

规则里的裸字段、keyValue / 数组列与 EXISTS 的关联条件都指向**本层**的主表：顶层查询是 `_`，
EXISTS 子查询是这一层分到的别名，树查询的递归成员是 `children`。嵌套 EXISTS 每深一层都要分一个
外层没用过的别名，内层关联条件引用上一层的别名；固定写 `_` 与 `child` 时，第二层会关联到顶层实体，
同名的 `child` 还会遮住上一层。

## Extended by

- [`ExistsScope`](/api/rx-adapter-sqlite-core/interfaces/ExistsScope.md)

## Properties

### alias \{#alias\}

```ts
readonly alias: string;
```

Defined in: [rx-adapter-sqlite-core/src/query/sql\_alias.utils.ts:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/query/sql_alias.utils.ts#L27)

本层主表别名

---

### reservedAliases \{#reservedaliases\}

```ts
readonly reservedAliases: readonly string[];
```

Defined in: [rx-adapter-sqlite-core/src/query/sql\_alias.utils.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/query/sql_alias.utils.ts#L29)

本层及外层各级已占用的别名：子查询新分的别名与子查询里的 JOIN 规划都要避开
