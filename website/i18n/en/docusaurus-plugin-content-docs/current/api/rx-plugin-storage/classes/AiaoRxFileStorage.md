# AiaoRxFileStorage

Defined in: [rx-plugin-storage/src/storage.service.ts:102](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.service.ts#L102)

用 [StorageFilesystem](/api/rx-plugin-storage/interfaces/StorageFilesystem.md) 保存文件、用 AiaoRx 保存 metadata 的文件存储服务。

## Remarks

默认后端是浏览器 OPFS；桌面宿主可经 [AiaoRxStoragePluginOptions.filesystem](/api/rx-plugin-storage/interfaces/AiaoRxStoragePluginOptions.md#filesystem) 换成原生文件。
同一路径写入在当前实例内串行执行。[destroy](#destroy) 会先拒绝新任务、等待已开始的写任务，
再释放对象 URL 和后端句柄；销毁后的实例不能重新初始化。

## Constructors

### Constructor

```ts
new AiaoRxFileStorage(
   rx,
   options?,
   entityType?,
   objectUrls?
): AiaoRxFileStorage;
```

Defined in: [rx-plugin-storage/src/storage.service.ts:205](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.service.ts#L205)

创建文件存储服务。

#### Parameters

| Parameter     | Type                                                                                            | Default value     | Description                                 |
| ------------- | ----------------------------------------------------------------------------------------------- | ----------------- | ------------------------------------------- |
| `rx`          | [`AiaoRx`](/api/rx/classes/AiaoRx.md)                                                           | `undefined`       | metadata 所属 AiaoRx 实例。                 |
| `options?`    | [`AiaoRxStoragePluginOptions`](/api/rx-plugin-storage/interfaces/AiaoRxStoragePluginOptions.md) | `{}`              | OPFS 根目录与预览限制。                     |
| `entityType?` | _typeof_ [`StorageFileMeta`](/api/rx-plugin-storage/classes/StorageFileMeta.md)                 | `StorageFileMeta` | metadata 实体类型；主要用于测试或定制实体。 |
| `objectUrls?` | [`ObjectUrlRegistry`](/api/rx-plugin-storage/classes/ObjectUrlRegistry.md)                      | `...`             | 对象 URL 所有权注册表。                     |

#### Returns

`AiaoRxFileStorage`

## Accessors

### activeObjectUrlCount \{#activeobjecturlcount\}

#### Get Signature

```ts
get activeObjectUrlCount(): number;
```

Defined in: [rx-plugin-storage/src/storage.service.ts:183](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.service.ts#L183)

当前由服务持有、尚未回收的对象 URL 数量。

##### Returns

`number`

---

### changeEpoch \{#changeepoch\}

#### Get Signature

```ts
get changeEpoch(): number;
```

Defined in: [rx-plugin-storage/src/storage.service.ts:193](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.service.ts#L193)

当前捕获纪元：每次写操作结束时单调递增。

##### Remarks

只读，供 DevTools 诊断快照做「前后一致」判定；消费方不该依赖它的绝对值，只做等值比较。

##### Returns

`number`

## Methods

### clear() \{#clear\}

```ts
clear(path?): Promise<void>;
```

Defined in: [rx-plugin-storage/src/storage.service.ts:610](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.service.ts#L610)

清空全部存储，或删除指定目录子树中的文件与 metadata。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `path?`   | `string` |

#### Returns

`Promise`&lt;`void`&gt;

---

### createDirectory() \{#createdirectory\}

```ts
createDirectory(name, options?): Promise<string>;
```

Defined in: [rx-plugin-storage/src/storage.service.ts:501](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.service.ts#L501)

创建目录及缺失的父目录。

#### Parameters

| Parameter  | Type                                                                                    |
| ---------- | --------------------------------------------------------------------------------------- |
| `name`     | `string`                                                                                |
| `options?` | [`CreateDirectoryOptions`](/api/rx-plugin-storage/interfaces/CreateDirectoryOptions.md) |

#### Returns

`Promise`&lt;`string`&gt;

新目录的 storage 绝对路径。

---

### createObjectUrl() \{#createobjecturl\}

```ts
createObjectUrl(fileId): Promise<string>;
```

Defined in: [rx-plugin-storage/src/storage.service.ts:348](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.service.ts#L348)

为文件创建由本服务持有的对象 URL。

调用方应使用 [revokeObjectUrl](#revokeobjecturl) 释放；[destroy](#destroy) 会回收所有残留 URL。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `fileId`  | `string` |

#### Returns

`Promise`&lt;`string`&gt;

---

### delete() \{#delete\}

```ts
delete(fileId): Promise<void>;
```

Defined in: [rx-plugin-storage/src/storage.service.ts:570](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.service.ts#L570)

删除 metadata 及其 OPFS 文件；两者任一失败时执行补偿。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `fileId`  | `string` |

#### Returns

`Promise`&lt;`void`&gt;

---

### destroy() \{#destroy\}

```ts
destroy(): Promise<void>;
```

Defined in: [rx-plugin-storage/src/storage.service.ts:654](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.service.ts#L654)

永久销毁当前服务实例。

首次调用立即拒绝新任务，等待已开始的写任务结束，再回收资源；重复调用返回同一 Promise。

#### Returns

`Promise`&lt;`void`&gt;

---

### download() \{#download\}

```ts
download(fileId, options?): Promise<void>;
```

Defined in: [rx-plugin-storage/src/storage.service.ts:365](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.service.ts#L365)

通过文件选择器或浏览器下载链接保存文件。

只有用户取消文件选择器会静默返回；写入阶段的错误保持原样抛出。

#### Parameters

| Parameter  | Type                                                                      |
| ---------- | ------------------------------------------------------------------------- |
| `fileId`   | `string`                                                                  |
| `options?` | [`DownloadOptions`](/api/rx-plugin-storage/interfaces/DownloadOptions.md) |

#### Returns

`Promise`&lt;`void`&gt;

---

### fetch() \{#fetch\}

```ts
fetch(opfsPath, options): Promise<Blob>;
```

Defined in: [rx-plugin-storage/src/storage.service.ts:282](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.service.ts#L282)

从远程 URL 拉取资源并持久化到 OPFS。

行为：

- 若 `opfsPath` 已存在缓存，直接返回缓存 Blob，不发请求（永久缓存，不做 ETag/TTL 判定）。
- 同一路径的并发调用共享同一 in-flight Promise；mimeType 不一致的后到 caller 会等
  in-flight 完成后从缓存读取（此时 OPFS 已就绪），独立应用自己的 mimeType 返回 — 但
  **不会修改已落盘的 meta.mimeType**：首个完成的 caller 决定 meta 上的 mime。
- `navigator.onLine === false` 立即抛 [StorageOfflineError](/api/rx-plugin-storage/classes/StorageOfflineError.md)。
- 响应 MIME 取 `options.mimeType` ?? `Content-Type` 头（自动 strip 参数）；两者都缺抛
  [StorageMimeTypeMissingError](/api/rx-plugin-storage/classes/StorageMimeTypeMissingError.md)。
- `options.signal` 已 abort 立即抛 `AbortError`，下载中途 abort 不会污染缓存。

#### Parameters

| Parameter  | Type                                                                            | Description                                                                        |
| ---------- | ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `opfsPath` | `string`                                                                        | OPFS 内的相对路径（如 `images/foo.png`），将规范化后作为缓存 key。                 |
| `options`  | [`FetchRemoteOptions`](/api/rx-plugin-storage/interfaces/FetchRemoteOptions.md) | 见 [FetchRemoteOptions](/api/rx-plugin-storage/interfaces/FetchRemoteOptions.md)。 |

#### Returns

`Promise`&lt;`Blob`&gt;

持久化到 OPFS 的 Blob，`type` 等于最终 MIME。

#### Remark

cached 命中分支：`options.mimeType` 仅影响**本次返回 Blob 的 type**，
不修改已存的 meta.mimeType；下次通过 `read(meta.id)` 读取仍是原 mime。

---

### getMeta() \{#getmeta\}

```ts
getMeta(fileId): Promise<StorageFileMeta | null>;
```

Defined in: [rx-plugin-storage/src/storage.service.ts:422](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.service.ts#L422)

按 ID 返回 metadata；不存在时返回 `null`。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `fileId`  | `string` |

#### Returns

`Promise`&lt;[`StorageFileMeta`](/api/rx-plugin-storage/classes/StorageFileMeta.md) \| `null`&gt;

---

### init() \{#init\}

```ts
init(): Promise<void>;
```

Defined in: [rx-plugin-storage/src/storage.service.ts:221](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.service.ts#L221)

初始化存储根目录。

#### Returns

`Promise`&lt;`void`&gt;

#### Throws

[StorageUnavailableError](/api/rx-plugin-storage/classes/StorageUnavailableError.md) 当前环境不支持所选后端时抛出。

#### Throws

[StorageDestroyedError](/api/rx-plugin-storage/classes/StorageDestroyedError.md) 服务已开始销毁时抛出。

---

### list() \{#list\}

```ts
list(options?): Promise<StorageFileMeta[]>;
```

Defined in: [rx-plugin-storage/src/storage.service.ts:440](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.service.ts#L440)

列出 metadata。

- 省略 `path`：返回整库全部 metadata（跨目录）。
- 指定 `path`：默认只返回该目录的**直属**文件；`recursive: true` 则连同子目录。

#### Parameters

| Parameter  | Type                                                              |
| ---------- | ----------------------------------------------------------------- |
| `options?` | [`ListOptions`](/api/rx-plugin-storage/interfaces/ListOptions.md) |

#### Returns

`Promise`&lt;[`StorageFileMeta`](/api/rx-plugin-storage/classes/StorageFileMeta.md)[]&gt;

#### Remarks

STOR-005：此前过滤条件写作 `options.path ? ... : true`，于是 `path: ''`
虽然被 [normalizeDirectoryPath](/api/rx-plugin-storage/functions/normalizeDirectoryPath.md) 规范化成根目录，却因为空字符串是假值
而落进「未限定目录」分支返回全树 —— 同一个规范化结果对应两套行为。
现在一律以「`path` 是否被显式传入」判定，`''` 与 `'/'` 行为一致。
README 早先声称本方法「只返回当前目录直属文件」，与默认行为不符，已同步更正。

---

### listAllMetas() \{#listallmetas\}

```ts
listAllMetas(): Promise<StorageFileMeta[]>;
```

Defined in: [rx-plugin-storage/src/storage.service.ts:628](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.service.ts#L628)

供诊断快照读取全部 metadata（US-904 AC#48）。

#### Returns

`Promise`&lt;[`StorageFileMeta`](/api/rx-plugin-storage/classes/StorageFileMeta.md)[]&gt;

#### Remarks

排序与 [AiaoRxFileStorage.list](#list) 一致（按 `opfsPath`）。快照来源据此物化「meta」侧。

---

### listEntries() \{#listentries\}

```ts
listEntries(options?): Promise<StorageBrowserEntry[]>;
```

Defined in: [rx-plugin-storage/src/storage.service.ts:454](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.service.ts#L454)

列出指定目录的直属目录和已被 metadata 跟踪的直属文件。

孤立文件不会暴露给调用方，结果按目录优先、名称升序排列。

#### Parameters

| Parameter  | Type                                                              |
| ---------- | ----------------------------------------------------------------- |
| `options?` | [`ListOptions`](/api/rx-plugin-storage/interfaces/ListOptions.md) |

#### Returns

`Promise`&lt;[`StorageBrowserEntry`](/api/rx-plugin-storage/type-aliases/StorageBrowserEntry.md)[]&gt;

---

### preview() \{#preview\}

```ts
preview(fileId): Promise<StoragePreviewResult>;
```

Defined in: [rx-plugin-storage/src/storage.service.ts:329](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.service.ts#L329)

创建包含显式 dispose 所有权的预览结果。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `fileId`  | `string` |

#### Returns

`Promise`&lt;[`StoragePreviewResult`](/api/rx-plugin-storage/interfaces/StoragePreviewResult.md)&gt;

#### Throws

[StoragePreviewLimitError](/api/rx-plugin-storage/classes/StoragePreviewLimitError.md) 文件超过配置的预览上限时抛出。

---

### read() \{#read\}

```ts
read(fileId): Promise<Blob>;
```

Defined in: [rx-plugin-storage/src/storage.service.ts:251](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.service.ts#L251)

读取 metadata 对应的文件快照。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `fileId`  | `string` |

#### Returns

`Promise`&lt;`Blob`&gt;

内容 Blob，`type` 恒为 metadata 记录的 MIME。

#### Throws

文件 ID 不存在、后端文件缺失或服务已销毁时抛出。

---

### rename() \{#rename\}

```ts
rename(
   fileId,
   newName,
   options?
): Promise<StorageFileMeta>;
```

Defined in: [rx-plugin-storage/src/storage.service.ts:522](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.service.ts#L522)

在原目录内重命名文件。

支持 OPFS `move()` 时优先原生移动；overwrite 会完整替换目标并保留源 metadata ID。

#### Parameters

| Parameter  | Type                                                                  |
| ---------- | --------------------------------------------------------------------- |
| `fileId`   | `string`                                                              |
| `newName`  | `string`                                                              |
| `options?` | [`RenameOptions`](/api/rx-plugin-storage/interfaces/RenameOptions.md) |

#### Returns

`Promise`&lt;[`StorageFileMeta`](/api/rx-plugin-storage/classes/StorageFileMeta.md)&gt;

---

### renameDirectory() \{#renamedirectory\}

```ts
renameDirectory(
   directoryPath,
   newName,
   options?
): Promise<string>;
```

Defined in: [rx-plugin-storage/src/storage.service.ts:556](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.service.ts#L556)

在原父目录内重命名整棵目录树。

overwrite 是 replace 语义：目标独有文件和 metadata 会删除，不会与源树合并。

#### Parameters

| Parameter       | Type                                                                  |
| --------------- | --------------------------------------------------------------------- |
| `directoryPath` | `string`                                                              |
| `newName`       | `string`                                                              |
| `options?`      | [`RenameOptions`](/api/rx-plugin-storage/interfaces/RenameOptions.md) |

#### Returns

`Promise`&lt;`string`&gt;

---

### revokeObjectUrl() \{#revokeobjecturl\}

```ts
revokeObjectUrl(url): void;
```

Defined in: [rx-plugin-storage/src/storage.service.ts:356](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.service.ts#L356)

释放此前由 [createObjectUrl](#createobjecturl) 创建的 URL；重复释放是空操作。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `url`     | `string` |

#### Returns

`void`

---

### runExclusive() \{#runexclusive\}

```ts
runExclusive<T>(fn, signal?): Promise<T>;
```

Defined in: [rx-plugin-storage/src/storage.service.ts:645](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.service.ts#L645)

在 storage 全局独占锁内执行 `fn`，与全部路径级写操作互斥（US-904 AC#48）。

#### Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

#### Parameters

| Parameter | Type                       | Description                  |
| --------- | -------------------------- | ---------------------------- |
| `fn`      | () => `Promise`&lt;`T`&gt; | 临界区                       |
| `signal?` | `AbortSignal`              | 可选；等锁期间中止则放弃获取 |

#### Returns

`Promise`&lt;`T`&gt;

#### Remarks

供 DevTools 诊断快照物化使用：快照要同时读 metadata 与文件，必须与写操作互斥，
否则两半属于不同时点，panel 会据此报出「有元数据无文件」这类假缺失。

`signal` 覆盖**等锁**阶段：慢写入排空之前中止，即以 `signal.reason` 拒绝且 `fn` 永不执行，
不会留下一个日后仍会拿到锁的 waiter（快照来源的 `dispose()` / `cancel()` 依赖这一点）。

---

### upload() \{#upload\}

```ts
upload(file, options?): Promise<StorageFileMeta>;
```

Defined in: [rx-plugin-storage/src/storage.service.ts:233](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.service.ts#L233)

把文件写入 OPFS 并提交 metadata。

#### Parameters

| Parameter  | Type                                                                  |
| ---------- | --------------------------------------------------------------------- |
| `file`     | `File`                                                                |
| `options?` | [`UploadOptions`](/api/rx-plugin-storage/interfaces/UploadOptions.md) |

#### Returns

`Promise`&lt;[`StorageFileMeta`](/api/rx-plugin-storage/classes/StorageFileMeta.md)&gt;

新建或更新后的 metadata；覆盖时保留原 ID 并递增 `contentVersion`。

#### Throws

[StorageConflictError](/api/rx-plugin-storage/classes/StorageConflictError.md) 目标已存在且未启用 overwrite 时抛出。

#### Throws

[StorageDestroyedError](/api/rx-plugin-storage/classes/StorageDestroyedError.md) 服务已开始销毁时抛出。

---

### watch() \{#watch\}

```ts
watch(fileId): Observable<StorageFileMeta | null>;
```

Defined in: [rx-plugin-storage/src/storage.service.ts:595](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.service.ts#L595)

观察单个文件的 metadata 变化。

订阅后立即发出当前值；删除后发出 `null`，服务销毁后流完成。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `fileId`  | `string` |

#### Returns

`Observable`&lt;[`StorageFileMeta`](/api/rx-plugin-storage/classes/StorageFileMeta.md) \| `null`&gt;
