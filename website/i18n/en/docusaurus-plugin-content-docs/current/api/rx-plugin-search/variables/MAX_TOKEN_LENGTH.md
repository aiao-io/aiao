# MAX_TOKEN_LENGTH

```ts
const MAX_TOKEN_LENGTH: 256 = 256;
```

Defined in: [rx-plugin-search/src/core/query-compiler.ts:25](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-search/src/core/query-compiler.ts#L25)

单个 token 最大 UTF-16 code unit 数，避免超长 phrase 压垮 FTS tokenizer。
