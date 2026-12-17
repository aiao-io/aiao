# useCountDescendants()

```ts
function useCountDescendants<T>(EntityType, options): AiaoRxResource<number>;
```

Defined in: [rx-plugin-tree-angular/src/use-tree.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-tree-angular/src/use-tree.ts#L41)

统计树结构中的子孙数量

## Type Parameters

| Type Parameter                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------ |
| <a id="type-parameter-t"></a> `T` _extends_ [`TreeEntityType`](/api/rx-plugin-tree/type-aliases/TreeEntityType.md) |

## Parameters

| Parameter    | Type                                                                                                                       | Description |
| ------------ | -------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `EntityType` | `T`                                                                                                                        | 实体类      |
| `options`    | `UseOptions`&lt;[`EntityStaticType`](/api/rx/type-aliases/EntityStaticType.md)&lt;`T`, `"countDescendantsOptions"`&gt;&gt; | 树查询参数  |

## Returns

`AiaoRxResource`&lt;`number`&gt;

返回包含数量的资源 signal
