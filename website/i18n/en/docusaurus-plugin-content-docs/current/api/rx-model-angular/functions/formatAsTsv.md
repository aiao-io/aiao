# formatAsTsv()

```ts
function formatAsTsv(clipboard): string;
```

Defined in: packages/rx-model/dist/entity-table/vtable/table-clipboard.d.ts:34

将 ClipboardContent 序列化为 TSV 字符串

## Parameters

| Parameter   | Type                                                                         | Description    |
| ----------- | ---------------------------------------------------------------------------- | -------------- |
| `clipboard` | [`ClipboardContent`](/api/rx-model-angular/type-aliases/ClipboardContent.md) | 内部剪贴板内容 |

## Returns

`string`

TSV 格式文本，null/undefined 值序列化为空字符串
