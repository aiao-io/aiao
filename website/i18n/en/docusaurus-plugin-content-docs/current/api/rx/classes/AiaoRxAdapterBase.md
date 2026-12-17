# AiaoRxAdapterBase

Defined in: [rx/src/rx-adapter.ts:379](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L379)

数据库适配器基类

## Extended by

- [`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md)
- [`AiaoRxAdapterRemoteBase`](/api/rx/classes/AiaoRxAdapterRemoteBase.md)

## Constructors

### Constructor

```ts
new AiaoRxAdapterBase(rx): AiaoRxAdapterBase;
```

Defined in: [rx/src/rx-adapter.ts:383](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L383)

#### Parameters

| Parameter | Type                                  |
| --------- | ------------------------------------- |
| `rx`      | [`AiaoRx`](/api/rx/classes/AiaoRx.md) |

#### Returns

`AiaoRxAdapterBase`

## Properties

### repository\_cache \{#repository_cache\}

```ts
protected readonly repository_cache: Map<EntityType, RepositoryInstance<EntityType>>;
```

Defined in: [rx/src/rx-adapter.ts:381](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L381)

---

### repository\_map \{#repository_map\}

```ts
protected readonly repository_map: Map<string, AdapterRepositoryConstructor<AiaoRxAdapterBase, RepositoryInstance<EntityType>>>;
```

Defined in: [rx/src/rx-adapter.ts:380](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L380)

---

### rx \{#rx\}

```ts
readonly rx: AiaoRx;
```

Defined in: [rx/src/rx-adapter.ts:383](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L383)

## Methods

### getRepository() \{#getrepository\}

```ts
abstract getRepository<T, RT>(EntityType): RT;
```

Defined in: [rx/src/rx-adapter.ts:385](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L385)

#### Type Parameters

| Type Parameter                                                                                              | Default type                                                  |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md)              | -                                                             |
| <a id="type-parameter-rt"></a> `RT` _extends_ [`IRepository`](/api/rx/interfaces/IRepository.md)&lt;`T`&gt; | [`IRepository`](/api/rx/interfaces/IRepository.md)&lt;`T`&gt; |

#### Parameters

| Parameter    | Type |
| ------------ | ---- |
| `EntityType` | `T`  |

#### Returns

`RT`

---

### repository() \{#repository\}

```ts
protected repository<RT>(repositoryName, RepositoryClass): void;
```

Defined in: [rx/src/rx-adapter.ts:387](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L387)

#### Type Parameters

| Type Parameter                                                                                                                                                             |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| <a id="type-parameter-rt-1"></a> `RT` _extends_ [`RepositoryInstance`](/api/rx/interfaces/RepositoryInstance.md)&lt;[`EntityType`](/api/rx/type-aliases/EntityType.md)&gt; |

#### Parameters

| Parameter         | Type                                                                                                                    |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `repositoryName`  | `string`                                                                                                                |
| `RepositoryClass` | [`AdapterRepositoryConstructor`](/api/rx/type-aliases/AdapterRepositoryConstructor.md)&lt;`AiaoRxAdapterBase`, `RT`&gt; |

#### Returns

`void`
