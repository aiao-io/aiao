# orderBy()

```ts
function orderBy<T>(collection, iteratees?, orders?): T[];
```

Defined in: [utils/src/array/orderBy.ts:18](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/array/orderBy.ts#L18)

根据指定属性和排序方向对数组进行多字段排序

## Type Parameters

| Type Parameter                    | Description  |
| --------------------------------- | ------------ |
| <a id="type-parameter-t"></a> `T` | 数组元素类型 |

## Parameters

| Parameter    | Type          | Default value | Description                        |
| ------------ | ------------- | ------------- | ---------------------------------- |
| `collection` | `T`[]         | `undefined`   | 要排序的数组                       |
| `iteratees?` | `string`[]    | `[]`          | 直接属性名，不解析嵌套路径         |
| `orders?`    | `SortOrder`[] | `[]`          | 每个属性对应的排序方向，默认为 asc |

## Returns

`T`[]

排序后的新数组
