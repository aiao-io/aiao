# toPlainObject()

```ts
function toPlainObject(value): Record<string, unknown>;
```

Defined in: [utils/src/object/toPlainObject.ts:9](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/object/toPlainObject.ts#L9)

将值转换为只包含自有可枚举属性的普通对象

**注意：** 每个键都写成自有属性，`__proto__` 键不会改动结果的原型

## Parameters

| Parameter | Type      | Description |
| --------- | --------- | ----------- |
| `value`   | `unknown` | 要转换的值  |

## Returns

`Record`&lt;`string`, `unknown`&gt;

普通对象浅拷贝
