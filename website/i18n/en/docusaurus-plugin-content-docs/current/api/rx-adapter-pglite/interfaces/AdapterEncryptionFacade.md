# AdapterEncryptionFacade

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:162](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L162)

暴露在 `adapter.encryption` 上的开发者门面，内部转发给 `Keyring`。
如果数据库中没有实体声明加密列，所有方法都会抛
`EncryptedConfigurationError(code: 'no_encrypted_columns')`。

## Properties

### isLocked \{#islocked\}

```ts
readonly isLocked: boolean;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:165](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L165)

---

### lockChange$ \{#lockchange\}

```ts
readonly lockChange$: Observable<boolean>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:166](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L166)

## Methods

### lock() \{#lock\}

```ts
lock(): void;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:164](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L164)

#### Returns

`void`

---

### unlock() \{#unlock\}

```ts
unlock(opts): Promise<void>;
```

Defined in: [rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts:163](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/AiaoRxAdapterPGlite.ts#L163)

#### Parameters

| Parameter | Type                                                                       |
| --------- | -------------------------------------------------------------------------- |
| `opts`    | [`UnlockOptions`](/api/rx-adapter-encrypted/type-aliases/UnlockOptions.md) |

#### Returns

`Promise`&lt;`void`&gt;
