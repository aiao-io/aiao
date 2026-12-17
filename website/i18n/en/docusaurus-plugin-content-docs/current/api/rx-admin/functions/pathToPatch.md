# pathToPatch()

```ts
function pathToPatch(path, value): UnknownRecord;
```

Defined in: [rx-admin/src/preferences/merge.ts:197](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/merge.ts#L197)

把点分路径的值转成补丁对象。

## Parameters

| Parameter | Type      | Description |
| --------- | --------- | ----------- |
| `path`    | `string`  | 点分路径。  |
| `value`   | `unknown` | 值。        |

## Returns

`UnknownRecord`

可交给 [applyPatch](/api/rx-admin/functions/applyPatch.md) 的补丁。
