# QueryConverterOptions

Defined in: [rx-model/src/query-builder/services/query-converter.service.ts:14](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/query-converter.service.ts#L14)

转换选项

## Properties

### idGenerator? \{#idgenerator\}

```ts
idGenerator?: () => string;
```

Defined in: [rx-model/src/query-builder/services/query-converter.service.ts:19](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/query-builder/services/query-converter.service.ts#L19)

ID 生成器

#### Returns

`string`

#### Default

```ts
generateId();
```
