# applyPatch()

```ts
function applyPatch<T>(current, patch): T;
```

Defined in: [rx-admin/src/preferences/merge.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/merge.ts#L42)

深合并补丁：对象递归，数组与叶子整体替换，`undefined` 忽略，`null` 是有效值。

## Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

## Parameters

| Parameter | Type      | Description |
| --------- | --------- | ----------- |
| `current` | `T`       | 当前值。    |
| `patch`   | `unknown` | 补丁。      |

## Returns

`T`

新值，不修改入参。
