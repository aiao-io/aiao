# DrawerModelInput

Defined in: [rx-admin/src/preferences/drawer-model.ts:84](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/drawer-model.ts#L84)

[buildDrawerModel](/api/rx-admin/functions/buildDrawerModel.md) 的输入。

## Properties

### items \{#items\}

```ts
readonly items: readonly PreferenceItem[];
```

Defined in: [rx-admin/src/preferences/drawer-model.ts:88](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/drawer-model.ts#L88)

偏好项（内置 + 扩展）。

---

### prefs \{#prefs\}

```ts
readonly prefs: AdminPreferences;
```

Defined in: [rx-admin/src/preferences/drawer-model.ts:86](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/drawer-model.ts#L86)

当前偏好。

---

### sources \{#sources\}

```ts
readonly sources: Readonly<Record<PreferenceOptionSource, readonly PreferenceOption[]>>;
```

Defined in: [rx-admin/src/preferences/drawer-model.ts:92](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/drawer-model.ts#L92)

运行时才能确定的选项来源。

---

### translate \{#translate\}

```ts
readonly translate: (key) => string;
```

Defined in: [rx-admin/src/preferences/drawer-model.ts:90](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/drawer-model.ts#L90)

翻译函数。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `key`     | `string` |

#### Returns

`string`

---

### write \{#write\}

```ts
readonly write: (path, value) => void;
```

Defined in: [rx-admin/src/preferences/drawer-model.ts:94](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/drawer-model.ts#L94)

写入偏好。

#### Parameters

| Parameter | Type      |
| --------- | --------- |
| `path`    | `string`  |
| `value`   | `unknown` |

#### Returns

`void`
