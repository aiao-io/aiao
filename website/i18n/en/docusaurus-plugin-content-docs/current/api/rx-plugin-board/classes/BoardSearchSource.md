# BoardSearchSource

Defined in: [rx-plugin-board/src/search/board-search-source.ts:79](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/search/board-search-source.ts#L79)

板级搜索源：符合 [SearchSourceLike](/api/rx-plugin-search/interfaces/SearchSourceLike.md)，三端绑定消费同一实现。
上游全文源由宿主注入（插件实例），未安装或 adapter 不支持由宿主在入口禁用
（US-538 AC#5），本类在 `search()` 前不做能力预检。

## Implements

- [`SearchSourceLike`](/api/rx-plugin-search/interfaces/SearchSourceLike.md)

## Constructors

### Constructor

```ts
new BoardSearchSource(
   rx,
   ctx,
   upstream,
   options?
): BoardSearchSource;
```

Defined in: [rx-plugin-board/src/search/board-search-source.ts:80](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/search/board-search-source.ts#L80)

#### Parameters

| Parameter  | Type                                                                                      |
| ---------- | ----------------------------------------------------------------------------------------- |
| `rx`       | [`AiaoRx`](/api/rx/classes/AiaoRx.md)                                                     |
| `ctx`      | () => [`BoardHostContext`](/api/rx-plugin-board/interfaces/BoardHostContext.md)           |
| `upstream` | [`BoardSearchUpstream`](/api/rx-plugin-board/interfaces/BoardSearchUpstream.md)           |
| `options?` | [`BoardSearchSourceOptions`](/api/rx-plugin-board/interfaces/BoardSearchSourceOptions.md) |

#### Returns

`BoardSearchSource`

## Methods

### search() \{#search\}

```ts
search(query): SearchHandle;
```

Defined in: [rx-plugin-board/src/search/board-search-source.ts:87](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/search/board-search-source.ts#L87)

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `query`   | `string` |

#### Returns

[`SearchHandle`](/api/rx-plugin-board/interfaces/SearchHandle.md)

#### Implementation of

[`SearchSourceLike`](/api/rx-plugin-search/interfaces/SearchSourceLike.md).[`search`](/api/rx-plugin-search/interfaces/SearchSourceLike.md#search)
