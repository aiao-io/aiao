# I18nOptions

Defined in: [rx-i18n/src/i18n.ts:18](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-i18n/src/i18n.ts#L18)

客户端国际化运行时选项。

## Properties

### catalogs? \{#catalogs\}

```ts
readonly catalogs?: readonly MessageCatalog[];
```

Defined in: [rx-i18n/src/i18n.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-i18n/src/i18n.ts#L33)

随应用发布的目录。

---

### defaultLocale? \{#defaultlocale\}

```ts
readonly defaultLocale?: string;
```

Defined in: [rx-i18n/src/i18n.ts:22](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-i18n/src/i18n.ts#L22)

默认语言，缺省 zh-Hans。

---

### deviceLocale? \{#devicelocale\}

```ts
readonly deviceLocale?: string;
```

Defined in: [rx-i18n/src/i18n.ts:24](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-i18n/src/i18n.ts#L24)

宿主语言，缺省 navigator.language。

---

### hostLocale? \{#hostlocale\}

```ts
readonly hostLocale?: string;
```

Defined in: [rx-i18n/src/i18n.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-i18n/src/i18n.ts#L29)

嵌入宿主下发的语言：会话期内始终优先于已持久化的用户偏好与设备语言，
仅用户显式 setLocale() 后让位；不写入偏好存储。

---

### locale? \{#locale\}

```ts
readonly locale?: string;
```

Defined in: [rx-i18n/src/i18n.ts:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-i18n/src/i18n.ts#L31)

初始显式语言；已持久化的用户偏好优先。

---

### namespace? \{#namespace\}

```ts
readonly namespace?: string;
```

Defined in: [rx-i18n/src/i18n.ts:35](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-i18n/src/i18n.ts#L35)

t() 的默认命名空间，缺省 app。

---

### rx? \{#rx\}

```ts
readonly rx?: AiaoRx;
```

Defined in: [rx-i18n/src/i18n.ts:20](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-i18n/src/i18n.ts#L20)

可选本地数据库；省略时使用纯静态目录。
