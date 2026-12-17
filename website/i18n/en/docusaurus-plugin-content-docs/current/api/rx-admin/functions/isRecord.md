# isRecord()

```ts
function isRecord(value): value is UnknownRecord;
```

Defined in: [rx-admin/src/preferences/merge.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/merge.ts#L32)

判断是否为普通对象。

## Parameters

| Parameter | Type      | Description |
| --------- | --------- | ----------- |
| `value`   | `unknown` | 任意值。    |

## Returns

`value is UnknownRecord`

是普通对象（非 null、非数组）。
