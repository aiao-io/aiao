# zipObject()

```ts
function zipObject<K, V>(keys, values): Record<K, V>;
```

Defined in: [utils/src/object/zipObject.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/object/zipObject.ts#L29)

创建一个对象，将键数组和值数组/函数配对组合
支持多种值来源：固定值、值数组或值生成函数

## Type Parameters

| Type Parameter                                                               | Description                        |
| ---------------------------------------------------------------------------- | ---------------------------------- |
| <a id="type-parameter-k"></a> `K` _extends_ `string` \| `number` \| `symbol` | 键的类型，必须是字符串、数字或符号 |
| <a id="type-parameter-v"></a> `V`                                            | 值的类型                           |

## Parameters

| Parameter | Type                                    | Description                                                                                                     |
| --------- | --------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `keys`    | `K`[]                                   | 键数组                                                                                                          |
| `values`  | `V` \| ((`key`, `idx`) => `V`) \| `V`[] | 值来源，可以是： - 固定值：所有键都使用相同的值 - 值数组：按索引对应键赋值 - 值生成函数：根据键和索引动态生成值 |

## Returns

`Record`&lt;`K`, `V`&gt;

组合后的对象

## Examples

```ts
zipObject(['a', 'b'], [1, 2]); // 返回 `{ a: 1, b: 2 }`
```

```ts
zipObject(['a', 'b'], (key, idx) => key + idx); // 返回 `{ a: 'a0', b: 'b1' }`
```

```ts
zipObject(['a', 'b'], 'default'); // 返回 `{ a: 'default', b: 'default' }`
```

```ts
zipObject([], [1, 2]); // 返回 {}（空键数组）
```

```ts
zipObject(['x', 'y'], [10]); // 返回 { x: 10, y: undefined }（值数组长度不足）
**注意：** 如果值数组长度小于键数组，多余的键值为 undefined
**注意：** 如果值生成函数抛出错误，会传播该错误
**注意：** 空键数组返回空对象
**注意：** 每个键都写成自有属性，`__proto__` 键不会改动结果的原型
```
