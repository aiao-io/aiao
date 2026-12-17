# DeleteHandler

Defined in: [rx-adapter-http/src/http.interface.ts:204](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L204)

`delete` 的协议 mapping。

## Remarks

没有 `parse`：core 的 duck 返回 `Observable<void>`，响应体无处可去。

## Methods

### request() \{#request\}

```ts
request(ctx): HttpRequestSpec;
```

Defined in: [rx-adapter-http/src/http.interface.ts:205](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L205)

#### Parameters

| Parameter | Type                                                                |
| --------- | ------------------------------------------------------------------- |
| `ctx`     | [`DeleteContext`](/api/rx-adapter-http/interfaces/DeleteContext.md) |

#### Returns

[`HttpRequestSpec`](/api/rx-adapter-http/interfaces/HttpRequestSpec.md)
