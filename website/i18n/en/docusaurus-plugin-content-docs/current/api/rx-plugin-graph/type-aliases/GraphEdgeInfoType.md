---
sidebar_label: 'GraphEdgeInfoType⟨TFilter⟩'
---

# GraphEdgeInfoType`<TFilter>`

```ts
type GraphEdgeInfoType<TFilter> =
  'weight' extends keyof TFilter ?
    'properties' extends keyof TFilter ?
      EdgeInfoFull<EdgePropsOf<TFilter>>
    : EdgeInfoWithWeight
  : 'properties' extends keyof TFilter ? EdgeInfoWithProperties<EdgePropsOf<TFilter>>
  : EdgeInfo;
```

Defined in: [rx-plugin-graph/src/graph-repository.interface.ts:113](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-graph/src/graph-repository.interface.ts#L113)

## Type Parameters

| Type Parameter                                                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------- |
| <a id="type-parameter-tfilter"></a> `TFilter` _extends_ [`EdgeFilterOptions`](/api/rx-plugin-graph/type-aliases/EdgeFilterOptions.md) |
