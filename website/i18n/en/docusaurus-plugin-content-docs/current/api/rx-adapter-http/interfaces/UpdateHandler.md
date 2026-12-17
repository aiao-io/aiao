# UpdateHandler

Defined in: [rx-adapter-http/src/http.interface.ts:192](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L192)

`update` 的协议 mapping。

## Methods

### parse() \{#parse\}

```ts
parse(body, ctx): unknown;
```

Defined in: [rx-adapter-http/src/http.interface.ts:195](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L195)

解析写入后的完整实体，回执契约同 [CreateHandler.parse](/api/rx-adapter-http/interfaces/CreateHandler.md#parse)

#### Parameters

| Parameter | Type                                                                |
| --------- | ------------------------------------------------------------------- |
| `body`    | `unknown`                                                           |
| `ctx`     | [`UpdateContext`](/api/rx-adapter-http/interfaces/UpdateContext.md) |

#### Returns

`unknown`

---

### request() \{#request\}

```ts
request(ctx): HttpRequestSpec;
```

Defined in: [rx-adapter-http/src/http.interface.ts:193](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L193)

#### Parameters

| Parameter | Type                                                                |
| --------- | ------------------------------------------------------------------- |
| `ctx`     | [`UpdateContext`](/api/rx-adapter-http/interfaces/UpdateContext.md) |

#### Returns

[`HttpRequestSpec`](/api/rx-adapter-http/interfaces/HttpRequestSpec.md)
