# getFileExtension()

```ts
function getFileExtension(filename): string;
```

Defined in: [utils/src/file/index.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/file/index.ts#L40)

取文件名的扩展名，小写、不含点。

会先剥掉 `/` 与 `\` 之前的目录部分再找最后一个点。点开头且不含其他点的文件
（`.bashrc`）视为**没有扩展名**。

## Parameters

| Parameter  | Type     | Description  |
| ---------- | -------- | ------------ |
| `filename` | `string` | 文件名或路径 |

## Returns

`string`

小写扩展名；没有扩展名时返回空串 `''`，不抛错

## Example

```ts
getFileExtension('a/b/C.PNG'); // 'png'
getFileExtension('.bashrc'); // ''
```
