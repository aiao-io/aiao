# normalizeDirectoryPath()

```ts
function normalizeDirectoryPath(path?): string;
```

Defined in: [rx-plugin-storage/src/paths.ts:60](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/paths.ts#L60)

把目录路径规范化为以 `/` 开头且不带结尾 `/` 的形式。

## Parameters

| Parameter | Type     |
| --------- | -------- |
| `path?`   | `string` |

## Returns

`string`

## Throws

[StorageInvalidPathError](/api/rx-plugin-storage/classes/StorageInvalidPathError.md) 路径含空段、反斜杠、`.`、`..` 或首尾空白时抛出。
