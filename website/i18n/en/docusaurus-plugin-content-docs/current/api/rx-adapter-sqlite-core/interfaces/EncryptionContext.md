# EncryptionContext

Defined in: [rx-adapter-sqlite-core/src/sqlite-core.utils.ts:22](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-core.utils.ts#L22)

加密上下文：密钥环、命名空间与实体元数据解析器。

## Properties

### envelopePassthrough? \{#envelopepassthrough\}

```ts
envelopePassthrough?: boolean;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-core.utils.ts:30](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-core.utils.ts#L30)

加密列的值已是信封：原样写下、不加密，遇到不是信封的值直接抛（只读检出位建快照，US-313）。
打开时不碰密钥环。

---

### keyring \{#keyring\}

```ts
keyring: Keyring | null;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-core.utils.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-core.utils.ts#L23)

---

### namespace \{#namespace\}

```ts
namespace: string;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-core.utils.ts:24](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-core.utils.ts#L24)

---

### resolveEntityMetadata? \{#resolveentitymetadata\}

```ts
resolveEntityMetadata?: (entity, namespace) =>
  | Readonly<EntityMetadataType>
  | undefined;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-core.utils.ts:25](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-core.utils.ts#L25)

#### Parameters

| Parameter   | Type     |
| ----------- | -------- |
| `entity`    | `string` |
| `namespace` | `string` |

#### Returns

\| `Readonly`&lt;[`EntityMetadataType`](/api/rx/interfaces/EntityMetadataType.md)&gt;
\| `undefined`
