# OpfsStorageFilesystem

Defined in: [rx-plugin-storage/src/filesystem/opfs-filesystem.ts:145](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/filesystem/opfs-filesystem.ts#L145)

把文件内容写进浏览器 OPFS 的默认后端。

## Implements

- [`StorageFilesystem`](/api/rx-plugin-storage/interfaces/StorageFilesystem.md)

## Constructors

### Constructor

```ts
new OpfsStorageFilesystem(rootDir): OpfsStorageFilesystem;
```

Defined in: [rx-plugin-storage/src/filesystem/opfs-filesystem.ts:153](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/filesystem/opfs-filesystem.ts#L153)

#### Parameters

| Parameter | Type     | Description                    |
| --------- | -------- | ------------------------------ |
| `rootDir` | `string` | 已规范化的存储根目录相对路径。 |

#### Returns

`OpfsStorageFilesystem`

## Properties

### lockBackend \{#lockbackend\}

```ts
readonly lockBackend: undefined = undefined;
```

Defined in: [rx-plugin-storage/src/filesystem/opfs-filesystem.ts:150](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/filesystem/opfs-filesystem.ts#L150)

OPFS 下的跨上下文串行化由浏览器 Web Locks 承担，无需后端提供实现。

#### Implementation of

[`StorageFilesystem`](/api/rx-plugin-storage/interfaces/StorageFilesystem.md).[`lockBackend`](/api/rx-plugin-storage/interfaces/StorageFilesystem.md#lockbackend)

## Methods

### directoryExists() \{#directoryexists\}

```ts
directoryExists(directoryPath): Promise<boolean>;
```

Defined in: [rx-plugin-storage/src/filesystem/opfs-filesystem.ts:166](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/filesystem/opfs-filesystem.ts#L166)

判断目录是否存在。

#### Parameters

| Parameter       | Type     |
| --------------- | -------- |
| `directoryPath` | `string` |

#### Returns

`Promise`&lt;`boolean`&gt;

#### Implementation of

[`StorageFilesystem`](/api/rx-plugin-storage/interfaces/StorageFilesystem.md).[`directoryExists`](/api/rx-plugin-storage/interfaces/StorageFilesystem.md#directoryexists)

---

### dispose() \{#dispose\}

```ts
dispose(): void;
```

Defined in: [rx-plugin-storage/src/filesystem/opfs-filesystem.ts:297](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/filesystem/opfs-filesystem.ts#L297)

释放缓存的句柄与连接；服务销毁时调用一次。

#### Returns

`void`

#### Implementation of

[`StorageFilesystem`](/api/rx-plugin-storage/interfaces/StorageFilesystem.md).[`dispose`](/api/rx-plugin-storage/interfaces/StorageFilesystem.md#dispose)

---

### ensureDirectory() \{#ensuredirectory\}

```ts
ensureDirectory(directoryPath): Promise<void>;
```

Defined in: [rx-plugin-storage/src/filesystem/opfs-filesystem.ts:161](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/filesystem/opfs-filesystem.ts#L161)

创建目录及其缺失的父目录；已存在时是空操作。

#### Parameters

| Parameter       | Type     |
| --------------- | -------- |
| `directoryPath` | `string` |

#### Returns

`Promise`&lt;`void`&gt;

#### Implementation of

[`StorageFilesystem`](/api/rx-plugin-storage/interfaces/StorageFilesystem.md).[`ensureDirectory`](/api/rx-plugin-storage/interfaces/StorageFilesystem.md#ensuredirectory)

---

### ensureRoot() \{#ensureroot\}

```ts
ensureRoot(): Promise<void>;
```

Defined in: [rx-plugin-storage/src/filesystem/opfs-filesystem.ts:156](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/filesystem/opfs-filesystem.ts#L156)

确保存储根目录存在；环境不支持时抛出 [StorageUnavailableError](/api/rx-plugin-storage/classes/StorageUnavailableError.md)。

#### Returns

`Promise`&lt;`void`&gt;

#### Implementation of

[`StorageFilesystem`](/api/rx-plugin-storage/interfaces/StorageFilesystem.md).[`ensureRoot`](/api/rx-plugin-storage/interfaces/StorageFilesystem.md#ensureroot)

---

### fileExists() \{#fileexists\}

```ts
fileExists(filePath): Promise<boolean>;
```

Defined in: [rx-plugin-storage/src/filesystem/opfs-filesystem.ts:210](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/filesystem/opfs-filesystem.ts#L210)

判断文件是否存在。

#### Parameters

| Parameter  | Type     |
| ---------- | -------- |
| `filePath` | `string` |

#### Returns

`Promise`&lt;`boolean`&gt;

#### Implementation of

[`StorageFilesystem`](/api/rx-plugin-storage/interfaces/StorageFilesystem.md).[`fileExists`](/api/rx-plugin-storage/interfaces/StorageFilesystem.md#fileexists)

---

### list() \{#list\}

```ts
list(directoryPath): AsyncGenerator<StorageFilesystemEntry>;
```

Defined in: [rx-plugin-storage/src/filesystem/opfs-filesystem.ts:201](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/filesystem/opfs-filesystem.ts#L201)

枚举目录的直属条目。

#### Parameters

| Parameter       | Type     |
| --------------- | -------- |
| `directoryPath` | `string` |

#### Returns

`AsyncGenerator`&lt;[`StorageFilesystemEntry`](/api/rx-plugin-storage/interfaces/StorageFilesystemEntry.md)&gt;

#### Remarks

返回**惰性**序列：服务层需要「先物化再删除」时会自行收集成数组，
实现方不必也不应提前物化。

#### Implementation of

[`StorageFilesystem`](/api/rx-plugin-storage/interfaces/StorageFilesystem.md).[`list`](/api/rx-plugin-storage/interfaces/StorageFilesystem.md#list)

---

### moveDirectory() \{#movedirectory\}

```ts
moveDirectory(fromPath, toPath): Promise<void>;
```

Defined in: [rx-plugin-storage/src/filesystem/opfs-filesystem.ts:287](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/filesystem/opfs-filesystem.ts#L287)

原生移动目录；仅在 [StorageFilesystem.supportsDirectoryMove](/api/rx-plugin-storage/interfaces/StorageFilesystem.md#supportsdirectorymove) 为真时调用。

#### Parameters

| Parameter  | Type     |
| ---------- | -------- |
| `fromPath` | `string` |
| `toPath`   | `string` |

#### Returns

`Promise`&lt;`void`&gt;

#### Implementation of

[`StorageFilesystem`](/api/rx-plugin-storage/interfaces/StorageFilesystem.md).[`moveDirectory`](/api/rx-plugin-storage/interfaces/StorageFilesystem.md#movedirectory)

---

### moveFile() \{#movefile\}

```ts
moveFile(fromPath, toPath): Promise<void>;
```

Defined in: [rx-plugin-storage/src/filesystem/opfs-filesystem.ts:272](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/filesystem/opfs-filesystem.ts#L272)

原生移动文件；仅在 [StorageFilesystem.supportsFileMove](/api/rx-plugin-storage/interfaces/StorageFilesystem.md#supportsfilemove) 为真时调用。

#### Parameters

| Parameter  | Type     |
| ---------- | -------- |
| `fromPath` | `string` |
| `toPath`   | `string` |

#### Returns

`Promise`&lt;`void`&gt;

#### Implementation of

[`StorageFilesystem`](/api/rx-plugin-storage/interfaces/StorageFilesystem.md).[`moveFile`](/api/rx-plugin-storage/interfaces/StorageFilesystem.md#movefile)

---

### openRead() \{#openread\}

```ts
openRead(filePath): Promise<ReadableStream<Uint8Array<ArrayBufferLike>>>;
```

Defined in: [rx-plugin-storage/src/filesystem/opfs-filesystem.ts:238](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/filesystem/opfs-filesystem.ts#L238)

打开文件的读取流；文件不存在时抛出 NotFound。

#### Parameters

| Parameter  | Type     |
| ---------- | -------- |
| `filePath` | `string` |

#### Returns

`Promise`&lt;`ReadableStream`&lt;`Uint8Array`&lt;`ArrayBufferLike`&gt;&gt;&gt;

#### Remarks

读写隔离保证与 [StorageFilesystem.readBlob](/api/rx-plugin-storage/interfaces/StorageFilesystem.md#readblob) 相同 —— 也就是没有保证。

#### Implementation of

[`StorageFilesystem`](/api/rx-plugin-storage/interfaces/StorageFilesystem.md).[`openRead`](/api/rx-plugin-storage/interfaces/StorageFilesystem.md#openread)

---

### openWrite() \{#openwrite\}

```ts
openWrite(filePath): Promise<StorageFileWriter>;
```

Defined in: [rx-plugin-storage/src/filesystem/opfs-filesystem.ts:244](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/filesystem/opfs-filesystem.ts#L244)

打开文件的写入句柄，缺失的父目录一并创建。

#### Parameters

| Parameter  | Type     |
| ---------- | -------- |
| `filePath` | `string` |

#### Returns

`Promise`&lt;[`StorageFileWriter`](/api/rx-plugin-storage/interfaces/StorageFileWriter.md)&gt;

#### Implementation of

[`StorageFilesystem`](/api/rx-plugin-storage/interfaces/StorageFilesystem.md).[`openWrite`](/api/rx-plugin-storage/interfaces/StorageFilesystem.md#openwrite)

---

### readBlob() \{#readblob\}

```ts
readBlob(filePath): Promise<Blob>;
```

Defined in: [rx-plugin-storage/src/filesystem/opfs-filesystem.ts:224](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/filesystem/opfs-filesystem.ts#L224)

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
[StorageFilesystem.openRead](/api/rx-plugin-storage/interfaces/StorageFilesystem.md#openread) 转存到临时文件，不要把返回值当长期快照留着。

#### Implementation of

[`StorageFilesystem`](/api/rx-plugin-storage/interfaces/StorageFilesystem.md).[`readBlob`](/api/rx-plugin-storage/interfaces/StorageFilesystem.md#readblob)

---

### removeDirectory() \{#removedirectory\}

```ts
removeDirectory(directoryPath): Promise<void>;
```

Defined in: [rx-plugin-storage/src/filesystem/opfs-filesystem.ts:180](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/filesystem/opfs-filesystem.ts#L180)

递归删除目录；目录不存在时静默返回。

#### Parameters

| Parameter       | Type     |
| --------------- | -------- |
| `directoryPath` | `string` |

#### Returns

`Promise`&lt;`void`&gt;

#### Implementation of

[`StorageFilesystem`](/api/rx-plugin-storage/interfaces/StorageFilesystem.md).[`removeDirectory`](/api/rx-plugin-storage/interfaces/StorageFilesystem.md#removedirectory)

---

### removeFile() \{#removefile\}

```ts
removeFile(filePath): Promise<void>;
```

Defined in: [rx-plugin-storage/src/filesystem/opfs-filesystem.ts:250](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/filesystem/opfs-filesystem.ts#L250)

删除文件；文件不存在时静默返回。

#### Parameters

| Parameter  | Type     |
| ---------- | -------- |
| `filePath` | `string` |

#### Returns

`Promise`&lt;`void`&gt;

#### Implementation of

[`StorageFilesystem`](/api/rx-plugin-storage/interfaces/StorageFilesystem.md).[`removeFile`](/api/rx-plugin-storage/interfaces/StorageFilesystem.md#removefile)

---

### supportsDirectoryMove() \{#supportsdirectorymove\}

```ts
supportsDirectoryMove(directoryPath): Promise<boolean>;
```

Defined in: [rx-plugin-storage/src/filesystem/opfs-filesystem.ts:282](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/filesystem/opfs-filesystem.ts#L282)

判断目录是否支持原生移动；目录不存在时抛出 NotFound。

#### Parameters

| Parameter       | Type     |
| --------------- | -------- |
| `directoryPath` | `string` |

#### Returns

`Promise`&lt;`boolean`&gt;

#### Implementation of

[`StorageFilesystem`](/api/rx-plugin-storage/interfaces/StorageFilesystem.md).[`supportsDirectoryMove`](/api/rx-plugin-storage/interfaces/StorageFilesystem.md#supportsdirectorymove)

---

### supportsFileMove() \{#supportsfilemove\}

```ts
supportsFileMove(filePath): Promise<boolean>;
```

Defined in: [rx-plugin-storage/src/filesystem/opfs-filesystem.ts:267](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/filesystem/opfs-filesystem.ts#L267)

判断文件是否支持原生移动。

#### Parameters

| Parameter  | Type     |
| ---------- | -------- |
| `filePath` | `string` |

#### Returns

`Promise`&lt;`boolean`&gt;

#### Remarks

文件不存在时抛出 NotFound —— 调用方据此在重命名前置检查里发现源文件已消失。

#### Implementation of

[`StorageFilesystem`](/api/rx-plugin-storage/interfaces/StorageFilesystem.md).[`supportsFileMove`](/api/rx-plugin-storage/interfaces/StorageFilesystem.md#supportsfilemove)
