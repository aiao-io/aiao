# renameOpfsEntry()

```ts
function renameOpfsEntry(parent, oldName, newName, kind): Promise<void>;
```

Defined in: [utils/src/@browser/opfs-rename.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/opfs-rename.ts#L42)

校验 OPFS 重命名请求；在平台提供原子且不覆盖目标的移动操作前直接拒绝。

## Parameters

| Parameter | Type                                                        | Description        |
| --------- | ----------------------------------------------------------- | ------------------ |
| `parent`  | `FileSystemDirectoryHandle`                                 | 包含源条目的目录。 |
| `oldName` | `string`                                                    | 现有源名称。       |
| `newName` | `string`                                                    | 请求的目标名称。   |
| `kind`    | [`OpfsEntryKind`](/api/utils/type-aliases/OpfsEntryKind.md) | 源条目类型。       |

## Returns

`Promise`&lt;`void`&gt;

## Throws

`NotSupportedError` 当平台没有可用的安全操作时抛出。
