# DevToolsI18nPort

Defined in: [rx-devtools/src/i18n-port.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/i18n-port.ts#L52)

应用显式注入的结构端口，DevTools 无需依赖任何国际化实现包。

## Properties

### clearMissingMessages? \{#clearmissingmessages\}

```ts
clearMissingMessages?: () => Promise<void>;
```

Defined in: [rx-devtools/src/i18n-port.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/i18n-port.ts#L58)

可选的诊断清空能力；省略即仅检视。

#### Returns

`Promise`&lt;`void`&gt;

---

### inspection$ \{#inspection\}

```ts
readonly inspection$: Subscribable<unknown>;
```

Defined in: [rx-devtools/src/i18n-port.ts:54](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/i18n-port.ts#L54)

语言、目录或诊断变化。

## Methods

### inspect() \{#inspect\}

```ts
inspect(): Promise<Omit<DevToolsI18nSnapshot, "canClearMissing">>;
```

Defined in: [rx-devtools/src/i18n-port.ts:56](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/i18n-port.ts#L56)

返回脱离运行时可变引用的快照。

#### Returns

`Promise`&lt;`Omit`&lt;[`DevToolsI18nSnapshot`](/api/rx-devtools/interfaces/DevToolsI18nSnapshot.md), `"canClearMissing"`&gt;&gt;
