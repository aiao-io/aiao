# DrawerRow

Defined in: [rx-admin/src/preferences/drawer-model.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/drawer-model.ts#L42)

抽屉里的一行设置。

## Properties

### control \{#control\}

```ts
readonly control: ResolvedControl;
```

Defined in: [rx-admin/src/preferences/drawer-model.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/drawer-model.ts#L52)

控件。

---

### enabled \{#enabled\}

```ts
readonly enabled: boolean;
```

Defined in: [rx-admin/src/preferences/drawer-model.ts:56](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/drawer-model.ts#L56)

是否可操作。

---

### hint? \{#hint\}

```ts
readonly hint?: string;
```

Defined in: [rx-admin/src/preferences/drawer-model.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/drawer-model.ts#L50)

说明。

---

### id \{#id\}

```ts
readonly id: string;
```

Defined in: [rx-admin/src/preferences/drawer-model.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/drawer-model.ts#L44)

偏好项标识。

---

### label \{#label\}

```ts
readonly label: string;
```

Defined in: [rx-admin/src/preferences/drawer-model.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/drawer-model.ts#L48)

标题。

---

### labelHidden \{#labelhidden\}

```ts
readonly labelHidden: boolean;
```

Defined in: [rx-admin/src/preferences/drawer-model.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/drawer-model.ts#L58)

标题与所在分组标题重复（分组只有这一行）时为 `true`：视觉上隐藏标题，仍保留给辅助技术。

---

### path \{#path\}

```ts
readonly path: string;
```

Defined in: [rx-admin/src/preferences/drawer-model.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/drawer-model.ts#L46)

偏好路径。

---

### value \{#value\}

```ts
readonly value: unknown;
```

Defined in: [rx-admin/src/preferences/drawer-model.ts:54](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/drawer-model.ts#L54)

当前值；可空分段控件的「默认」用空串表示。

## Methods

### set() \{#set\}

```ts
set(value): void;
```

Defined in: [rx-admin/src/preferences/drawer-model.ts:60](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/drawer-model.ts#L60)

写入新值；可空分段控件的空串写为 `null`。

#### Parameters

| Parameter | Type      |
| --------- | --------- |
| `value`   | `unknown` |

#### Returns

`void`
