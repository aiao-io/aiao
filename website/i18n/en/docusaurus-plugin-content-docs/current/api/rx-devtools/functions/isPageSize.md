# isPageSize()

```ts
function isPageSize(value): value is number;
```

Defined in: [rx-devtools/src/v2/guards.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/guards.ts#L50)

判断值是否为合法的 `pageSize`（1～500）。

## Parameters

| Parameter | Type      | Description |
| --------- | --------- | ----------- |
| `value`   | `unknown` | 待检查值。  |

## Returns

`value is number`

合规时为 `true`。
