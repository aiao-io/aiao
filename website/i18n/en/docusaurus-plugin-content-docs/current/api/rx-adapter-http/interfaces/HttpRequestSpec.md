# HttpRequestSpec

Defined in: [rx-adapter-http/src/http.interface.ts:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L31)

handler 产出、**适配器执行**的请求描述。

## Remarks

auth header 由适配器叠加，不在这里写。

## Properties

### body? \{#body\}

```ts
body?: unknown;
```

Defined in: [rx-adapter-http/src/http.interface.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L36)

适配器负责 JSON 序列化

---

### headers? \{#headers\}

```ts
headers?: Record<string, string>;
```

Defined in: [rx-adapter-http/src/http.interface.ts:45](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L45)

附加 header；与 auth hook 冲突时 **auth hook 优先**。

#### Remarks

开了 [HttpAdapterOptions.conditionalRequests](/api/rx-adapter-http/interfaces/HttpAdapterOptions.md#conditionalrequests) 时，这一组**参与请求指纹**：
在同一条 URL 上按租户 / 语言分投影是安全的，两个投影各占各的缓存条目。
三组 header 里只有它进指纹，另外两组的取舍见 `conditionalRequests`。

---

### method \{#method\}

```ts
method: HttpMethod;
```

Defined in: [rx-adapter-http/src/http.interface.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L34)

---

### url \{#url\}

```ts
url: string;
```

Defined in: [rx-adapter-http/src/http.interface.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L33)

绝对 URL，或相对于 `baseUrl` 的路径
