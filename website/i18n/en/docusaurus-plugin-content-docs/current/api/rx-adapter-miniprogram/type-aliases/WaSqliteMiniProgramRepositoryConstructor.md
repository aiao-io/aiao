---
sidebar_label: 'WaSqliteMiniProgramRepositoryConstructor⟨T⟩'
---

# WaSqliteMiniProgramRepositoryConstructor`<T>`

```ts
type WaSqliteMiniProgramRepositoryConstructor<T> = new (adapter, EntityType) => T;
```

Defined in: [rx-adapter-miniprogram/src/mini-program.interface.ts:199](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/mini-program.interface.ts#L199)

小程序 adapter 可替换的仓库构造器。

## Type Parameters

| Type Parameter                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------ |
| <a id="type-parameter-t"></a> `T` _extends_ [`RepositoryBase`](/api/rx/classes/RepositoryBase.md)&lt;`AnyEntityType`&gt; |

## Parameters

| Parameter    | Type                                                                                         |
| ------------ | -------------------------------------------------------------------------------------------- |
| `adapter`    | [`AiaoRxAdapterSqliteBase`](/api/rx-adapter-wa-sqlite/interfaces/AiaoRxAdapterSqliteBase.md) |
| `EntityType` | [`EntityType`](/api/rx/type-aliases/EntityType.md)                                           |

## Returns

`T`
