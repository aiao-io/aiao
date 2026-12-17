# EntityInstance

```ts
type EntityInstance = object;
```

Defined in: [rx-model/src/entity-list/types.ts:12](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/types.ts#L12)

AiaoRx 实体实例（用于 CRUD 操作）。

三端组件库（Angular / React / Vue）此前各自内联了同形副本，现收敛到核心包
统一透传：Angular / Vue 经包根 `export *` 链、React 经 entity-list 模块显式再导出。

## Indexable

```ts
[key: string]: unknown
```

## Properties

| Property                      | Modifier   | Type     | Defined in                                    |
| ----------------------------- | ---------- | -------- | --------------------------------------------- |
| <a id="property-id"></a> `id` | `readonly` | `string` | packages/rx-model/src/entity-list/types.ts:14 |

## Methods

### remove() \{#remove\}

```ts
remove(): Promise<void>;
```

Defined in: [rx-model/src/entity-list/types.ts:16](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/types.ts#L16)

#### Returns

`Promise`&lt;`void`&gt;

---

### save() \{#save\}

```ts
save(): Promise<void>;
```

Defined in: [rx-model/src/entity-list/types.ts:15](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-list/types.ts#L15)

#### Returns

`Promise`&lt;`void`&gt;
