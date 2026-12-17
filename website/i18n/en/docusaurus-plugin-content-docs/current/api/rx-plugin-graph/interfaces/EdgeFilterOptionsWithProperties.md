---
sidebar_label: 'EdgeFilterOptionsWithProperties⟨EdgeProperties⟩'
---

# EdgeFilterOptionsWithProperties`<EdgeProperties>`

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L52)

边过滤条件（带属性）

## Extends

- [`EdgeFilterOptions`](/api/rx-plugin-graph/type-aliases/EdgeFilterOptions.md)

## Extended by

- [`EdgeFilterOptionsFull`](/api/rx-plugin-graph/interfaces/EdgeFilterOptionsFull.md)

## Type Parameters

| Type Parameter                                              | Default type                                                                                  |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| <a id="type-parameter-edgeproperties"></a> `EdgeProperties` | [`GraphEdgePropertiesRecord`](/api/rx-plugin-graph/type-aliases/GraphEdgePropertiesRecord.md) |

## Properties

### properties? \{#properties\}

```ts
properties?: EdgeProperties;
```

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:60](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L60)

边属性过滤（简单键值匹配）

#### Example

```ts
{ category: 'business', type: 'partner' }
```

#### Remarks

仅支持相等匹配，不支持范围/模糊查询
