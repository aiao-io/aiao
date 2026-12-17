# VersionHandler

Defined in: [rx-adapter-http/src/http.interface.ts:209](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L209)

`version()` 的协议 mapping。

## Methods

### parse() \{#parse\}

```ts
parse(body): string;
```

Defined in: [rx-adapter-http/src/http.interface.ts:212](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L212)

解析出**远端服务端版本**，与 sqlite / pglite / supabase 三家口径一致

#### Parameters

| Parameter | Type      |
| --------- | --------- |
| `body`    | `unknown` |

#### Returns

`string`

---

### request() \{#request\}

```ts
request(): HttpRequestSpec;
```

Defined in: [rx-adapter-http/src/http.interface.ts:210](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L210)

#### Returns

[`HttpRequestSpec`](/api/rx-adapter-http/interfaces/HttpRequestSpec.md)
