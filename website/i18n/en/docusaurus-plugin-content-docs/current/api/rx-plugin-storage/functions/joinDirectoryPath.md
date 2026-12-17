# joinDirectoryPath()

```ts
function joinDirectoryPath(directoryPath, directoryName): string;
```

Defined in: [rx-plugin-storage/src/paths.ts:135](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/paths.ts#L135)

连接父目录和子目录名，返回 storage 绝对路径。

## Parameters

| Parameter       | Type                    |
| --------------- | ----------------------- |
| `directoryPath` | `string` \| `undefined` |
| `directoryName` | `string`                |

## Returns

`string`

## Throws

[StorageInvalidPathError](/api/rx-plugin-storage/classes/StorageInvalidPathError.md) 任一路径段非法时抛出。
