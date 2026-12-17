# QueryBuilder()

```ts
function QueryBuilder<T>(__namedParameters): Element;
```

Defined in: [rx-model-react/src/query-builder/query-builder/query-builder.tsx:81](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-react/src/query-builder/query-builder/query-builder.tsx#L81)

@aiao/rx-model-react

React 查询构建器组件库。

## Type Parameters

| Type Parameter                                       | Default type                        |
| ---------------------------------------------------- | ----------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ `object` | `Record`&lt;`string`, `unknown`&gt; |

## Parameters

| Parameter           | Type                                                                                  |
| ------------------- | ------------------------------------------------------------------------------------- |
| `__namedParameters` | [`QueryBuilderProps`](/api/rx-model-react/interfaces/QueryBuilderProps.md)&lt;`T`&gt; |

## Returns

`Element`

## Description

提供可视化的 AiaoRx 查询条件构建组件，支持：

- 从 EntityMetadata 自动解析字段
- 支持多种数据类型和操作符
- AND/OR 条件组合
- 最大 5 层嵌套
- 实时验证

## Example

```tsx
import { QueryBuilder } from '@aiao/rx-model-react';

<QueryBuilder fields={fields} onQueryChange={query => console.log(query)} />;
```
