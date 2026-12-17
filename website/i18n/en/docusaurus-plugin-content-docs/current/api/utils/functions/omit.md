# omit()

```ts
function omit<T, Keys>(obj, keys): Omit<T, Keys>;
```

Defined in: [utils/src/object/omit.ts:10](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/object/omit.ts#L10)

从对象浅拷贝中删除指定自有属性

## Type Parameters

| Type Parameter                                                                     | Description  |
| ---------------------------------------------------------------------------------- | ------------ |
| <a id="type-parameter-t"></a> `T` _extends_ `object`                               | 输入对象类型 |
| <a id="type-parameter-keys"></a> `Keys` _extends_ `string` \| `number` \| `symbol` | 删除的键类型 |

## Parameters

| Parameter | Type     | Description |
| --------- | -------- | ----------- |
| `obj`     | `T`      | 源对象      |
| `keys`    | `Keys`[] | 要删除的键  |

## Returns

`Omit`&lt;`T`, `Keys`&gt;

删除属性后的新对象
