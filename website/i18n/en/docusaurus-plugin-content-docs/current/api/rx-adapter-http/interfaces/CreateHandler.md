# CreateHandler

Defined in: [rx-adapter-http/src/http.interface.ts:176](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L176)

`create` 的协议 mapping。

## Methods

### parse() \{#parse\}

```ts
parse(body, ctx): unknown;
```

Defined in: [rx-adapter-http/src/http.interface.ts:188](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L188)

解析响应体为**写入后**的完整实体（远端可能补了 id / updatedAt）。

#### Parameters

| Parameter | Type                                                                |
| --------- | ------------------------------------------------------------------- |
| `body`    | `unknown`                                                           |
| `ctx`     | [`CreateContext`](/api/rx-adapter-http/interfaces/CreateContext.md) |

#### Returns

`unknown`

#### Remarks

必须解析远端回执、**不能回显入参**：回执才是落库后的那份，回显会让本地留下一条
远端从不存在的行。时间戳一律由远端定型；id 则可能是客户端给的那个——离线新建的行
带着本地 id 入队，远端采纳它，本地那份才对得上远端。

回执带 `updatedAt` 时须是带时区的 ISO 8601，适配器归一后才交给 core（与 metadata 同口径）。

---

### request() \{#request\}

```ts
request(ctx): HttpRequestSpec;
```

Defined in: [rx-adapter-http/src/http.interface.ts:177](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L177)

#### Parameters

| Parameter | Type                                                                |
| --------- | ------------------------------------------------------------------- |
| `ctx`     | [`CreateContext`](/api/rx-adapter-http/interfaces/CreateContext.md) |

#### Returns

[`HttpRequestSpec`](/api/rx-adapter-http/interfaces/HttpRequestSpec.md)
