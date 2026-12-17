# aiaoRxPluginSearch

```ts
const aiaoRxPluginSearch: Plugin<SearchPluginOptions>;
```

Defined in: [rx-plugin-search/src/plugin.ts:904](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/plugin.ts#L904)

插件工厂；与 `aiaoRxPluginTrigger` 等同形态。

## Example

```ts
db.use(aiaoRxPluginSearch, { debounce: 200 });
await db.connect('sqlite-wasm');
await db.searchPlugin.ready;
const handle = db.search('foo bar');
```
