# set()

```ts
function set<T>(object, path, value): T;
```

Defined in: [utils/src/object/set.ts:57](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/object/set.ts#L57)

设置对象中指定路径的属性值，自动创建不存在的嵌套路径。
下一段是规范数组下标（`0`、`12`，不含 `01` 这类前导零）时创建数组，否则创建对象；
危险的原型链路径会抛出 TypeError。

## Type Parameters

| Type Parameter                                       |
| ---------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ `object` |

## Parameters

| Parameter | Type      | Description      |
| --------- | --------- | ---------------- |
| `object`  | `T`       | 要修改的对象     |
| `path`    | `string`  | 点号或方括号路径 |
| `value`   | `unknown` | 要设置的值       |

## Returns

`T`

原对象
