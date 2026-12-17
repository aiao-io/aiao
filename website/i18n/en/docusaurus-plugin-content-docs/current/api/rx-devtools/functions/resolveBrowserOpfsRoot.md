# resolveBrowserOpfsRoot()

```ts
function resolveBrowserOpfsRoot(): (() => Promise<FileSystemDirectoryHandle>) | undefined;
```

Defined in: [rx-devtools/src/connector-providers.ts:60](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/connector-providers.ts#L60)

探测本页是否具备 OPFS。

## Returns

(() => `Promise`&lt;`FileSystemDirectoryHandle`&gt;) \| `undefined`

有 OPFS 时返回根目录入口，否则 `undefined`。

## Remarks

这不是「拿不到就退化成别的存储」的兜底，而是 descriptor 模型要求的**能力申报**：
没有 OPFS 就不宣告 `files` 领域，面板据此不点亮文件页，而不是点亮之后逐个操作失败。
