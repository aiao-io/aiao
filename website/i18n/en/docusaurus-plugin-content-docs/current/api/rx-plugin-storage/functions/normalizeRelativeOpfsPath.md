# normalizeRelativeOpfsPath()

```ts
function normalizeRelativeOpfsPath(path): string;
```

Defined in: [rx-plugin-storage/src/paths.ts:94](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/paths.ts#L94)

把 storage 路径规范化为不带开头 `/` 的 OPFS 相对路径。

## Parameters

| Parameter | Type     |
| --------- | -------- |
| `path`    | `string` |

## Returns

`string`

## Throws

[StorageInvalidPathError](/api/rx-plugin-storage/classes/StorageInvalidPathError.md) 路径包含非法段时抛出。
