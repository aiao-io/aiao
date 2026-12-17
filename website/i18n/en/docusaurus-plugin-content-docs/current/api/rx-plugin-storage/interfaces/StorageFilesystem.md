# StorageFilesystem

Defined in: [rx-plugin-storage/src/filesystem/storage-filesystem.ts:65](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/filesystem/storage-filesystem.ts#L65)

存储插件依赖的最小文件系统能力集合。

## Remarks

方法集由 [AiaoRxFileStorage](/api/rx-plugin-storage/classes/AiaoRxFileStorage.md) 的实际调用点反推得到，不多不少 ——
多出来的方法没有测试覆盖，少一个则会把句柄细节重新漏回服务层。

## Properties

### lockBackend? \{#lockbackend\}

```ts
readonly lockBackend?: Pick<LockManager, "request">;
```

Defined in: [rx-plugin-storage/src/filesystem/storage-filesystem.ts:73](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/filesystem/storage-filesystem.ts#L73)

跨上下文锁实现；返回 `undefined` 表示由 PathLockManager 自行探测环境。

#### Remarks

OPFS 后端返回 `undefined`（浏览器 Web Locks 已覆盖同源多标签页）；
桌面后端必须返回 host 仲裁的实现，否则多窗口之间的临界区会各自为政。

## Methods

### directoryExists() \{#directoryexists\}

```ts
directoryExists(directoryPath): Promise<boolean>;
```

Defined in: [rx-plugin-storage/src/filesystem/storage-filesystem.ts:82](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/filesystem/storage-filesystem.ts#L82)

判断目录是否存在。

#### Parameters

| Parameter       | Type     |
| --------------- | -------- |
| `directoryPath` | `string` |

#### Returns

`Promise`&lt;`boolean`&gt;

---

### dispose() \{#dispose\}

```ts
dispose(): void;
```

Defined in: [rx-plugin-storage/src/filesystem/storage-filesystem.ts:145](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/filesystem/storage-filesystem.ts#L145)

释放缓存的句柄与连接；服务销毁时调用一次。

#### Returns

`void`

---

### ensureDirectory() \{#ensuredirectory\}

```ts
ensureDirectory(directoryPath): Promise<void>;
```

Defined in: [rx-plugin-storage/src/filesystem/storage-filesystem.ts:79](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/filesystem/storage-filesystem.ts#L79)

创建目录及其缺失的父目录；已存在时是空操作。

#### Parameters

| Parameter       | Type     |
| --------------- | -------- |
| `directoryPath` | `string` |

#### Returns

`Promise`&lt;`void`&gt;

---

### ensureRoot() \{#ensureroot\}

```ts
ensureRoot(): Promise<void>;
```

Defined in: [rx-plugin-storage/src/filesystem/storage-filesystem.ts:76](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/filesystem/storage-filesystem.ts#L76)

确保存储根目录存在；环境不支持时抛出 [StorageUnavailableError](/api/rx-plugin-storage/classes/StorageUnavailableError.md)。

#### Returns

`Promise`&lt;`void`&gt;

---

### fileExists() \{#fileexists\}

```ts
fileExists(filePath): Promise<boolean>;
```

Defined in: [rx-plugin-storage/src/filesystem/storage-filesystem.ts:97](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/filesystem/storage-filesystem.ts#L97)

判断文件是否存在。

#### Parameters

| Parameter  | Type     |
| ---------- | -------- |
| `filePath` | `string` |

#### Returns

`Promise`&lt;`boolean`&gt;

---

### list() \{#list\}

```ts
list(directoryPath): AsyncIterable<StorageFilesystemEntry>;
```

Defined in: [rx-plugin-storage/src/filesystem/storage-filesystem.ts:94](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/filesystem/storage-filesystem.ts#L94)

枚举目录的直属条目。

#### Parameters

| Parameter       | Type     |
| --------------- | -------- |
| `directoryPath` | `string` |

#### Returns

`AsyncIterable`&lt;[`StorageFilesystemEntry`](/api/rx-plugin-storage/interfaces/StorageFilesystemEntry.md)&gt;

#### Remarks

返回**惰性**序列：服务层需要「先物化再删除」时会自行收集成数组，
实现方不必也不应提前物化。

---

### moveDirectory() \{#movedirectory\}

```ts
moveDirectory(fromPath, toPath): Promise<void>;
```

Defined in: [rx-plugin-storage/src/filesystem/storage-filesystem.ts:142](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/filesystem/storage-filesystem.ts#L142)

原生移动目录；仅在 [StorageFilesystem.supportsDirectoryMove](#supportsdirectorymove) 为真时调用。

#### Parameters

| Parameter  | Type     |
| ---------- | -------- |
| `fromPath` | `string` |
| `toPath`   | `string` |

#### Returns

`Promise`&lt;`void`&gt;

---

### moveFile() \{#movefile\}

```ts
moveFile(fromPath, toPath): Promise<void>;
```

Defined in: [rx-plugin-storage/src/filesystem/storage-filesystem.ts:136](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/filesystem/storage-filesystem.ts#L136)

原生移动文件；仅在 [StorageFilesystem.supportsFileMove](#supportsfilemove) 为真时调用。

#### Parameters

| Parameter  | Type     |
| ---------- | -------- |
| `fromPath` | `string` |
| `toPath`   | `string` |

#### Returns

`Promise`&lt;`void`&gt;

---

### openRead() \{#openread\}

```ts
openRead(filePath): Promise<ReadableStream<Uint8Array<ArrayBufferLike>>>;
```

Defined in: [rx-plugin-storage/src/filesystem/storage-filesystem.ts:119](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/filesystem/storage-filesystem.ts#L119)

打开文件的读取流；文件不存在时抛出 NotFound。

#### Parameters

| Parameter  | Type     |
| ---------- | -------- |
| `filePath` | `string` |

#### Returns

`Promise`&lt;`ReadableStream`&lt;`Uint8Array`&lt;`ArrayBufferLike`&gt;&gt;&gt;

#### Remarks

读写隔离保证与 [StorageFilesystem.readBlob](#readblob) 相同 —— 也就是没有保证。

---

### openWrite() \{#openwrite\}

```ts
openWrite(filePath): Promise<StorageFileWriter>;
```

Defined in: [rx-plugin-storage/src/filesystem/storage-filesystem.ts:122](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/filesystem/storage-filesystem.ts#L122)

打开文件的写入句柄，缺失的父目录一并创建。

#### Parameters

| Parameter  | Type     |
| ---------- | -------- |
| `filePath` | `string` |

#### Returns

`Promise`&lt;[`StorageFileWriter`](/api/rx-plugin-storage/interfaces/StorageFileWriter.md)&gt;

---

### readBlob() \{#readblob\}

```ts
readBlob(filePath): Promise<Blob>;
```

Defined in: [rx-plugin-storage/src/filesystem/storage-filesystem.ts:111](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/filesystem/storage-filesystem.ts#L111)

读取文件的完整内容。

#### Parameters

| Parameter  | Type     |
| ---------- | -------- |
| `filePath` | `string` |

#### Returns

`Promise`&lt;`Blob`&gt;

#### Remarks

**不保证读写隔离**：并发写入期间的返回值只承诺「读到某个字节序列」，
既可能是旧内容、新内容，也可能是两者的拼接。OPFS 后端在 File System snapshot
失效时会抛错，桌面后端按帧读取则会读到撕裂内容 —— 接口只取二者的交集，
调用方不得依赖强的那一侧，否则换后端就会静默出错。

因此串行化由服务层的路径锁负责，而不是靠这里。需要先读后写的调用方仍应用
[StorageFilesystem.openRead](#openread) 转存到临时文件，不要把返回值当长期快照留着。

---

### removeDirectory() \{#removedirectory\}

```ts
removeDirectory(directoryPath): Promise<void>;
```

Defined in: [rx-plugin-storage/src/filesystem/storage-filesystem.ts:85](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/filesystem/storage-filesystem.ts#L85)

递归删除目录；目录不存在时静默返回。

#### Parameters

| Parameter       | Type     |
| --------------- | -------- |
| `directoryPath` | `string` |

#### Returns

`Promise`&lt;`void`&gt;

---

### removeFile() \{#removefile\}

```ts
removeFile(filePath): Promise<void>;
```

Defined in: [rx-plugin-storage/src/filesystem/storage-filesystem.ts:125](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/filesystem/storage-filesystem.ts#L125)

删除文件；文件不存在时静默返回。

#### Parameters

| Parameter  | Type     |
| ---------- | -------- |
| `filePath` | `string` |

#### Returns

`Promise`&lt;`void`&gt;

---

### supportsDirectoryMove() \{#supportsdirectorymove\}

```ts
supportsDirectoryMove(directoryPath): Promise<boolean>;
```

Defined in: [rx-plugin-storage/src/filesystem/storage-filesystem.ts:139](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/filesystem/storage-filesystem.ts#L139)

判断目录是否支持原生移动；目录不存在时抛出 NotFound。

#### Parameters

| Parameter       | Type     |
| --------------- | -------- |
| `directoryPath` | `string` |

#### Returns

`Promise`&lt;`boolean`&gt;

---

### supportsFileMove() \{#supportsfilemove\}

```ts
supportsFileMove(filePath): Promise<boolean>;
```

Defined in: [rx-plugin-storage/src/filesystem/storage-filesystem.ts:133](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/filesystem/storage-filesystem.ts#L133)

判断文件是否支持原生移动。

#### Parameters

| Parameter  | Type     |
| ---------- | -------- |
| `filePath` | `string` |

#### Returns

`Promise`&lt;`boolean`&gt;

#### Remarks

文件不存在时抛出 NotFound —— 调用方据此在重命名前置检查里发现源文件已消失。
