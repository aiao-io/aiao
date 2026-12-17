# DevToolsPanelEndpoint

Defined in: [rx-devtools/src/v2/panel-endpoint.ts:154](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/panel-endpoint.ts#L154)

panel 数据面客户端。

## Properties

### capability \{#capability\}

```ts
readonly capability: DevToolsCapability | null;
```

Defined in: [rx-devtools/src/v2/panel-endpoint.ts:164](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/panel-endpoint.ts#L164)

connector 声明的档位；未协商成功时为 `null`。

---

### descriptors \{#descriptors\}

```ts
readonly descriptors: readonly DevToolsProviderDescriptor[];
```

Defined in: [rx-devtools/src/v2/panel-endpoint.ts:166](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/panel-endpoint.ts#L166)

connector 声明的 provider descriptor；未协商成功时为空。

---

### downgraded \{#downgraded\}

```ts
readonly downgraded: boolean;
```

Defined in: [rx-devtools/src/v2/panel-endpoint.ts:162](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/panel-endpoint.ts#L162)

已进入 v1 facade 却发现对端会说 v2——提示用户重连以升级。

---

### inflightRequests \{#inflightrequests\}

```ts
readonly inflightRequests: number;
```

Defined in: [rx-devtools/src/v2/panel-endpoint.ts:168](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/panel-endpoint.ts#L168)

在途请求数。

---

### inflightTransfers \{#inflighttransfers\}

```ts
readonly inflightTransfers: number;
```

Defined in: [rx-devtools/src/v2/panel-endpoint.ts:170](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/panel-endpoint.ts#L170)

在途上传数。

---

### rejectedFrames \{#rejectedframes\}

```ts
readonly rejectedFrames: number;
```

Defined in: [rx-devtools/src/v2/panel-endpoint.ts:174](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/panel-endpoint.ts#L174)

被拒帧数（含协商机拒掉的）；「拒绝」是可数的，「沉默」不是。

---

### rejection \{#rejection\}

```ts
readonly rejection: DevToolsErrorPayload | null;
```

Defined in: [rx-devtools/src/v2/panel-endpoint.ts:172](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/panel-endpoint.ts#L172)

对端在协商期回报的错误。

---

### sessionId \{#sessionid\}

```ts
readonly sessionId: string | null;
```

Defined in: [rx-devtools/src/v2/panel-endpoint.ts:158](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/panel-endpoint.ts#L158)

当前 session；未协商或已断开时为 `null`。

---

### sessionOpen \{#sessionopen\}

```ts
readonly sessionOpen: boolean;
```

Defined in: [rx-devtools/src/v2/panel-endpoint.ts:160](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/panel-endpoint.ts#L160)

session 是否仍然开着。

---

### state \{#state\}

```ts
readonly state: DevToolsPanelNegotiationState;
```

Defined in: [rx-devtools/src/v2/panel-endpoint.ts:156](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/panel-endpoint.ts#L156)

协商状态。

## Methods

### clearEventBuffer() \{#cleareventbuffer\}

```ts
clearEventBuffer(): void;
```

Defined in: [rx-devtools/src/v2/panel-endpoint.ts:210](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/panel-endpoint.ts#L210)

请求 connector 清空本 session 的事件缓冲。

#### Returns

`void`

---

### disconnect() \{#disconnect\}

```ts
disconnect(): void;
```

Defined in: [rx-devtools/src/v2/panel-endpoint.ts:214](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/panel-endpoint.ts#L214)

主动断开：发 `DISCONNECT` 并就地结算所有在途工作。

#### Returns

`void`

---

### dispose() \{#dispose\}

```ts
dispose(): void;
```

Defined in: [rx-devtools/src/v2/panel-endpoint.ts:216](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/panel-endpoint.ts#L216)

停止收发并结算所有在途工作。

#### Returns

`void`

---

### download() \{#download\}

```ts
download(request): Promise<DevToolsPanelDownloadResult>;
```

Defined in: [rx-devtools/src/v2/panel-endpoint.ts:201](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/panel-endpoint.ts#L201)

驱动一次 `files.download`。

#### Parameters

| Parameter | Type                                                                                          | Description                 |
| --------- | --------------------------------------------------------------------------------------------- | --------------------------- |
| `request` | [`DevToolsPanelDownloadRequest`](/api/rx-devtools/interfaces/DevToolsPanelDownloadRequest.md) | params 构造器与字节下沉口。 |

#### Returns

`Promise`&lt;[`DevToolsPanelDownloadResult`](/api/rx-devtools/type-aliases/DevToolsPanelDownloadResult.md)&gt;

永不 reject 的结果；三个分支的语义见 [DevToolsPanelDownloadResult](/api/rx-devtools/type-aliases/DevToolsPanelDownloadResult.md)。

---

### onEvent() \{#onevent\}

```ts
onEvent(listener): () => void;
```

Defined in: [rx-devtools/src/v2/panel-endpoint.ts:208](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/panel-endpoint.ts#L208)

订阅 connector 推来的事件。

#### Parameters

| Parameter  | Type                | Description |
| ---------- | ------------------- | ----------- |
| `listener` | (`event`) => `void` | 事件回调。  |

#### Returns

退订函数；幂等。

() => `void`

---

### ping() \{#ping\}

```ts
ping(): void;
```

Defined in: [rx-devtools/src/v2/panel-endpoint.ts:212](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/panel-endpoint.ts#L212)

发送 `PING`。

#### Returns

`void`

---

### receive() \{#receive\}

```ts
receive(frame): void;
```

Defined in: [rx-devtools/src/v2/panel-endpoint.ts:178](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/panel-endpoint.ts#L178)

处理一帧入站消息。

#### Parameters

| Parameter | Type      |
| --------- | --------- |
| `frame`   | `unknown` |

#### Returns

`void`

---

### request() \{#request\}

```ts
request(
   domain,
   operation,
   params
): Promise<DevToolsPanelRequestResult>;
```

Defined in: [rx-devtools/src/v2/panel-endpoint.ts:187](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/panel-endpoint.ts#L187)

发起一次 provider 调用。

#### Parameters

| Parameter   | Type                                      | Description                      |
| ----------- | ----------------------------------------- | -------------------------------- |
| `domain`    | `"database"` \| `"files"` \| `"settings"` | provider 领域。                  |
| `operation` | `string`                                  | 领域内的操作名。                 |
| `params`    | `unknown`                                 | 操作参数，按 provider 契约构造。 |

#### Returns

`Promise`&lt;[`DevToolsPanelRequestResult`](/api/rx-devtools/type-aliases/DevToolsPanelRequestResult.md)&gt;

永不 reject 的结果。

---

### start() \{#start\}

```ts
start(): void;
```

Defined in: [rx-devtools/src/v2/panel-endpoint.ts:176](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/panel-endpoint.ts#L176)

发出首个 `PROTOCOL_HELLO`。

#### Returns

`void`

---

### upload() \{#upload\}

```ts
upload(request): Promise<DevToolsPanelUploadResult>;
```

Defined in: [rx-devtools/src/v2/panel-endpoint.ts:194](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/panel-endpoint.ts#L194)

驱动一次 `files.upload`。

#### Parameters

| Parameter | Type                                                                                      | Description               |
| --------- | ----------------------------------------------------------------------------------------- | ------------------------- |
| `request` | [`DevToolsPanelUploadRequest`](/api/rx-devtools/interfaces/DevToolsPanelUploadRequest.md) | params 构造器与字节来源。 |

#### Returns

`Promise`&lt;[`DevToolsPanelUploadResult`](/api/rx-devtools/type-aliases/DevToolsPanelUploadResult.md)&gt;

永不 reject 的结果；成功语义见 [DevToolsPanelUploadResult](/api/rx-devtools/type-aliases/DevToolsPanelUploadResult.md)。
