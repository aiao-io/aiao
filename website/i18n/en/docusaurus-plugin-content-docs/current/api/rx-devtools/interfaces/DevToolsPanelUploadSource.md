# DevToolsPanelUploadSource

Defined in: [rx-devtools/src/v2/panel-endpoint.ts:77](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/panel-endpoint.ts#L77)

上传的字节来源。

## Properties

### totalBytes \{#totalbytes\}

```ts
readonly totalBytes: number;
```

Defined in: [rx-devtools/src/v2/panel-endpoint.ts:79](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/panel-endpoint.ts#L79)

总字节数；用于 `TRANSFER_START` 的 `totalBytes` 与限额预检。

## Methods

### read() \{#read\}

```ts
read(offset, length): Promise<Uint8Array<ArrayBufferLike>>;
```

Defined in: [rx-devtools/src/v2/panel-endpoint.ts:88](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/panel-endpoint.ts#L88)

读取 `[offset, offset + length)`。

#### Parameters

| Parameter | Type     | Description                        |
| --------- | -------- | ---------------------------------- |
| `offset`  | `number` | 起始偏移，等于此前已发出的字节数。 |
| `length`  | `number` | 需要的字节数，恒 ≤ 256 KiB。       |

#### Returns

`Promise`&lt;`Uint8Array`&lt;`ArrayBufferLike`&gt;&gt;

恰好 `length` 个字节；长度不符视为来源实现错误，本次上传以
`operation_failed` 结束并发出 `TRANSFER_CANCEL`。
