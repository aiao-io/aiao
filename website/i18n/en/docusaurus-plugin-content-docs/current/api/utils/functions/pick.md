# pick()

```ts
function pick<T, Keys>(obj, keys): Pick<T, Keys>;
```

Defined in: [utils/src/object/pick.ts:25](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/object/pick.ts#L25)

从对象中选取指定的属性，创建并返回一个新对象
只包含指定的自有属性，忽略继承属性和不存在的属性
当输入对象为null/undefined时，返回空对象

## Type Parameters

| Type Parameter                                                                     | Description            |
| ---------------------------------------------------------------------------------- | ---------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ `object`                               | 输入对象的类型         |
| <a id="type-parameter-keys"></a> `Keys` _extends_ `string` \| `number` \| `symbol` | 要选取的属性键集合类型 |

## Parameters

| Parameter | Type     | Description                              |
| --------- | -------- | ---------------------------------------- |
| `obj`     | `T`      | 源对象，如果为null/undefined则返回空对象 |
| `keys`    | `Keys`[] | 要选取的属性键数组                       |

## Returns

`Pick`&lt;`T`, `Keys`&gt;

只包含选取属性的新对象

## Examples

```ts
pick({ a: 1, b: 2, c: 3 }, ['a', 'c']);
// 返回 `{ a: 1, c: 3 }`
```

```ts
pick({ name: 'John', age: 30 }, ['name']);
// 返回 `{ name: 'John' }`
```

```ts
pick(null, ['a', 'b']); // 返回 {}
```

```ts
pick({ a: 1 }, ['b']); // 返回 {}（属性不存在）
**注意：** 只选取对象的自有属性，不包括继承的属性
**注意：** 对于不存在的属性，会被忽略而不会出现在结果中
**注意：** 选中的键都写成自有属性，`__proto__` 键不会改动结果的原型
```
