# DevToolsI18nSnapshot

Defined in: [rx-devtools/src/i18n-port.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/i18n-port.ts#L38)

database.inspect 的可选国际化快照。

## Properties

### availableLocales \{#availablelocales\}

```ts
readonly availableLocales: readonly string[];
```

Defined in: [rx-devtools/src/i18n-port.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/i18n-port.ts#L42)

可用目录语言。

---

### canClearMissing \{#canclearmissing\}

```ts
readonly canClearMissing: boolean;
```

Defined in: [rx-devtools/src/i18n-port.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/i18n-port.ts#L48)

当前 session 同时满足能力档、写策略、provider 与清空端口。

---

### locale \{#locale\}

```ts
readonly locale: string;
```

Defined in: [rx-devtools/src/i18n-port.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/i18n-port.ts#L40)

当前生效语言。

---

### messages \{#messages\}

```ts
readonly messages: readonly DevToolsI18nMessage[];
```

Defined in: [rx-devtools/src/i18n-port.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/i18n-port.ts#L44)

含被覆盖版本的目录行。

---

### missingMessages \{#missingmessages\}

```ts
readonly missingMessages: readonly DevToolsI18nMissingMessage[];
```

Defined in: [rx-devtools/src/i18n-port.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/i18n-port.ts#L46)

缺失文案诊断。
