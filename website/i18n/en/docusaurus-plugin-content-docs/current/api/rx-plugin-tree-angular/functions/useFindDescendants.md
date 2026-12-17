# useFindDescendants()

```ts
function useFindDescendants<T>(EntityType, options): AiaoRxResource<InstanceType<T>[]>;
```

Defined in: [rx-plugin-tree-angular/src/use-tree.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-tree-angular/src/use-tree.ts#L23)

查找树结构中的所有子孙实体

## Type Parameters

| Type Parameter                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------ |
| <a id="type-parameter-t"></a> `T` _extends_ [`TreeEntityType`](/api/rx-plugin-tree/type-aliases/TreeEntityType.md) |

## Parameters

| Parameter    | Type                                                                                                                      | Description                    |
| ------------ | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `EntityType` | `T`                                                                                                                       | 实体类                         |
| `options`    | `UseOptions`&lt;[`EntityStaticType`](/api/rx/type-aliases/EntityStaticType.md)&lt;`T`, `"findDescendantsOptions"`&gt;&gt; | 树查询参数（entityId、深度等） |

## Returns

`AiaoRxResource`&lt;`InstanceType`&lt;`T`&gt;[]&gt;

返回包含子孙实体的资源 signal
