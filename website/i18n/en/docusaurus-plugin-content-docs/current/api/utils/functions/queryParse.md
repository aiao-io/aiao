# queryParse()

```ts
function queryParse(query): Record<string, QueryValue>;
```

Defined in: [utils/src/string/queryParse.ts:12](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/string/queryParse.ts#L12)

解析查询字符串，重复键聚合为字符串数组

返回对象以 `null` 为原型，因此 `__proto__` / `constructor` / `toString`
等查询键只是普通数据键，既不会被原型链上的同名属性干扰，也无法篡改原型。

## Parameters

| Parameter | Type     | Description |
| --------- | -------- | ----------- |
| `query`   | `string` | 查询字符串  |

## Returns

`Record`&lt;`string`, `QueryValue`&gt;

查询参数对象（原型为 `null`）
