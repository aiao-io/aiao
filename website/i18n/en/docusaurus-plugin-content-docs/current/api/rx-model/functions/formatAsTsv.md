# formatAsTsv()

```ts
function formatAsTsv(clipboard): string;
```

Defined in: [rx-model/src/entity-table/vtable/table-clipboard.ts:227](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-table/vtable/table-clipboard.ts#L227)

将 ClipboardContent 序列化为 TSV 字符串

## Parameters

| Parameter   | Type                                                                 | Description    |
| ----------- | -------------------------------------------------------------------- | -------------- |
| `clipboard` | [`ClipboardContent`](/api/rx-model/type-aliases/ClipboardContent.md) | 内部剪贴板内容 |

## Returns

`string`

TSV 格式文本，null/undefined 值序列化为空字符串
