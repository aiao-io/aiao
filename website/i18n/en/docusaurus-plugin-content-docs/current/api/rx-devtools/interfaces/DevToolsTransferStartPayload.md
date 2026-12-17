# DevToolsTransferStartPayload

Defined in: [rx-devtools/src/v2/wire.ts:154](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/wire.ts#L154)

`TRANSFER_START` 载荷。

## Properties

### requestId \{#requestid\}

```ts
readonly requestId: string;
```

Defined in: [rx-devtools/src/v2/wire.ts:157](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/wire.ts#L157)

发起本次传输的请求；用于把 transfer 的终态归因到某条 REQUEST。

---

### totalBytes \{#totalbytes\}

```ts
readonly totalBytes: number;
```

Defined in: [rx-devtools/src/v2/wire.ts:159](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/wire.ts#L159)

声明的解码后总字节数；是否超限由协商出的三方最小值判定，不在 wire 层。

---

### transferId \{#transferid\}

```ts
readonly transferId: string;
```

Defined in: [rx-devtools/src/v2/wire.ts:155](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/wire.ts#L155)
