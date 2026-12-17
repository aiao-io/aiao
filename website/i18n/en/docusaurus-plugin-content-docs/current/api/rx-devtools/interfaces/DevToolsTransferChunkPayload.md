# DevToolsTransferChunkPayload

Defined in: [rx-devtools/src/v2/wire.ts:163](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/wire.ts#L163)

`TRANSFER_CHUNK` 载荷。

## Properties

### chunkIndex \{#chunkindex\}

```ts
readonly chunkIndex: number;
```

Defined in: [rx-devtools/src/v2/wire.ts:165](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/wire.ts#L165)

---

### dataBase64 \{#database64\}

```ts
readonly dataBase64: string;
```

Defined in: [rx-devtools/src/v2/wire.ts:168](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/wire.ts#L168)

RFC 4648 标准字母表 + 规范填充；**规范性由 transfer 状态机判定**，见下方说明。

---

### offset \{#offset\}

```ts
readonly offset: number;
```

Defined in: [rx-devtools/src/v2/wire.ts:166](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/wire.ts#L166)

---

### transferId \{#transferid\}

```ts
readonly transferId: string;
```

Defined in: [rx-devtools/src/v2/wire.ts:164](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/wire.ts#L164)
