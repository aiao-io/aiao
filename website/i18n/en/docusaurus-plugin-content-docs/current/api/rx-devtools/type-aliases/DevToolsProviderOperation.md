---
sidebar_label: 'DevToolsProviderOperation⟨TDomain⟩'
---

# DevToolsProviderOperation`<TDomain>`

```ts
type DevToolsProviderOperation<TDomain> = (typeof DEVTOOLS_PROVIDER_OPERATIONS)[TDomain][number];
```

Defined in: [rx-devtools/src/provider/descriptor.ts:57](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/provider/descriptor.ts#L57)

领域到操作名的映射。

## Type Parameters

| Type Parameter                                                                                                                              | Default type                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| <a id="type-parameter-tdomain"></a> `TDomain` _extends_ [`DevToolsProviderDomain`](/api/rx-devtools/type-aliases/DevToolsProviderDomain.md) | [`DevToolsProviderDomain`](/api/rx-devtools/type-aliases/DevToolsProviderDomain.md) |
