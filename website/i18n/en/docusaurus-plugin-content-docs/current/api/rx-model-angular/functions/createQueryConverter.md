# createQueryConverter()

```ts
function createQueryConverter<T>(options?): QueryConverter<T>;
```

Defined in: packages/rx-model/dist/query-builder/services/query-converter.service.d.ts:75

创建 QueryConverter 实例的工厂函数

## Type Parameters

| Type Parameter                    | Default type                        |
| --------------------------------- | ----------------------------------- |
| <a id="type-parameter-t"></a> `T` | `Record`&lt;`string`, `unknown`&gt; |

## Parameters

| Parameter  | Type                                                                                 | Description |
| ---------- | ------------------------------------------------------------------------------------ | ----------- |
| `options?` | [`QueryConverterOptions`](/api/rx-model-angular/interfaces/QueryConverterOptions.md) | 转换选项    |

## Returns

[`QueryConverter`](/api/rx-model-angular/classes/QueryConverter.md)&lt;`T`&gt;

新的 QueryConverter 实例
