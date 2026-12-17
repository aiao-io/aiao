# buildRules()

```ts
function buildRules(entityRules, rxNamedImports, siblingNamedImports?): string[];
```

Defined in: [rx-client-generator/src/generators/RepositoryGeneratorBase.ts:57](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-client-generator/src/generators/RepositoryGeneratorBase.ts#L57)

把规则数据渲染成规则类型字面量，并顺带登记所需的命名导入。

## Parameters

| Parameter              | Type                                                                    | Description                                                                                              |
| ---------------------- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `entityRules`          | [`RuleTypeData`](/api/rx-client-generator/interfaces/RuleTypeData.md)[] | [generateEntityRules](/api/rx-client-generator/functions/generateEntityRules.md) 产出的规则数据          |
| `rxNamedImports`       | `Set`&lt;`string`&gt;                                                   | 从 `@aiao/rx` 引入的规则名集合，渲染时就地补齐                                                           |
| `siblingNamedImports?` | `Map`&lt;`string`, `Set`&lt;`string`&gt;&gt;                            | 同目录实体文件的命名导入集合，关系递归产生的 `Partial<XxxKeyValue>` 会登记到对端实体名下；不传则跳过登记 |

## Returns

`string`[]

规则类型字面量数组，顺序与 `entityRules` 一致

## Example

```ts
const rules = buildRules(generateEntityRules(generator, metadata), rxNamedImports);
```
