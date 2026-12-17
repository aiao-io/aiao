# EntityMetadataValidationInstance

Defined in: [rx/src/entity/metadata-validate.ts:590](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/metadata-validate.ts#L590)

元数据校验要核对的实例配置（US-039）：只用到库级作用域

## Remarks

传实例的 `rx.config` 即可；`access` 缺省表示实例没给库级作用域键。

## Properties

### access? \{#access\}

```ts
readonly access?: object;
```

Defined in: [rx/src/entity/metadata-validate.ts:592](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/metadata-validate.ts#L592)

实例的 `AiaoRxOptions.access`

#### scope

```ts
readonly scope: string;
```
