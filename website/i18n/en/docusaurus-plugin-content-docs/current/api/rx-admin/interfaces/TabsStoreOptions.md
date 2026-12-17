# TabsStoreOptions

Defined in: [rx-admin/src/tabs/tabs-store.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/tabs/tabs-store.ts#L38)

[TabsStore](/api/rx-admin/classes/TabsStore.md) 的构造选项。

## Properties

### config \{#config\}

```ts
readonly config: ReadableStore<TabsConfig>;
```

Defined in: [rx-admin/src/tabs/tabs-store.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/tabs/tabs-store.ts#L40)

随偏好变化的配置。

---

### keyOf? \{#keyof\}

```ts
readonly keyOf?: (url) => string;
```

Defined in: [rx-admin/src/tabs/tabs-store.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/tabs/tabs-store.ts#L46)

地址到页签键的映射，缺省 [tabKeyOf](/api/rx-admin/functions/tabKeyOf.md)：去掉查询串、哈希与末尾斜杠的路径。映射到同一个键的地址共用一个页签。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `url`     | `string` |

#### Returns

`string`

---

### storageKey? \{#storagekey\}

```ts
readonly storageKey?: string;
```

Defined in: [rx-admin/src/tabs/tabs-store.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/tabs/tabs-store.ts#L44)

存储键，缺省 [TABS\_STORAGE\_KEY](/api/rx-admin/variables/TABS_STORAGE_KEY.md)。

---

### storages \{#storages\}

```ts
readonly storages: object;
```

Defined in: [rx-admin/src/tabs/tabs-store.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/tabs/tabs-store.ts#L42)

两种持久化介质。

#### local

```ts
readonly local: StorageLike;
```

#### session

```ts
readonly session: StorageLike;
```
