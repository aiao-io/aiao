# RuleGroupJoinOptions

Defined in: [rx-adapter-sqlite-core/src/query/join\_sql.ts:343](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/query/join_sql.ts#L343)

JOIN 规划选项

## Remarks

缺省值对应主查询；EXISTS 子查询与递归 CTE 的递归成员通过这三个字段改写规划上下文（SQLC-010）。

## Properties

### baseAlias? \{#basealias\}

```ts
baseAlias?: string;
```

Defined in: [rx-adapter-sqlite-core/src/query/join\_sql.ts:347](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/query/join_sql.ts#L347)

查询根表别名，缺省为主表别名 `_`

---

### fieldAliasMap? \{#fieldaliasmap\}

```ts
fieldAliasMap?: ReadonlyMap<string, string>;
```

Defined in: [rx-adapter-sqlite-core/src/query/join\_sql.ts:365](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/query/join_sql.ts#L365)

预置字段别名映射

#### Remarks

命中的字段直接使用给定 SQL，跳过关系解析。子查询用它把裸字段与外键名绑定到子查询根表；
树递归成员用它保住 `children.<字段>` ≡「递归成员自身列」这条既有约定。

---

### reservedAliases? \{#reservedaliases\}

```ts
reservedAliases?: readonly string[];
```

Defined in: [rx-adapter-sqlite-core/src/query/join\_sql.ts:356](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/query/join_sql.ts#L356)

已被占用、不能被关系别名复用的表别名

#### Remarks

子查询里 `child` / `junction`、递归 CTE 里 `children` / `c` / `__children` 都是固定别名，
一旦关系名与之同名，`_generate_unique_alias` 会生成同名别名把原表遮住。
