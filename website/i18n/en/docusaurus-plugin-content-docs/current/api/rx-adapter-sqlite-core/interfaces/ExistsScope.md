# ExistsScope

Defined in: [rx-adapter-sqlite-core/src/query/query\_sql.utils.ts:76](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/query/query_sql.utils.ts#L76)

一层 EXISTS 子查询分到的别名

## Remarks

`alias` 是子查询根表别名（顶层下是 `child`，再深一层是 `child_2`……），`reservedAliases`
已含外层各级与本层新分的两个别名，子查询的 where 照它编译即可（见 [RuleScope](/api/rx-adapter-sqlite-core/interfaces/RuleScope.md)）。

## Extends

- [`RuleScope`](/api/rx-adapter-sqlite-core/interfaces/RuleScope.md)

## Properties

### alias \{#alias\}

```ts
readonly alias: string;
```

Defined in: [rx-adapter-sqlite-core/src/query/sql\_alias.utils.ts:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/query/sql_alias.utils.ts#L27)

本层主表别名

#### Inherited from

[`RuleScope`](/api/rx-adapter-sqlite-core/interfaces/RuleScope.md).[`alias`](/api/rx-adapter-sqlite-core/interfaces/RuleScope.md#alias)

---

### junctionAlias \{#junctionalias\}

```ts
readonly junctionAlias: string;
```

Defined in: [rx-adapter-sqlite-core/src/query/query\_sql.utils.ts:80](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/query/query_sql.utils.ts#L80)

MANY_TO_MANY 中间表的别名

---

### outerAlias \{#outeralias\}

```ts
readonly outerAlias: string;
```

Defined in: [rx-adapter-sqlite-core/src/query/query\_sql.utils.ts:78](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/query/query_sql.utils.ts#L78)

外层实体（关联条件里「当前实体」那一侧）的别名

---

### reservedAliases \{#reservedaliases\}

```ts
readonly reservedAliases: readonly string[];
```

Defined in: [rx-adapter-sqlite-core/src/query/sql\_alias.utils.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/query/sql_alias.utils.ts#L29)

本层及外层各级已占用的别名：子查询新分的别名与子查询里的 JOIN 规划都要避开

#### Inherited from

[`RuleScope`](/api/rx-adapter-sqlite-core/interfaces/RuleScope.md).[`reservedAliases`](/api/rx-adapter-sqlite-core/interfaces/RuleScope.md#reservedaliases)
