# @aiao/rx-plugin-storage

`@aiao/rx-plugin-storage` 提供了在浏览器中管理文件的能力，使用 [OPFS (Origin Private File System)](https://developer.mozilla.org/en-US/docs/Web/API/File_System_API/Origin_private_file_system) 存储文件内容，配合 AiaoRX 管理文件元数据（名称、大小、类型、路径等）。

## 安装

```bash npm2yarn
npm install @aiao/rx @aiao/rx-plugin-storage
```

## 核心概念

### 文件存储层

- **OPFS**: 存储文件二进制内容，高性能本地读写，完全私有，不暴露给用户
- **AiaoRX (`StorageFileMeta`)**: 存储文件元数据，可以查询，变化经 `rx.storage.watch()` 监听；不写变更日志，不随版本走（见[与分支、提交和恢复的关系](#与分支提交和恢复的关系)）

### 插件接口

Storage 插件实现 `IAiaoRxPlugin` 接口，通过 `rx.use()` 注册，安装后 `rx.storage` 即可用。

## 基础使用

### 注册插件

```typescript
import { AiaoRx, SyncType } from '@aiao/rx';
import { rxStorage } from '@aiao/rx-plugin-storage';

const rx = new AiaoRx({
  dbName: 'myapp',
  entities: [Todo],
  sync: { local: { adapter: 'wa-sqlite' }, type: SyncType.None }
});

rx.use(rxStorage);
await rx.connect('wa-sqlite');
await rx.storage.init();
```

### 配置选项

```typescript
rx.use(rxStorage, {
  rootDir: 'uploads', // OPFS 根目录，默认 'files'
  previewLimitBytes: 10 * 1024 * 1024 // 预览文件大小限制，默认 50MB
});
```

## 桌面端（原生文件系统）

桌面场景下（US-504 Electron / US-505 Tauri），插件可以把文件内容写进宿主的**应用数据目录**（Electron 主进程 node:fs / Tauri Rust 文件宿主），而不是 WebView 的 OPFS——这样文件本体与 `StorageFileMeta` 所在的桌面 SQLite 库（[Electron 适配器](../../adapters/electron.md) / [Tauri 适配器](../../adapters/tauri.md)）落在**同一个备份域**：拷贝应用数据目录即可完整带走 metadata 与文件内容。

### 启用

从 `@aiao/rx-plugin-storage/desktop` 子路径导入工厂，经插件选项 `filesystem` 注入：

```typescript
import { rxStorage } from '@aiao/rx-plugin-storage';
import { createDesktopStorageFilesystem } from '@aiao/rx-plugin-storage/desktop';

rx.use(rxStorage, {
  rootDir: 'uploads',
  filesystem: createDesktopStorageFilesystem()
});
```

- Electron 侧**不传** `transport`：与桌面适配器共用 preload 暴露的同一条 host 通道（`__aiaoRxDesktopHost__` 的 `request` / `subscribe`），不新增 preload 方法；Tauri 侧传入应用自己的 transport（`createDesktopStorageFilesystem({ transport })`）。
- `./desktop` 只经子路径导出，**不从主入口再导出**：主入口要能安全打进浏览器 bundle，而桌面后端依赖 host 传输层。
- 工厂被调用时立刻校验本地适配器：`sync.local.adapter` 不是桌面适配器（`sqlite-electron` / `sqlite-tauri`）时抛 `StorageBackendError('adapter_mismatch', …)` 拒绝启用，**不降级回 OPFS**——「文件在原生目录、meta 在 webview 存储」的备份域撕裂组合被禁止。
- 物理文件位于应用数据目录内的专用存储根（Tauri 侧为 `<appDataDir>/rx-files/`，与 SQLite 的 `rx-data/` 同级）。

### 与浏览器 OPFS 档的差异

| 维度     | 浏览器 OPFS（默认） | 桌面原生                                                                                     |
| -------- | ------------------- | -------------------------------------------------------------------------------------------- |
| 内容落点 | WebView 的 OPFS     | 应用数据目录内的存储根                                                                       |
| 锁仲裁   | Web Locks（同源锁） | host 侧仲裁（跨窗口成立，后端提供 `lockBackend`，构造期断言其存在）                          |
| 大文件   | 流式落盘            | 分帧流式（单帧 `DESKTOP_HOST_MAX_FILE_CHUNK_BYTES`），临时文件 + rename 原子替换，无半写文件 |
| 路径     | 逻辑名直接可用      | 逻辑名→物理名确定性编码（NTFS 保留名 / 非法字符），路径逃逸由 host 二次校验                  |
| MIME     | 浏览器按扩展名推断  | 原生文件无 MIME 概念；`read()` 以 metadata 的 `mimeType` 为权威重新贴 type                   |

API 面不变：`AiaoRxFileStorage` 的**全部**公开方法（`upload` / `read` / `download` / `preview` / `list` / `listEntries` / `createDirectory` / `rename` / `renameDirectory` / `delete` / `clear` / `getMeta` / `watch` 等）在桌面后端可直接使用，行为与 OPFS 后端一致。

## API

### 上传文件

```typescript
const file = new File(['Hello World'], 'hello.txt', { type: 'text/plain' });

// 上传到根目录
const meta = await rx.storage.upload(file);

// 上传到指定目录
const meta = await rx.storage.upload(file, { path: 'documents' });

// 覆盖已存在的文件
const meta = await rx.storage.upload(file, { overwrite: true });
```

### 读取文件

```typescript
// 返回 Blob
const blob = await rx.storage.read(meta.id);
```

### 下载文件

```typescript
// 触发浏览器下载（优先使用 showSaveFilePicker，回退到 <a> 标签）
await rx.storage.download(meta.id);

// 指定下载文件名
await rx.storage.download(meta.id, { suggestedName: 'custom-name.txt' });
```

### 预览文件

```typescript
// 创建预览（返回临时 Object URL，含 dispose 方法）
const preview = await rx.storage.preview(meta.id);
console.log(preview.url); // blob:http://...
console.log(preview.type); // 'text/plain'

// 使用后释放
preview.dispose();
```

### Object URL 管理

```typescript
// 手动创建 Object URL
const url = await rx.storage.createObjectUrl(meta.id);

// 使用后手动释放
rx.storage.revokeObjectUrl(url);
```

### 列出文件

```typescript
// 获取所有文件元数据
const files = await rx.storage.list();

// 列出指定目录下的文件（不含子目录）
const files = await rx.storage.list({ path: '/documents' });
```

### 浏览目录条目

```typescript
// 列出目录内的文件和子目录（树状浏览）
const entries = await rx.storage.listEntries({ path: '/' });

for (const entry of entries) {
  if (entry.kind === 'directory') {
    console.log('目录:', entry.name, entry.path);
  } else {
    console.log('文件:', entry.name, entry.meta.size);
  }
}
```

### 创建目录

```typescript
const dirPath = await rx.storage.createDirectory('images');
const nested = await rx.storage.createDirectory('2024', { path: '/images' });
```

### 重命名

```typescript
// 重命名文件
const updated = await rx.storage.rename(meta.id, 'new-name.txt');

// 重命名目录
const newPath = await rx.storage.renameDirectory('/images', 'photos');
```

### 删除文件

```typescript
await rx.storage.delete(meta.id);
```

### 清空存储

```typescript
// 清空所有文件
await rx.storage.clear();

// 清空指定目录下的所有文件
await rx.storage.clear('/documents');
```

### 获取元数据

```typescript
const meta = await rx.storage.getMeta(fileId);
console.log(meta?.name, meta?.size, meta?.mimeType, meta?.opfsPath);
```

### 响应式监听

```typescript
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

rx.storage
  .watch(fileId)
  .pipe(takeUntilDestroyed())
  .subscribe(meta => {
    if (meta) {
      console.log('文件更新:', meta.name, meta.size);
    } else {
      console.log('文件已删除');
    }
  });
```

## StorageFileMeta 实体

文件元数据保存在 `StorageFileMeta` 实体中，字段如下：

| 字段             | 类型    | 说明                          |
| :--------------- | :------ | :---------------------------- |
| `id`             | string  | 实体主键（继承自 EntityBase） |
| `name`           | string  | 文件名                        |
| `mimeType`       | string  | MIME 类型                     |
| `size`           | number  | 文件字节大小                  |
| `opfsPath`       | string  | OPFS 内相对路径（唯一索引）   |
| `contentVersion` | integer | 内容版本号，每次写入+1        |

## 与分支、提交和恢复的关系

文件**不随版本走**。`StorageFileMeta` 声明了 `log: false`，它的写不产生变更日志，于是：

- 切换分支不动它，所有分支看到同一份元数据与同一份文件内容；
- 撤销 / 重做不回退文件；
- 装了工作树插件时，文件的增删改不进 `status()` / `diff()` / `commit()`，`restore()` 也不会把文件带回旧版本；
- 覆盖写与删除对所有分支、所有历史提交里引用这个文件的行同时生效；
- 只读检出位（工作树插件的 `checkouts`）里，`StorageFileMeta` 是打开那一刻的元数据，不随检出的分支或提交；文件本身不进快照，按路径读到的是读取时的当前内容。界面上要标「不随版本」。

需要随版本回溯的附件，在应用层按**不可变**方式使用：新内容写到新路径，不覆盖、不删除，业务行只存路径或文件 id。
这样历史提交与其他分支里的行引用的仍是当时的那份内容。

## 路径规范

- 路径分隔符统一为 `/`
- 目录路径格式：`/documents/2024`
- 文件路径格式：`documents/2024/report.pdf`（相对路径，无前导 `/`）
- 根目录：`/`

## 框架集成示例

### Angular

```typescript
import { useAiaoRx } from '@aiao/rx-angular';
import { toSignal } from '@angular/core/rxjs-interop';

@Component({
  template: `
    <input (change)="upload($event)" type="file" />
    <p>文件名: {{ meta()?.name }}</p>
  `
})
export class FileUploadComponent {
  private rx = useAiaoRx();
  meta = toSignal(this.rx.storage.watch(this.fileId));

  async upload(event: Event) {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (file) {
      await this.rx.storage.upload(file, { path: 'uploads' });
    }
  }
}
```

### React

```tsx
import { useAiaoRx } from '@aiao/rx-react';
import { useState } from 'react';

function FileUpload() {
  const rx = useAiaoRx();
  const [meta, setMeta] = useState(null);

  const upload = async event => {
    const file = event.target.files?.[0];
    if (file) {
      const result = await rx.storage.upload(file, { path: 'uploads' });
      setMeta(result);
    }
  };

  return (
    <div>
      <input type="file" onChange={upload} />
      {meta && <p>文件名: {meta.name}</p>}
    </div>
  );
}
```

### Vue

```vue
<script setup>
import { useAiaoRx } from '@aiao/rx-vue';
import { ref } from 'vue';

const rx = useAiaoRx();
const meta = ref(null);

const upload = async event => {
  const file = event.target.files?.[0];
  if (file) {
    meta.value = await rx.storage.upload(file, { path: 'uploads' });
  }
};
</script>

<template>
  <input @change="upload" type="file" />
  <p v-if="meta">文件名: {{ meta.name }}</p>
</template>
```

## 注意事项

- **必须先连接本地适配器**：Storage 插件依赖 `rx.config.sync.local` 适配器（SQLite 或 PGlite），确保先调用 `rx.connect('<本地适配器名>')`
- **必须调用 `init()`**：插件注册后需显式调用 `rx.storage.init()`，`install()` 方法不可 `await`
- **OPFS 浏览器兼容性**：Chrome 86+、Safari 15.2+、Firefox 111+ 支持 OPFS；OPFS 数据仅在同源下可访问
- **Object URL 需要手动释放**：`createObjectUrl()` 返回的 URL 使用后需调用 `revokeObjectUrl()` 释放内存；`preview()` 返回的对象提供 `dispose()` 方法
- **预览大小限制**：默认 50MB，超出会抛出错误，可通过 `previewLimitBytes` 选项调整
- **元数据同步策略**：`StorageFileMeta` 实体自动被设置为 `SyncType.None`（本地专属），不会同步到远端
