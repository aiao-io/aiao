# AiaoRxStoragePluginOptions

Defined in: [rx-plugin-storage/src/storage.helpers.ts:30](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.helpers.ts#L30)

Storage 插件安装选项。

## Properties

### filesystem? \{#filesystem\}

```ts
filesystem?: StorageFilesystemFactory;
```

Defined in: [rx-plugin-storage/src/storage.helpers.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.helpers.ts#L41)

文件内容落盘用的后端工厂；缺省即浏览器 OPFS。

#### Remarks

桌面宿主用它把内容写进应用数据目录（US-504），使 metadata 与文件同属一个备份域。

---

### previewLimitBytes? \{#previewlimitbytes\}

```ts
previewLimitBytes?: number;
```

Defined in: [rx-plugin-storage/src/storage.helpers.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.helpers.ts#L34)

允许创建预览 URL 的最大字节数；默认值为 50 MiB。

---

### rootDir? \{#rootdir\}

```ts
rootDir?: string;
```

Defined in: [rx-plugin-storage/src/storage.helpers.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.helpers.ts#L32)

存储根目录名；默认值为 `files`。
