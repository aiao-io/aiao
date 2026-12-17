# useFindDescendants()

```ts
function useFindDescendants<T>(EntityType, options): AiaoRxResource<InstanceType<T>[]>;
```

Defined in: [rx-plugin-tree-vue/src/use-tree.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-tree-vue/src/use-tree.ts#L23)

查找树形结构下的所有子孙实体

## Type Parameters

| Type Parameter                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------ |
| <a id="type-parameter-t"></a> `T` _extends_ [`TreeEntityType`](/api/rx-plugin-tree/type-aliases/TreeEntityType.md) |

## Parameters

| Parameter    | Type                                                                                                                                                                | Description                        |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| `EntityType` | `T`                                                                                                                                                                 | 实体类                             |
| `options`    | [`UseOptions`](/api/rx-vue/type-aliases/UseOptions.md)&lt;[`EntityStaticType`](/api/rx/type-aliases/EntityStaticType.md)&lt;`T`, `"findDescendantsOptions"`&gt;&gt; | 树形查询选项（entityId、depth 等） |

## Returns

[`AiaoRxResource`](/api/rx-vue/interfaces/AiaoRxResource.md)&lt;`InstanceType`&lt;`T`&gt;[]&gt;

包含子孙实体的响应式资源对象
