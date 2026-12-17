# tabKeyOf()

```ts
function tabKeyOf(url): string;
```

Defined in: [rx-admin/src/tabs/tabs-ops.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/tabs/tabs-ops.ts#L42)

把地址规整为页签键：去掉查询串、哈希与末尾斜杠（根路径除外）。

## Parameters

| Parameter | Type     | Description |
| --------- | -------- | ----------- |
| `url`     | `string` | 地址。      |

## Returns

`string`

页签键。
