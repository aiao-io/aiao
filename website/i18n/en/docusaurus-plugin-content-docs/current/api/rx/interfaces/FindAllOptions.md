---
sidebar_label: 'FindAllOptions⟨T, U, W⟩'
---

# FindAllOptions`<T, U, W>`

Defined in: [rx/src/repository/query-options.interface.ts:175](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-options.interface.ts#L175)

FindAll 查询选项

## Type Parameters

| Type Parameter                                                                                 | Default type                                                                      |
| ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) | [`EntityType`](/api/rx/type-aliases/EntityType.md)                                |
| <a id="type-parameter-u"></a> `U`                                                              | [`RuleGroup`](/api/rx/type-aliases/RuleGroup.md)&lt;`InstanceType`&lt;`T`&gt;&gt; |
| <a id="type-parameter-w"></a> `W` _extends_ `string`                                           | `string`                                                                          |

## Properties

### orderBy? \{#orderby\}

```ts
orderBy?: OrderBy<W>[];
```

Defined in: [rx/src/repository/query-options.interface.ts:206](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-options.interface.ts#L206)

排序条件

#### Example

````ts
orderBy: [
  \{ field: 'createdAt', sort: 'desc' \},
  \{ field: 'id', sort: 'asc' \} // 必须包含唯一值排序
]

***

### where \{#where\}

```ts
where: U;
````

Defined in: [rx/src/repository/query-options.interface.ts:195](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-options.interface.ts#L195)

查询条件
用于过滤查询结果
支持组合查询

#### Example

```ts
where: {
  combinator: 'and',
  rules: [
    { field: 'status', operator: '=', value: 'active' },
    `{ field: 'createdAt', operator: '>=', value: '2023-01-01' }`
  ]
}
```
