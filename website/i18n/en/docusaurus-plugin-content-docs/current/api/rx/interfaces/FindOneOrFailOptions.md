---
sidebar_label: 'FindOneOrFailOptions⟨T, U, W⟩'
---

# FindOneOrFailOptions`<T, U, W>`

Defined in: [rx/src/repository/query-options.interface.ts:35](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-options.interface.ts#L35)

FindOneOrFail 查询选项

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

Defined in: [rx/src/repository/query-options.interface.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-options.interface.ts#L41)

---

### where \{#where\}

```ts
where: U;
```

Defined in: [rx/src/repository/query-options.interface.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-options.interface.ts#L40)
