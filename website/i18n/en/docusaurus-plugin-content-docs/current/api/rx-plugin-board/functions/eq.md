# eq()

```ts
function eq<F, V>(field, value): object;
```

Defined in: [rx-plugin-board/src/query.ts:16](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/query.ts#L16)

`field = value` 规则（泛型收窄字段与值类型）。
值只收字符串：看板按列过滤的字段全是 UUID / 文本，出现按数字、布尔或日期列查询的调用方时再放宽。

## Type Parameters

| Type Parameter                                       |
| ---------------------------------------------------- |
| <a id="type-parameter-f"></a> `F` _extends_ `string` |
| <a id="type-parameter-v"></a> `V` _extends_ `string` |

## Parameters

| Parameter | Type |
| --------- | ---- |
| `field`   | `F`  |
| `value`   | `V`  |

## Returns

`object`

### field

```ts
field: F;
```

### operator

```ts
operator: '=';
```

### value

```ts
value: V;
```
