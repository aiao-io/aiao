# BoardSearchUpstream

Defined in: [rx-plugin-board/src/search/board-search-source.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/search/board-search-source.ts#L41)

上游全文源：取全部命中所需的单 collection 检索（插件实例或测试替身）。

## Methods

### searchCollection() \{#searchcollection\}

```ts
searchCollection(
   collection,
   query,
   options?
): SearchHandle;
```

Defined in: [rx-plugin-board/src/search/board-search-source.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/search/board-search-source.ts#L42)

#### Parameters

| Parameter    | Type                                                                 |
| ------------ | -------------------------------------------------------------------- |
| `collection` | `string`                                                             |
| `query`      | `string`                                                             |
| `options?`   | [`SearchOptions`](/api/rx-plugin-search/interfaces/SearchOptions.md) |

#### Returns

[`SearchHandle`](/api/rx-plugin-board/interfaces/SearchHandle.md)
