# PreferencesStoreOptions

Defined in: [rx-admin/src/preferences/store.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/store.ts#L44)

[PreferencesStore](/api/rx-admin/classes/PreferencesStore.md) 的构造选项。

## Properties

### constraints? \{#constraints\}

```ts
readonly constraints?: Readonly<Record<string, PreferenceConstraint>>;
```

Defined in: [rx-admin/src/preferences/store.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/store.ts#L52)

叶子取值约束，通常由 `deriveConstraints` 派生。

---

### debounceMs? \{#debouncems\}

```ts
readonly debounceMs?: number;
```

Defined in: [rx-admin/src/preferences/store.ts:60](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/store.ts#L60)

持久化防抖毫秒数，缺省 150。

---

### defaults? \{#defaults\}

```ts
readonly defaults?: AdminPreferences;
```

Defined in: [rx-admin/src/preferences/store.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/store.ts#L50)

应用级默认树，缺省 [defaultPreferences](/api/rx-admin/variables/defaultPreferences.md)。

---

### extensions? \{#extensions\}

```ts
readonly extensions?: readonly PreferenceExtension[];
```

Defined in: [rx-admin/src/preferences/store.ts:56](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/store.ts#L56)

业务扩展偏好，默认值并入默认树。

---

### host? \{#host\}

```ts
readonly host?: PreferencesHost;
```

Defined in: [rx-admin/src/preferences/store.ts:62](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/store.ts#L62)

宿主事件源：跨标签同步与页面隐藏时落盘；缺省不监听。

---

### migrateLegacy? \{#migratelegacy\}

```ts
readonly migrateLegacy?: (storage) =>
  | DeepPartial<AdminPreferences>
  | null;
```

Defined in: [rx-admin/src/preferences/store.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/store.ts#L58)

首次使用（存储为空）时读取旧版本键，返回要并入的偏好补丁。

#### Parameters

| Parameter | Type                                                     |
| --------- | -------------------------------------------------------- |
| `storage` | [`StorageLike`](/api/rx-admin/interfaces/StorageLike.md) |

#### Returns

\| [`DeepPartial`](/api/rx-admin/type-aliases/DeepPartial.md)&lt;[`AdminPreferences`](/api/rx-admin/interfaces/AdminPreferences.md)&gt;
\| `null`

---

### pinnedWidgets? \{#pinnedwidgets\}

```ts
readonly pinnedWidgets?: readonly string[];
```

Defined in: [rx-admin/src/preferences/store.ts:54](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/store.ts#L54)

不可隐藏的顶栏部件，缺省只有设置入口；登记了自定义部件时传 `WidgetCatalog.pinned`。

---

### storage \{#storage\}

```ts
readonly storage: StorageLike;
```

Defined in: [rx-admin/src/preferences/store.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/store.ts#L46)

持久化介质。

---

### storageKey? \{#storagekey\}

```ts
readonly storageKey?: string;
```

Defined in: [rx-admin/src/preferences/store.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/store.ts#L48)

存储键，缺省 [PREFERENCES\_STORAGE\_KEY](/api/rx-admin/variables/PREFERENCES_STORAGE_KEY.md)。
