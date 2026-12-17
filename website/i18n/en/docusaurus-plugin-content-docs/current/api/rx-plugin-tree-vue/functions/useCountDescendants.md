# useCountDescendants()

```ts
function useCountDescendants<T>(EntityType, options): AiaoRxResource<number>;
```

Defined in: [rx-plugin-tree-vue/src/use-tree.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-tree-vue/src/use-tree.ts#L41)

统计树形结构下的子孙实体数

## Type Parameters

| Type Parameter                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------ |
| <a id="type-parameter-t"></a> `T` _extends_ [`TreeEntityType`](/api/rx-plugin-tree/type-aliases/TreeEntityType.md) |

## Parameters

| Parameter    | Type                                                                                                                                                                 | Description  |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| `EntityType` | `T`                                                                                                                                                                  | 实体类       |
| `options`    | [`UseOptions`](/api/rx-vue/type-aliases/UseOptions.md)&lt;[`EntityStaticType`](/api/rx/type-aliases/EntityStaticType.md)&lt;`T`, `"countDescendantsOptions"`&gt;&gt; | 树形查询选项 |

## Returns

[`AiaoRxResource`](/api/rx-vue/interfaces/AiaoRxResource.md)&lt;`number`&gt;

包含统计数的响应式资源对象
