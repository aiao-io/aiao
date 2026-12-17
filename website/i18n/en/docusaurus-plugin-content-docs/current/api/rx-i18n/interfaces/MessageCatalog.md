# MessageCatalog

Defined in: [rx-i18n/src/catalog.ts:5](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-i18n/src/catalog.ts#L5)

一组属于同一语言及命名空间的 ICU 源文案。

## Properties

### locale \{#locale\}

```ts
readonly locale: string;
```

Defined in: [rx-i18n/src/catalog.ts:7](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-i18n/src/catalog.ts#L7)

BCP 47 语言标签。

---

### messages \{#messages\}

```ts
readonly messages: Readonly<Record<string, string>>;
```

Defined in: [rx-i18n/src/catalog.ts:11](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-i18n/src/catalog.ts#L11)

key 到 ICU 源文案；空字符串合法。

---

### namespace \{#namespace\}

```ts
readonly namespace: string;
```

Defined in: [rx-i18n/src/catalog.ts:9](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-i18n/src/catalog.ts#L9)

应用或组件命名空间。
