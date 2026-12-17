# KeyringStorageBinding

Defined in: [rx-adapter-encrypted/src/keyring-storage.ts:24](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-encrypted/src/keyring-storage.ts#L24)

由各 adapter（sqlite-core、pglite …）实现，用于读写 keyring 单例行。

## Methods

### readSingleton() \{#readsingleton\}

```ts
readSingleton(): Promise<KeyringRow | null>;
```

Defined in: [rx-adapter-encrypted/src/keyring-storage.ts:26](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-encrypted/src/keyring-storage.ts#L26)

返回单例行；keyring 表为空时返回 `null`。

#### Returns

`Promise`&lt;[`KeyringRow`](/api/rx-adapter-encrypted/interfaces/KeyringRow.md) \| `null`&gt;

---

### writeSingleton() \{#writesingleton\}

```ts
writeSingleton(row): Promise<void>;
```

Defined in: [rx-adapter-encrypted/src/keyring-storage.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-encrypted/src/keyring-storage.ts#L33)

插入单例行。如果行已存在，实现必须抛
`EncryptedConfigurationError(code: 'keyring_singleton_conflict')`
（使用 `INSERT OR FAIL` / `INSERT … ON CONFLICT DO NOTHING` + 校验）。

#### Parameters

| Parameter | Type                                                               |
| --------- | ------------------------------------------------------------------ |
| `row`     | [`KeyringRow`](/api/rx-adapter-encrypted/interfaces/KeyringRow.md) |

#### Returns

`Promise`&lt;`void`&gt;
