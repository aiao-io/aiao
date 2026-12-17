# EncryptionContext

Defined in: [rx-adapter-pglite/src/pglite.utils.ts:62](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.utils.ts#L62)

加密上下文，贯穿所有可能接触加密列的 PGlite 辅助函数。
当数据库没有加密列时 keyring 为 `null`，辅助函数走明文分支。
与 sqlite-core 的 `EncryptionContext` 结构保持一致。

## Properties

### envelopePassthrough? \{#envelopepassthrough\}

```ts
envelopePassthrough?: boolean;
```

Defined in: [rx-adapter-pglite/src/pglite.utils.ts:70](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.utils.ts#L70)

加密列的值已是信封：原样写下、不加密，遇到不是信封的值直接抛（只读检出位建快照，US-313）。
打开时不碰密钥环。

---

### keyring \{#keyring\}

```ts
keyring: Keyring | null;
```

Defined in: [rx-adapter-pglite/src/pglite.utils.ts:63](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.utils.ts#L63)

---

### namespace \{#namespace\}

```ts
namespace: string;
```

Defined in: [rx-adapter-pglite/src/pglite.utils.ts:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.utils.ts#L64)

---

### resolveEntityMetadata? \{#resolveentitymetadata\}

```ts
resolveEntityMetadata?: (entity, namespace) =>
  | Readonly<EntityMetadataType>
  | undefined;
```

Defined in: [rx-adapter-pglite/src/pglite.utils.ts:65](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.utils.ts#L65)

#### Parameters

| Parameter   | Type     |
| ----------- | -------- |
| `entity`    | `string` |
| `namespace` | `string` |

#### Returns

\| `Readonly`&lt;[`EntityMetadataType`](/api/rx/interfaces/EntityMetadataType.md)&gt;
\| `undefined`
