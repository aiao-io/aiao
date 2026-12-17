# inRule()

```ts
function inRule<F, V>(field, values): object;
```

Defined in: [rx-plugin-board/src/query.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/query.ts#L23)

`field IN [...]` 规则。

## Type Parameters

| Type Parameter                                       |
| ---------------------------------------------------- |
| <a id="type-parameter-f"></a> `F` _extends_ `string` |
| <a id="type-parameter-v"></a> `V` _extends_ `string` |

## Parameters

| Parameter | Type           |
| --------- | -------------- |
| `field`   | `F`            |
| `values`  | readonly `V`[] |

## Returns

`object`

### field

```ts
field: F;
```

### operator

```ts
operator: 'in';
```

### value

```ts
value: V[];
```
