---
sidebar_label: 'CountOptions⟨T, U⟩'
---

# CountOptions`<T, U>`

Defined in: [rx/src/repository/query-options.interface.ts:212](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-options.interface.ts#L212)

Count 查询选项

## Type Parameters

| Type Parameter                                                                                 | Default type                                                                      |
| ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) | [`EntityType`](/api/rx/type-aliases/EntityType.md)                                |
| <a id="type-parameter-u"></a> `U`                                                              | [`RuleGroup`](/api/rx/type-aliases/RuleGroup.md)&lt;`InstanceType`&lt;`T`&gt;&gt; |

## Properties

### groupBy? \{#groupby\}

```ts
groupBy?: string[];
```

Defined in: [rx/src/repository/query-options.interface.ts:221](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-options.interface.ts#L221)

分组字段：给了就数满足 `where` 的行分成几组（SQL：`COUNT(*) FROM (… GROUP BY …)`），不再数行

#### Remarks

只接受本实体自己的属性或外键字段。分组字段为空的行并成一组，要分开数就在 `where` 里拆成两次。
本地 SQL 适配器（SQLite 家族、PGlite）执行；远端 Supabase 仓储不支持，给了就抛错。

---

### where \{#where\}

```ts
where: U;
```

Defined in: [rx/src/repository/query-options.interface.ts:213](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-options.interface.ts#L213)
