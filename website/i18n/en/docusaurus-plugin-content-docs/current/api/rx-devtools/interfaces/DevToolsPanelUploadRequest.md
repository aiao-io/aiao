# DevToolsPanelUploadRequest

Defined in: [rx-devtools/src/v2/panel-endpoint.ts:126](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/panel-endpoint.ts#L126)

一次上传调用的入参。

## Properties

### params \{#params\}

```ts
readonly params: (transferId) => unknown;
```

Defined in: [rx-devtools/src/v2/panel-endpoint.ts:138](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/panel-endpoint.ts#L138)

构造 `files.upload` 请求的 `params`。

#### Parameters

| Parameter    | Type     |
| ------------ | -------- |
| `transferId` | `string` |

#### Returns

`unknown`

#### Remarks

是**函数**而不是对象：connector 侧的 `createChunkSink(transferId)` 只拿得到 transferId，
provider 想把字节落到哪个路径，唯一的机会就是从 upload 请求的 params 里拿到这同一个
transferId。让调用方自己拼，好过本模块往调用方的对象里塞键。

它抛出时 `upload()` 原样 reject——那是调用方的接线错误，不伪装成协议错误；
这次上传的登记与计时器照常拆掉，什么帧都不会发出。

---

### source \{#source\}

```ts
readonly source: DevToolsPanelUploadSource;
```

Defined in: [rx-devtools/src/v2/panel-endpoint.ts:140](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/panel-endpoint.ts#L140)

字节来源。
