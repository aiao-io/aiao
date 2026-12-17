# rx-plugin-storage

> Implements: [US-502 Storage 插件](https://github.com/aiao-io/aiao/blob/main/requirements/stories/plugin/US-502-storage-plugin.md)、[US-504 Electron 本地文件存储](https://github.com/aiao-io/aiao/blob/main/requirements/stories/plugin/US-504-electron-local-file-storage.md)

AiaoRX 文件存储插件：文件元数据写入 AiaoRX，文件内容写入可替换的文件系统后端。

- **浏览器**（默认）—— 内容落在 Origin Private File System（OPFS）。
- **Electron 桌面**（`@aiao/rx-plugin-storage/desktop`）—— 内容落在应用数据目录下的原生文件，与桌面 SQLite 库（US-207）同属一个备份域。

## 能力范围

- 上传、覆盖、读取、删除和按目录清理文件
- 创建、列出和重命名目录
- 重命名文件
- 从远程 URL 拉取并永久缓存到 OPFS
- 通过 `Blob` URL 预览或下载文件
- 通过 AiaoRX 查询、监听文件元数据
- 对文件体与元数据的跨存储更新执行补偿回滚

以下能力尚未实现：

- 自定义 `rx-file://` 协议或 `file://` URL
- stale-while-revalidate、ETag、TTL 或远程版本协商
- 缩略图生成和多级加载链路
- LRU 淘汰、流式分块上传和断点续传
- 跨设备文件体同步

## 数据模型

```ts
interface StorageFileMeta {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  opfsPath: string;
  contentVersion: number;
  createdAt: Date;
  updatedAt: Date;
}
```

- `opfsPath` 是相对于插件 `rootDir` 的路径。
- `contentVersion` 在覆盖写入或远程缓存更新时递增。
- 文件名和目录名只允许单个合法路径段；`/`、`\\`、空段、`.`、`..` 和首尾空格会被拒绝，不会被静默改写。

## 公开 API

```ts
interface AiaoRxStoragePluginOptions {
  rootDir?: string;
  previewLimitBytes?: number;
  /** 文件系统后端工厂；省略即 OPFS。 */
  filesystem?: StorageFilesystemFactory;
}

interface UploadOptions {
  path?: string;
  overwrite?: boolean;
}

interface FetchRemoteOptions {
  url: string;
  mimeType?: string;
  signal?: AbortSignal;
}

interface RenameOptions {
  overwrite?: boolean;
}

class AiaoRxFileStorage {
  readonly activeObjectUrlCount: number;

  init(): Promise<void>;

  upload(file: File, options?: UploadOptions): Promise<StorageFileMeta>;
  read(fileId: string): Promise<Blob>;
  fetch(opfsPath: string, options: FetchRemoteOptions): Promise<Blob>;

  preview(fileId: string): Promise<StoragePreviewResult>;
  createObjectUrl(fileId: string): Promise<string>;
  revokeObjectUrl(url: string): void;
  download(fileId: string, options?: { suggestedName?: string }): Promise<void>;

  getMeta(fileId: string): Promise<StorageFileMeta | null>;
  list(options?: { path?: string; recursive?: boolean }): Promise<StorageFileMeta[]>;
  listEntries(options?: { path?: string }): Promise<StorageBrowserEntry[]>;
  watch(fileId: string): Observable<StorageFileMeta | null>;

  createDirectory(name: string, options?: { path?: string }): Promise<string>;
  rename(fileId: string, newName: string, options?: RenameOptions): Promise<StorageFileMeta>;
  renameDirectory(directoryPath: string, newName: string, options?: RenameOptions): Promise<string>;
  delete(fileId: string): Promise<void>;
  clear(path?: string): Promise<void>;

  destroy(): Promise<void>;
}
```

`db.storage` **只在连接期间存在**：安装前与断开连接后都是 `undefined`。插件声明 `lifecycle: 'scoped'`，
建服务、挂 `db.storage`、注册 metadata 实体三步各占一条作用域条目，`disconnectAll()` 时逆序退回——
先摘实体、再摘属性、最后等 storage 排空写任务。重新 `connect()` 会建一个全新的服务实例，
旧实例上取得的对象 URL 与句柄不再有效。

`list()` 的目录语义：

- 省略 `path` — 返回整库全部文件元数据（跨目录）。
- 指定 `path` — 只返回该目录的**直属**文件；`''` 与 `'/'` 等价，都表示根目录。
- 指定 `path` + `recursive: true` — 连同子目录一并返回。

`listEntries()` 只看直属层级，同时返回直属文件和子目录。

`fetch()` 的缓存键是规范化后的 `opfsPath`：

- 已有缓存时直接返回 OPFS 文件，不发网络请求。
- 同一路径并发请求共享一个 in-flight 请求。
- 非 2xx、离线、Abort 或 MIME 缺失不会污染现有缓存。
- 请求失败时（含响应头已通过、本地临时文件却打不开写流）会先取消未消费的响应体再抛出原始错误，不留后台下载。
- 这是永久缓存，不包含自动刷新策略。

## 错误类型

```ts
StorageInvalidPathError;
StorageConflictError;
StorageUnavailableError;
StoragePreviewLimitError;
StorageOfflineError;
StorageFetchError;
StorageMimeTypeMissingError;

// 后端（文件系统 / 宿主）来源的失败，带稳定错误码
class StorageBackendError extends Error {
  readonly code: StorageBackendErrorCode;
  readonly detail?: unknown;
}

type StorageBackendErrorCode =
  | 'backend_unavailable'
  | 'invalid_physical_name'
  | 'name_too_long'
  | 'permission_denied'
  | 'disk_full'
  | 'write_aborted'
  | 'adapter_mismatch'
  | 'backend_internal_error';
```

调用方应按错误类型处理，不要匹配英文错误消息。跨 IPC 的失败按 `code` 判别 —— 结构化克隆不保留原型，`instanceof` 在 renderer 侧不成立；原始原因经 `detail` 透出。

当主操作失败且补偿回滚也失败时，服务会抛 `AggregateError`，其中第一个错误仍是原始失败原因。

## 使用方式

```ts
import { aiaoRxPluginStorage } from '@aiao/rx-plugin-storage';

rx.use(aiaoRxPluginStorage, {
  rootDir: 'files',
  previewLimitBytes: 50 * 1024 * 1024
});

await rx.storage.init();

const meta = await rx.storage.upload(file, {
  path: '/avatars',
  overwrite: true
});

const preview = await rx.storage.preview(meta.id);
try {
  image.src = preview.url;
} finally {
  preview.dispose();
}
```

远程缓存：

```ts
const blob = await rx.storage.fetch('images/avatar.png', {
  url: 'https://static.example.com/avatar.png',
  signal: abortController.signal
});
```

## 桌面后端（Electron）

```ts
import { aiaoRxPluginStorage } from '@aiao/rx-plugin-storage';
import { createDesktopStorageFilesystem } from '@aiao/rx-plugin-storage/desktop';

rx.use(aiaoRxPluginStorage, {
  rootDir: 'files',
  filesystem: createDesktopStorageFilesystem()
});
```

- 文件内容落在主进程解析的应用数据目录下（示例应用为 `userData/rx-files`），**不经过 OPFS**；拷贝该目录即完整带走文件与数据库。
- 走 US-207 已有的那条 host 通道，**不新增 preload 方法**。读写按 4 MiB 分帧，内容不整块进 JS 堆。
- 写入是原子的：临时文件 → `fsync` → `rename`。会话关闭或窗口销毁会中止未提交的写入并删掉临时文件。
- 路径锁由 host 仲裁，跨窗口串行化不依赖 WebView 的 Web Locks。
- 启用前校验 `sync.local.adapter` 必须是桌面 SQLite 适配器；不匹配即抛 `StorageBackendError('adapter_mismatch')`，**不降级、不静默接受**——否则 metadata 与文件又回到两个备份域。

### 与 OPFS 后端的唯一行为分歧

逻辑名到物理文件名走确定性可逆编码（`%XX` 转义 Windows 非法字符、结尾空格与点、保留设备名）。**编码后单个路径分段超过 255 UTF-8 字节即抛 `StorageBackendError('name_too_long')`**，同名操作在 OPFS 后端仍会成功。

不做哈希截断是有意的：`listEntries()` 与目录拷贝要从磁盘上的物理名回推逻辑名，截断不可逆，一旦引入就再也读不回原名。宁可在写入时当场失败，也不要写进去以后读不出来。

## 运行要求

- `rx.config.sync.local.adapter` 必须存在，元数据必须落到本地适配器。
- 浏览器后端要求运行环境支持 `navigator.storage.getDirectory()`；桌面后端要求 preload 注入的 host 桥接可用。
- `showSaveFilePicker` 可用时 `download()` 使用文件选择器；否则回退到临时 `<a download>`。
- `watch()` 监听本插件触发的元数据变化，不监视其他代码绕过插件直接改动文件的行为。
- 断开连接会回收本实例创建的全部对象 URL（宿主释放作用域时调用服务的 `destroy()`）。

## 一致性策略

文件系统后端与 AiaoRX 不共享事务。插件采用补偿日志维持用户可见一致性：

- 写入失败：恢复旧文件，或删除本次新建的孤儿文件。
- 元数据创建/更新失败：恢复对应文件体。
- 删除文件失败：重建已删除的元数据。
- 文件或目录重命名失败：按逆序恢复元数据、目标文件和本次新建目录。
- 复制式目录重命名（后端不支持原生目录 move 时）在删除源目录时半途失败：递归删除没有失败原子性，源目录可能已删掉一部分，
  此时先用目标里的完整副本补齐源目录、确认每个已登记文件回到原路径，再按上一条撤回；补不齐时不删任何副本——
  目标与元数据保持重命名后的状态，被覆盖的旧目标留在备份目录，抛出的 `AggregateError` 消息点名这些路径。

这不是跨进程的分布式事务。同一路径的并发修改由路径锁串行化：浏览器后端用 Web Locks（同 origin 内跨标签页有效），桌面后端用 host 仲裁的锁（跨窗口有效）。跨**应用实例**（各自独立进程、各自的 host）仍无保护。

## 与数据库备份的关系

数据库备份（[US-217](https://github.com/aiao-io/aiao/blob/main/requirements/stories/adapter/US-217-local-database-backup-restore.md) 的 `adapter.backup()` 与恢复）**不包含本插件存放的文件体**：归档只装数据库，结果与 manifest 的 `scope` 恒为 `{ database: 'included', externalFiles: 'excluded' }`。恢复一份归档只带回文件的元数据，文件体须另行备份与恢复——浏览器后端在 OPFS 的 `rootDir` 下，桌面后端在文件宿主根目录（示例应用为 `userData/rx-files`）下。只恢复数据库时，元数据指向的文件体在新位置并不存在。

桌面后端「与桌面 SQLite 库同属一个备份域」说的是两者都落在应用数据目录里、可以一并处理，不是说数据库归档会带上文件。

## 与分支、提交和恢复的关系

文件**不随版本走**。`StorageFileMeta` 声明了 `log: false`，它的写不产生变更日志，于是：

- 切换分支不动它，所有分支看到同一份元数据与同一份文件内容；
- 撤销 / 重做不回退文件；
- 装了工作树插件时，文件的增删改不进 `status()` / `diff()` / `commit()`，`restore()` 也不会把文件带回旧版本；
- 覆盖写与删除对所有分支、所有历史提交里引用这个文件的行同时生效。

需要随版本回溯的附件，在应用层按**不可变**方式使用：新内容写到新路径，不覆盖、不删除，业务行只存路径或文件 id。
这样历史提交与其他分支里的行引用的仍是当时的那份内容。

## 开发命令

```bash
pnpm  nx run rx-plugin-storage:typecheck
pnpm  nx run rx-plugin-storage:lint --max-warnings=0
pnpm  nx test rx-plugin-storage --run --browser.enabled=false --coverage.enabled=false
pnpm  nx run rx-plugin-storage:test-browser --run --coverage.enabled=false
pnpm  nx run rx-plugin-storage:build
```

## Fileoverview

AiaoRx Storage 插件
文件存储插件，基于 Origin Private File System (OPFS) 提供文件存储能力

主要功能：

- 文件上传下载（upload/download）
- 文件预览和对象 URL（preview/createObjectUrl）
- 文件和目录管理（list/createDirectory/rename/delete）
- 文件元数据管理（StorageFileMeta 实体）

## Classes

| Class                                                                                          | Description                                                                                                                       |
| ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| [AiaoRxFileStorage](/api/rx-plugin-storage/classes/AiaoRxFileStorage.md)                       | 用 [StorageFilesystem](/api/rx-plugin-storage/interfaces/StorageFilesystem.md) 保存文件、用 AiaoRx 保存 metadata 的文件存储服务。 |
| [AiaoRxPluginStorage](/api/rx-plugin-storage/classes/AiaoRxPluginStorage.md)                   | 把 [AiaoRxFileStorage](/api/rx-plugin-storage/classes/AiaoRxFileStorage.md) 安装到单个 AiaoRx 实例的插件生命周期对象。            |
| [ObjectUrlRegistry](/api/rx-plugin-storage/classes/ObjectUrlRegistry.md)                       | 统一管理对象 URL 的创建与回收。                                                                                                   |
| [OpfsStorageFilesystem](/api/rx-plugin-storage/classes/OpfsStorageFilesystem.md)               | 把文件内容写进浏览器 OPFS 的默认后端。                                                                                            |
| [StorageBackendError](/api/rx-plugin-storage/classes/StorageBackendError.md)                   | 文件后端或桌面 host 侧的失败。                                                                                                    |
| [StorageConflictError](/api/rx-plugin-storage/classes/StorageConflictError.md)                 | 写操作命中已存在目标且未允许 overwrite 时抛出。                                                                                   |
| [StorageDestroyedError](/api/rx-plugin-storage/classes/StorageDestroyedError.md)               | 在 storage service 已进入销毁流程后调用公开 API 时抛出。                                                                          |
| [StorageFetchError](/api/rx-plugin-storage/classes/StorageFetchError.md)                       | 远程请求成功送达但返回非 2xx 时抛出。                                                                                             |
| [StorageFetchUrlConflictError](/api/rx-plugin-storage/classes/StorageFetchUrlConflictError.md) | 同一 `opfsPath` 上已有一个**指向别的 URL** 的 fetch 正在进行。                                                                    |
| [StorageFileMeta](/api/rx-plugin-storage/classes/StorageFileMeta.md)                           | OPFS 文件对应的持久化 metadata 实体。                                                                                             |
| [StorageInvalidPathError](/api/rx-plugin-storage/classes/StorageInvalidPathError.md)           | 路径不是本次操作的合法目标时抛出。                                                                                                |
| [StorageMimeTypeMissingError](/api/rx-plugin-storage/classes/StorageMimeTypeMissingError.md)   | HTTP 响应成功但既未传 `options.mimeType` 也无 `Content-Type` 响应头时抛出。                                                       |
| [StorageOfflineError](/api/rx-plugin-storage/classes/StorageOfflineError.md)                   | 远程资源不可达时抛出。                                                                                                            |
| [StoragePreviewLimitError](/api/rx-plugin-storage/classes/StoragePreviewLimitError.md)         | 文件超过预览字节上限时抛出。                                                                                                      |
| [StorageUnavailableError](/api/rx-plugin-storage/classes/StorageUnavailableError.md)           | 当前环境或 AiaoRx 配置无法提供 storage 依赖时抛出。                                                                               |

## Interfaces

| Interface                                                                                     | Description                                                |
| --------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| [AiaoRxStoragePluginOptions](/api/rx-plugin-storage/interfaces/AiaoRxStoragePluginOptions.md) | Storage 插件安装选项。                                     |
| [CreateDirectoryOptions](/api/rx-plugin-storage/interfaces/CreateDirectoryOptions.md)         | 目录创建选项。                                             |
| [DownloadOptions](/api/rx-plugin-storage/interfaces/DownloadOptions.md)                       | 文件下载选项。                                             |
| [FetchRemoteOptions](/api/rx-plugin-storage/interfaces/FetchRemoteOptions.md)                 | 远程拉取选项。                                             |
| [ListOptions](/api/rx-plugin-storage/interfaces/ListOptions.md)                               | metadata 列表查询选项。                                    |
| [RenameOptions](/api/rx-plugin-storage/interfaces/RenameOptions.md)                           | 文件或目录重命名选项。                                     |
| [StorageDirectoryEntry](/api/rx-plugin-storage/interfaces/StorageDirectoryEntry.md)           | 浏览目录时返回的子目录条目。                               |
| [StorageFileEntry](/api/rx-plugin-storage/interfaces/StorageFileEntry.md)                     | 浏览目录时返回的文件条目。                                 |
| [StorageFilesystem](/api/rx-plugin-storage/interfaces/StorageFilesystem.md)                   | 存储插件依赖的最小文件系统能力集合。                       |
| [StorageFilesystemContext](/api/rx-plugin-storage/interfaces/StorageFilesystemContext.md)     | 创建后端实例时可见的宿主信息。                             |
| [StorageFilesystemEntry](/api/rx-plugin-storage/interfaces/StorageFilesystemEntry.md)         | 目录条目：只暴露服务层用得到的名称与类型，不泄漏底层句柄。 |
| [StorageFileWriter](/api/rx-plugin-storage/interfaces/StorageFileWriter.md)                   | 单个文件的写入句柄。                                       |
| [StoragePreviewResult](/api/rx-plugin-storage/interfaces/StoragePreviewResult.md)             | 可显式释放的文件预览结果。                                 |
| [UploadOptions](/api/rx-plugin-storage/interfaces/UploadOptions.md)                           | 文件上传选项。                                             |

## Type Aliases

| Type Alias                                                                                  | Description                                                                                                             |
| ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| [StorageBackendErrorCode](/api/rx-plugin-storage/type-aliases/StorageBackendErrorCode.md)   | 后端（含桌面 host）失败的稳定判别码。                                                                                   |
| [StorageBrowserEntry](/api/rx-plugin-storage/type-aliases/StorageBrowserEntry.md)           | [AiaoRxFileStorage.listEntries](/api/rx-plugin-storage/classes/AiaoRxFileStorage.md#listentries) 返回的目录或文件条目。 |
| [StorageFilesystemFactory](/api/rx-plugin-storage/type-aliases/StorageFilesystemFactory.md) | 按存储根目录创建后端实例的工厂。                                                                                        |

## Variables

| Variable                                                                                       | Description                                                                                                                           |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| [aiaoRxPluginStorage](/api/rx-plugin-storage/variables/aiaoRxPluginStorage.md)                 | AiaoRx Storage 插件工厂。                                                                                                             |
| [createOpfsStorageFilesystem](/api/rx-plugin-storage/variables/createOpfsStorageFilesystem.md) | 创建 OPFS 后端；这是 storage 插件的默认 [StorageFilesystemFactory](/api/rx-plugin-storage/type-aliases/StorageFilesystemFactory.md)。 |
| [rxStorage](/api/rx-plugin-storage/variables/rxStorage.md)                                     | [aiaoRxPluginStorage](/api/rx-plugin-storage/variables/aiaoRxPluginStorage.md) 的兼容别名。                                           |

## Functions

| Function                                                                                         | Description                                            |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| [getDirectoryPathFromOpfsPath](/api/rx-plugin-storage/functions/getDirectoryPathFromOpfsPath.md) | 返回 OPFS 相对路径所在的 storage 绝对目录。            |
| [getFileNameFromOpfsPath](/api/rx-plugin-storage/functions/getFileNameFromOpfsPath.md)           | 返回 OPFS 相对路径的最后一个路径段。                   |
| [isOpfsPathInDirectory](/api/rx-plugin-storage/functions/isOpfsPathInDirectory.md)               | 判断文件是否直属于指定目录。                           |
| [isOpfsPathInsideDirectory](/api/rx-plugin-storage/functions/isOpfsPathInsideDirectory.md)       | 判断文件是否位于指定目录或其任意子目录中。             |
| [isStorageNotFoundError](/api/rx-plugin-storage/functions/isStorageNotFoundError.md)             | 判断错误是否表示「目标不存在」。                       |
| [joinDirectoryAndFileName](/api/rx-plugin-storage/functions/joinDirectoryAndFileName.md)         | 连接 storage 目录和文件名，返回 OPFS 相对路径。        |
| [joinDirectoryPath](/api/rx-plugin-storage/functions/joinDirectoryPath.md)                       | 连接父目录和子目录名，返回 storage 绝对路径。          |
| [normalizeDirectoryPath](/api/rx-plugin-storage/functions/normalizeDirectoryPath.md)             | 把目录路径规范化为以 `/` 开头且不带结尾 `/` 的形式。   |
| [normalizeRelativeOpfsPath](/api/rx-plugin-storage/functions/normalizeRelativeOpfsPath.md)       | 把 storage 路径规范化为不带开头 `/` 的 OPFS 相对路径。 |
| [toAbsoluteStoragePath](/api/rx-plugin-storage/functions/toAbsoluteStoragePath.md)               | 把 OPFS 相对路径转换成以 `/` 开头的 storage 绝对路径。 |
