# startCase()

```ts
function startCase(value): string;
```

Defined in: [utils/src/string/startCase.ts:10](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/string/startCase.ts#L10)

## Parameters

| Parameter | Type     |
| --------- | -------- |
| `value`   | `string` |

## Returns

`string`

## Example

```ts
startCase('--foo-bar'); // => 'Foo Bar'
startCase('fooBar'); // => 'Foo Bar'
startCase('__foo_bar__'); // => 'Foo Bar'
```
