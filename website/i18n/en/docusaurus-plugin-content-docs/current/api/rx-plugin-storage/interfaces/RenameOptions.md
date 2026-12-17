# RenameOptions

Defined in: [rx-plugin-storage/src/storage.helpers.ts:86](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.helpers.ts#L86)

文件或目录重命名选项。

## Properties

### overwrite? \{#overwrite\}

```ts
overwrite?: boolean;
```

Defined in: [rx-plugin-storage/src/storage.helpers.ts:92](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.helpers.ts#L92)

是否完整替换同名目标。

文件替换保留源 metadata ID；目录替换删除目标独有文件和 metadata，不做树合并。
