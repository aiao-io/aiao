# SqliteCoreKeyringStorage

Defined in: [rx-adapter-sqlite-core/src/keyring/sqlite-core-keyring-storage.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/keyring/sqlite-core-keyring-storage.ts#L48)

把密钥环单例行持久化到适配器自带的 SQLite 数据库。
wa-sqlite 与 sqliteai 两个继承类都会用到。

## Implements

- [`KeyringStorageBinding`](/api/rx-adapter-encrypted/interfaces/KeyringStorageBinding.md)

## Constructors

### Constructor

```ts
new SqliteCoreKeyringStorage(adapter): SqliteCoreKeyringStorage;
```

Defined in: [rx-adapter-sqlite-core/src/keyring/sqlite-core-keyring-storage.ts:51](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/keyring/sqlite-core-keyring-storage.ts#L51)

#### Parameters

| Parameter | Type                                                                                        |
| --------- | ------------------------------------------------------------------------------------------- |
| `adapter` | [`AiaoRxAdapterSqliteBase`](/api/rx-adapter-sqlite-core/classes/AiaoRxAdapterSqliteBase.md) |

#### Returns

`SqliteCoreKeyringStorage`

## Methods

### readSingleton() \{#readsingleton\}

```ts
readSingleton(): Promise<
  | KeyringRow
  | null>;
```

Defined in: [rx-adapter-sqlite-core/src/keyring/sqlite-core-keyring-storage.ts:53](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/keyring/sqlite-core-keyring-storage.ts#L53)

返回单例行；keyring 表为空时返回 `null`。

#### Returns

`Promise`&lt;
\| [`KeyringRow`](/api/rx-adapter-encrypted/interfaces/KeyringRow.md)
\| `null`&gt;

#### Implementation of

[`KeyringStorageBinding`](/api/rx-adapter-encrypted/interfaces/KeyringStorageBinding.md).[`readSingleton`](/api/rx-adapter-encrypted/interfaces/KeyringStorageBinding.md#readsingleton)

---

### writeSingleton() \{#writesingleton\}

```ts
writeSingleton(row): Promise<void>;
```

Defined in: [rx-adapter-sqlite-core/src/keyring/sqlite-core-keyring-storage.ts:70](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/keyring/sqlite-core-keyring-storage.ts#L70)

插入单例行。如果行已存在，实现必须抛
`EncryptedConfigurationError(code: 'keyring_singleton_conflict')`
（使用 `INSERT OR FAIL` / `INSERT … ON CONFLICT DO NOTHING` + 校验）。

#### Parameters

| Parameter | Type                                                               |
| --------- | ------------------------------------------------------------------ |
| `row`     | [`KeyringRow`](/api/rx-adapter-encrypted/interfaces/KeyringRow.md) |

#### Returns

`Promise`&lt;`void`&gt;

#### Implementation of

[`KeyringStorageBinding`](/api/rx-adapter-encrypted/interfaces/KeyringStorageBinding.md).[`writeSingleton`](/api/rx-adapter-encrypted/interfaces/KeyringStorageBinding.md#writesingleton)
