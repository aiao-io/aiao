# P2PManifestRepository

Defined in: [rx-plugin-p2p/src/discovery.ts:65](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/discovery.ts#L65)

供同步层适配的清单仓库接口。

## Properties

### findHolders \{#findholders\}

```ts
readonly findHolders: (contentHash) =>
  | readonly P2PManifestRecord[]
  | Promise<readonly P2PManifestRecord[]>;
```

Defined in: [rx-plugin-p2p/src/discovery.ts:71](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/discovery.ts#L71)

某内容的全部持有声明。

#### Parameters

| Parameter     | Type     |
| ------------- | -------- |
| `contentHash` | `string` |

#### Returns

\| readonly [`P2PManifestRecord`](/api/rx-plugin-p2p/interfaces/P2PManifestRecord.md)[]
\| `Promise`&lt;readonly [`P2PManifestRecord`](/api/rx-plugin-p2p/interfaces/P2PManifestRecord.md)[]&gt;

---

### revoke \{#revoke\}

```ts
readonly revoke: (contentHash, holderId, revokedAt?) => void | Promise<void>;
```

Defined in: [rx-plugin-p2p/src/discovery.ts:69](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/discovery.ts#L69)

撤回一条持有声明；`revokedAt` 为持有方时钟上的撤回时刻。

#### Parameters

| Parameter     | Type     |
| ------------- | -------- |
| `contentHash` | `string` |
| `holderId`    | `string` |
| `revokedAt?`  | `number` |

#### Returns

`void` \| `Promise`&lt;`void`&gt;

---

### upsert \{#upsert\}

```ts
readonly upsert: (record) => void | Promise<void>;
```

Defined in: [rx-plugin-p2p/src/discovery.ts:67](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/discovery.ts#L67)

写入一条持有声明。

#### Parameters

| Parameter | Type                                                                      |
| --------- | ------------------------------------------------------------------------- |
| `record`  | [`P2PManifestRecord`](/api/rx-plugin-p2p/interfaces/P2PManifestRecord.md) |

#### Returns

`void` \| `Promise`&lt;`void`&gt;
