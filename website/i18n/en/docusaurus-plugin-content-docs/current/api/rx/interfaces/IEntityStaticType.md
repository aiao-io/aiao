---
sidebar_label: 'IEntityStaticType⟨StaticTypes⟩'
---

# IEntityStaticType`<StaticTypes>`

Defined in: [rx/src/entity/entity.interface.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity.interface.ts#L44)

实体的静态类型

## Remarks

仅作"可挂在类构造器上的形状"的最小承诺。**没有**运行时字段：
`ENTITY_STATIC_TYPES` 是 `unique symbol` 而非字符串键，类型推导时只取
`StaticTypes` 这个泛型参数，编译后不会变成可枚举的 own property。

实际把"声明的静态类型"挂到类上的操作由 [transitionMetadata](/api/rx/functions/transitionMetadata.md) 的
反向引用（`ENTITY_TYPE` 槽位）完成；本接口只承担类型合并的角色。

## Type Parameters

| Type Parameter                                                           | Default type |
| ------------------------------------------------------------------------ | ------------ |
| <a id="type-parameter-statictypes"></a> `StaticTypes` _extends_ `object` | `object`     |

## Properties

### \[ENTITY\_STATIC\_TYPES\]? \{#entity_static_types\}

```ts
[ENTITY_STATIC_TYPES]?: StaticTypes;
```

Defined in: [rx/src/entity/entity.interface.ts:45](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity.interface.ts#L45)
