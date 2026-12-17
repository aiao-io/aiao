---
sidebar_label: 'FindOneOptions⟨T, U, W⟩'
---

# FindOneOptions`<T, U, W>`

Defined in: [rx/src/repository/query-options.interface.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-options.interface.ts#L23)

FindOne 查询选项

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

Defined in: [rx/src/repository/query-options.interface.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-options.interface.ts#L29)

---

### where \{#where\}

```ts
where: U;
```

Defined in: [rx/src/repository/query-options.interface.ts:28](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-options.interface.ts#L28)
