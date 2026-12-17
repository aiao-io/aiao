# I18nSettings

Defined in: [rx-i18n/src/entities.ts:19](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-i18n/src/entities.ts#L19)

当前设备的语言状态；不参与跨设备同步。

## Constructors

### Constructor

```ts
new I18nSettings(): I18nSettings;
```

#### Returns

`I18nSettings`

## Properties

### defaultLocale \{#defaultlocale\}

```ts
defaultLocale: string;
```

Defined in: [rx-i18n/src/entities.ts:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-i18n/src/entities.ts#L27)

应用默认语言。

---

### deviceLocale \{#devicelocale\}

```ts
deviceLocale: string;
```

Defined in: [rx-i18n/src/entities.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-i18n/src/entities.ts#L23)

宿主探测语言。

---

### devicePreferredLocale \{#devicepreferredlocale\}

```ts
devicePreferredLocale: string | null;
```

Defined in: [rx-i18n/src/entities.ts:25](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-i18n/src/entities.ts#L25)

用户在本设备显式选择的语言。

---

### id \{#id\}

```ts
id: string;
```

Defined in: [rx-i18n/src/entities.ts:21](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-i18n/src/entities.ts#L21)

固定为 singleton。

---

### updatedAt \{#updatedat\}

```ts
updatedAt: Date;
```

Defined in: [rx-i18n/src/entities.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-i18n/src/entities.ts#L29)

单调递增的本地修订时间，供响应式查询识别偏好变更。
