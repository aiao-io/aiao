# parseAiaoRxBackupManifest()

```ts
function parseAiaoRxBackupManifest(value): AiaoRxBackupManifest;
```

Defined in: [rx/src/backup/backup-manifest.ts:99](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup-manifest.ts#L99)

校验并规范化归档 manifest。

## Parameters

| Parameter | Type      | Description         |
| --------- | --------- | ------------------- |
| `value`   | `unknown` | `JSON.parse` 的结果 |

## Returns

[`AiaoRxBackupManifest`](/api/rx/interfaces/AiaoRxBackupManifest.md)

结构合格的 manifest

## Remarks

逐字段检查类型与取值；任何缺失、多出语义或格式版本不认识都报 `incompatible_archive`，
`details.field` 用点路径指出第一个出问题的字段。返回值是新对象，不引用输入。

## Throws

AiaoRxBackupError `incompatible_archive`
