# generateEntityRules()

```ts
function generateEntityRules(generator, metadata, firstMetadata?, ignoreKeys?, result?, patch?): RuleTypeData[];
```

Defined in: [rx-client-generator/src/generators/entity-rules.ts:289](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/generators/entity-rules.ts#L289)

递归收集一个实体（含外键与关系对端）的全部查询规则。

## Parameters

| Parameter        | Type                                                                                 | Default value | Description                                                 |
| ---------------- | ------------------------------------------------------------------------------------ | ------------- | ----------------------------------------------------------- |
| `generator`      | [`AiaoRxClientGenerator`](/api/rx-client-generator/classes/AiaoRxClientGenerator.md) | `undefined`   | 持有全部实体元数据的生成器实例，用于解析关系对端            |
| `metadata`       | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md)                           | `undefined`   | 当前递归层级的实体元数据                                    |
| `firstMetadata?` | `Readonly`&lt;[`EntityMetadataType`](/api/rx/interfaces/EntityMetadataType.md)&gt;   | `undefined`   | 递归起点的实体元数据，缺省时取 `metadata`                   |
| `ignoreKeys?`    | `string`[]                                                                           | `[]`          | 本层需要跳过的属性名，避免关系回环重复展开                  |
| `result?`        | [`RuleTypeData`](/api/rx-client-generator/interfaces/RuleTypeData.md)[]              | `[]`          | 累积结果数组，递归时透传                                    |
| `patch?`         | `PatchData`[]                                                                        | `[]`          | 从递归起点到当前层的路径片段，用于拼出 `a.b.c` 形式的规则键 |

## Returns

[`RuleTypeData`](/api/rx-client-generator/interfaces/RuleTypeData.md)[]

累积后的规则数组（与传入的 `result` 是同一个引用）

## Example

```ts
const rules = generateEntityRules(generator, metadata);
```
