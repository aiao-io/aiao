# lookupSearchBackendDescriptor()

```ts
function lookupSearchBackendDescriptor(adapter): SearchBackendDescriptor | undefined;
```

Defined in: [rx-plugin-search/src/backend/backend-registry.ts:104](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/backend/backend-registry.ts#L104)

查登记项。

## Parameters

| Parameter | Type                    | Description |
| --------- | ----------------------- | ----------- |
| `adapter` | `string` \| `undefined` | adapter 名  |

## Returns

\| [`SearchBackendDescriptor`](/api/rx-plugin-search/interfaces/SearchBackendDescriptor.md)
\| `undefined`

登记项；完全未登记时返回 `undefined`
