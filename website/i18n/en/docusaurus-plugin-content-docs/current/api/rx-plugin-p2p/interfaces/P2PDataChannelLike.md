# P2PDataChannelLike

Defined in: [rx-plugin-p2p/src/session/webrtc-transport.ts:11](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/webrtc-transport.ts#L11)

浏览器 `RTCDataChannel` 的最小接口。

## Properties

### binaryType \{#binarytype\}

```ts
binaryType: string;
```

Defined in: [rx-plugin-p2p/src/session/webrtc-transport.ts:15](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/webrtc-transport.ts#L15)

适配器会设为 `arraybuffer`。

---

### bufferedAmount \{#bufferedamount\}

```ts
readonly bufferedAmount: number;
```

Defined in: [rx-plugin-p2p/src/session/webrtc-transport.ts:17](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/webrtc-transport.ts#L17)

已排队但尚未发出的字节数。

---

### bufferedAmountLowThreshold \{#bufferedamountlowthreshold\}

```ts
bufferedAmountLowThreshold: number;
```

Defined in: [rx-plugin-p2p/src/session/webrtc-transport.ts:19](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/webrtc-transport.ts#L19)

`bufferedamountlow` 事件的触发阈值，适配器会设置它。

---

### readyState \{#readystate\}

```ts
readonly readyState: string;
```

Defined in: [rx-plugin-p2p/src/session/webrtc-transport.ts:13](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/webrtc-transport.ts#L13)

通道状态：`connecting` / `open` / `closing` / `closed`。

## Methods

### addEventListener() \{#addeventlistener\}

```ts
addEventListener(type, listener): void;
```

Defined in: [rx-plugin-p2p/src/session/webrtc-transport.ts:25](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/webrtc-transport.ts#L25)

订阅通道事件。

#### Parameters

| Parameter  | Type                                                                            |
| ---------- | ------------------------------------------------------------------------------- |
| `type`     | [`P2PDataChannelEvent`](/api/rx-plugin-p2p/type-aliases/P2PDataChannelEvent.md) |
| `listener` | (`event`) => `void`                                                             |

#### Returns

`void`

---

### close() \{#close\}

```ts
close(): void;
```

Defined in: [rx-plugin-p2p/src/session/webrtc-transport.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/webrtc-transport.ts#L23)

关闭通道。

#### Returns

`void`

---

### removeEventListener() \{#removeeventlistener\}

```ts
removeEventListener(type, listener): void;
```

Defined in: [rx-plugin-p2p/src/session/webrtc-transport.ts:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/webrtc-transport.ts#L27)

退订通道事件。

#### Parameters

| Parameter  | Type                                                                            |
| ---------- | ------------------------------------------------------------------------------- |
| `type`     | [`P2PDataChannelEvent`](/api/rx-plugin-p2p/type-aliases/P2PDataChannelEvent.md) |
| `listener` | (`event`) => `void`                                                             |

#### Returns

`void`

---

### send() \{#send\}

```ts
send(data): void;
```

Defined in: [rx-plugin-p2p/src/session/webrtc-transport.ts:21](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/webrtc-transport.ts#L21)

发送一条二进制消息。

#### Parameters

| Parameter | Type                                                        |
| --------- | ----------------------------------------------------------- |
| `data`    | `ArrayBuffer` \| `ArrayBufferView`&lt;`ArrayBufferLike`&gt; |

#### Returns

`void`
