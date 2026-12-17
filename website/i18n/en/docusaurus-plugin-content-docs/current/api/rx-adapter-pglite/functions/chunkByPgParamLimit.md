# chunkByPgParamLimit()

```ts
function chunkByPgParamLimit<T>(rows, paramsPerRow): T[][];
```

Defined in: [rx-adapter-pglite/src/pglite.utils.ts:213](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.utils.ts#L213)

按参数数量上限把批量数据分片。

## Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

## Parameters

| Parameter      | Type     | Description        |
| -------------- | -------- | ------------------ |
| `rows`         | `T`[]    | 数据行             |
| `paramsPerRow` | `number` | 每行占用的参数个数 |

## Returns

`T`[][]
