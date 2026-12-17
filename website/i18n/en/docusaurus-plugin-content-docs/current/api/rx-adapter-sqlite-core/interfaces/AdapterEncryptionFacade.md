# AdapterEncryptionFacade

Defined in: [rx-adapter-sqlite-core/src/sqlite-core.types.ts:107](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-core.types.ts#L107)

暴露在 `adapter.encryption` 上的开发者门面，内部转发给 `Keyring`。
如果数据库中没有实体声明加密列，所有方法都会抛
`EncryptedConfigurationError(code: 'no_encrypted_columns')`。

## Properties

### isLocked \{#islocked\}

```ts
readonly isLocked: boolean;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-core.types.ts:111](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-core.types.ts#L111)

---

### lockChange$ \{#lockchange\}

```ts
readonly lockChange$: Observable<boolean>;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-core.types.ts:112](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-core.types.ts#L112)

## Methods

### isInitialized() \{#isinitialized\}

```ts
isInitialized(): Promise<boolean>;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-core.types.ts:110](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-core.types.ts#L110)

#### Returns

`Promise`&lt;`boolean`&gt;

---

### lock() \{#lock\}

```ts
lock(): void;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-core.types.ts:109](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-core.types.ts#L109)

#### Returns

`void`

---

### unlock() \{#unlock\}

```ts
unlock(opts): Promise<void>;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-core.types.ts:108](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-core.types.ts#L108)

#### Parameters

| Parameter | Type                                                                       |
| --------- | -------------------------------------------------------------------------- |
| `opts`    | [`UnlockOptions`](/api/rx-adapter-encrypted/type-aliases/UnlockOptions.md) |

#### Returns

`Promise`&lt;`void`&gt;
