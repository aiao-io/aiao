# SearchQueryLimitKind

```ts
type SearchQueryLimitKind = 'queryLength' | 'tokenCount' | 'tokenLength';
```

Defined in: [rx-plugin-search/src/types.ts:176](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/types.ts#L176)

查询编译预算超限；不会执行 SQL，可通过 error$ 观察并由调用方提示用户缩短输入。
