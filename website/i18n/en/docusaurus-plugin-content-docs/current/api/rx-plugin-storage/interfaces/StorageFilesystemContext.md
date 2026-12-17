# StorageFilesystemContext

Defined in: [rx-plugin-storage/src/filesystem/storage-filesystem.ts:155](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/filesystem/storage-filesystem.ts#L155)

创建后端实例时可见的宿主信息。

## Remarks

只带**后端选型需要判据的字段**，不传 AiaoRx 实例：接缝一旦能拿到整个实例，
后端就能绕过服务层直接读写库，两者的事务边界随即失去意义。

## Properties

### localAdapterName \{#localadaptername\}

```ts
readonly localAdapterName: string | undefined;
```

Defined in: [rx-plugin-storage/src/filesystem/storage-filesystem.ts:163](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/filesystem/storage-filesystem.ts#L163)

`sync.local` 配置的适配器名；未配置本地适配器时为 `undefined`。

#### Remarks

桌面后端据此拒绝「metadata 在浏览器存储、文件在原生目录」的错配组合 ——
那正是 US-504 要消除的「两个备份域」，静默接受等于把问题换个形式留下。
