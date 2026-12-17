# PreferencesStore

Defined in: [rx-admin/src/preferences/store.ts:84](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/store.ts#L84)

偏好状态树：深合并更新、按约束清洗、防抖持久化差异、跨标签同步。

## Remarks

存储里只有相对默认值的差异，因此后续版本调整默认值时未改动过的用户自动跟随。
所有写入（界面、导入、其他标签）都经过同一套清洗，状态树始终合法。

## Implements

- [`ReadableStore`](/api/rx-admin/interfaces/ReadableStore.md)&lt;[`AdminPreferences`](/api/rx-admin/interfaces/AdminPreferences.md)&gt;

## Constructors

### Constructor

```ts
new PreferencesStore(options): PreferencesStore;
```

Defined in: [rx-admin/src/preferences/store.ts:116](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/store.ts#L116)

创建偏好存储并同步加载已保存的偏好。

#### Parameters

| Parameter | Type                                                                             | Description                |
| --------- | -------------------------------------------------------------------------------- | -------------------------- |
| `options` | [`PreferencesStoreOptions`](/api/rx-admin/interfaces/PreferencesStoreOptions.md) | 存储、默认值、约束与扩展。 |

#### Returns

`PreferencesStore`

#### Throws

扩展声明非法或键重复时抛错。

## Properties

### defaults \{#defaults\}

```ts
readonly defaults: AdminPreferences;
```

Defined in: [rx-admin/src/preferences/store.ts:97](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/store.ts#L97)

生效的默认树（应用默认值 + 扩展默认值）。

---

### hasDiff \{#hasdiff\}

```ts
readonly hasDiff: ReadableStore<boolean>;
```

Defined in: [rx-admin/src/preferences/store.ts:99](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/store.ts#L99)

是否存在相对默认值的改动，驱动「重置」红点。

## Accessors

### changes$ \{#changes\}

#### Get Signature

```ts
get changes$(): Observable<AdminPreferences>;
```

Defined in: [rx-admin/src/preferences/store.ts:107](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/store.ts#L107)

回放当前偏好并推送后续变更。

##### Returns

`Observable`&lt;[`AdminPreferences`](/api/rx-admin/interfaces/AdminPreferences.md)&gt;

回放当前值并推送后续变更的可观察对象。

#### Implementation of

[`ReadableStore`](/api/rx-admin/interfaces/ReadableStore.md).[`changes$`](/api/rx-admin/interfaces/ReadableStore.md#changes)

---

### value \{#value\}

#### Get Signature

```ts
get value(): AdminPreferences;
```

Defined in: [rx-admin/src/preferences/store.ts:102](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/store.ts#L102)

当前偏好的同步快照。

##### Returns

[`AdminPreferences`](/api/rx-admin/interfaces/AdminPreferences.md)

当前值的同步快照。

#### Implementation of

[`ReadableStore`](/api/rx-admin/interfaces/ReadableStore.md).[`value`](/api/rx-admin/interfaces/ReadableStore.md#value)

## Methods

### destroy() \{#destroy\}

```ts
destroy(): void;
```

Defined in: [rx-admin/src/preferences/store.ts:211](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/store.ts#L211)

落盘并移除宿主监听。

#### Returns

`void`

---

### diff() \{#diff\}

```ts
diff():
  | DeepPartial<AdminPreferences>
  | null;
```

Defined in: [rx-admin/src/preferences/store.ts:174](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/store.ts#L174)

相对默认值的差异。

#### Returns

\| [`DeepPartial`](/api/rx-admin/type-aliases/DeepPartial.md)&lt;[`AdminPreferences`](/api/rx-admin/interfaces/AdminPreferences.md)&gt;
\| `null`

差异；无差异返回 `null`。

---

### exportJson() \{#exportjson\}

```ts
exportJson(): string;
```

Defined in: [rx-admin/src/preferences/store.ts:182](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/store.ts#L182)

导出可复制 / 分享的偏好配置。

#### Returns

`string`

相对默认值的差异 JSON，无差异为 `{}`。

---

### flush() \{#flush\}

```ts
flush(): void;
```

Defined in: [rx-admin/src/preferences/store.ts:200](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/store.ts#L200)

立即把待定的写入落盘；本实例没有未保存的改动时什么都不写（不会用旧状态覆盖其他标签刚写入的值）。

#### Returns

`void`

---

### importJson() \{#importjson\}

```ts
importJson(json): ImportResult;
```

Defined in: [rx-admin/src/preferences/store.ts:191](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/store.ts#L191)

导入偏好配置：以导出内容整体替换当前偏好（相对默认值），非法取值经清洗回到默认。

#### Parameters

| Parameter | Type     | Description                            |
| --------- | -------- | -------------------------------------- |
| `json`    | `string` | [exportJson](#exportjson) 产出的文本。 |

#### Returns

[`ImportResult`](/api/rx-admin/type-aliases/ImportResult.md)

成功，或失败原因；失败时当前偏好保持不变。

---

### reset() \{#reset\}

```ts
reset(): void;
```

Defined in: [rx-admin/src/preferences/store.ts:166](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/store.ts#L166)

回到默认树并清除已保存的差异。

#### Returns

`void`

---

### setPath() \{#setpath\}

```ts
setPath(path, value): void;
```

Defined in: [rx-admin/src/preferences/store.ts:161](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/store.ts#L161)

按点分路径写入单个值。

#### Parameters

| Parameter | Type      | Description                         |
| --------- | --------- | ----------------------------------- |
| `path`    | `string`  | 偏好路径，如 `theme.colorPrimary`。 |
| `value`   | `unknown` | 新值。                              |

#### Returns

`void`

---

### subscribe() \{#subscribe\}

```ts
subscribe(listener): () => void;
```

Defined in: [rx-admin/src/preferences/store.ts:144](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/store.ts#L144)

订阅后续变更。

#### Parameters

| Parameter  | Type                | Description |
| ---------- | ------------------- | ----------- |
| `listener` | (`value`) => `void` | 变更回调。  |

#### Returns

退订函数。

() => `void`

#### Implementation of

[`ReadableStore`](/api/rx-admin/interfaces/ReadableStore.md).[`subscribe`](/api/rx-admin/interfaces/ReadableStore.md#subscribe)

---

### update() \{#update\}

```ts
update(patch): void;
```

Defined in: [rx-admin/src/preferences/store.ts:152](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/store.ts#L152)

深合并补丁，清洗后提交并防抖持久化。

#### Parameters

| Parameter | Type                                                                                                                                 | Description              |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------ |
| `patch`   | [`DeepPartial`](/api/rx-admin/type-aliases/DeepPartial.md)&lt;[`AdminPreferences`](/api/rx-admin/interfaces/AdminPreferences.md)&gt; | 偏好补丁，数组整体替换。 |

#### Returns

`void`
