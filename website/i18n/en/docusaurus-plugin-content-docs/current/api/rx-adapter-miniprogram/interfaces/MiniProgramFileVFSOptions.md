# MiniProgramFileVFSOptions

Defined in: [rx-adapter-miniprogram/src/wechat-file-vfs.ts:117](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/wechat-file-vfs.ts#L117)

平台无关的小程序文件 VFS 配置。

## Properties

### databaseName \{#databasename\}

```ts
databaseName: string;
```

Defined in: [rx-adapter-miniprogram/src/wechat-file-vfs.ts:129](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/wechat-file-vfs.ts#L129)

用于清理数据库文件的名称。

---

### fileSystem? \{#filesystem\}

```ts
fileSystem?: MiniProgramFileSystemManager;
```

Defined in: [rx-adapter-miniprogram/src/wechat-file-vfs.ts:133](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/wechat-file-vfs.ts#L133)

测试或宿主注入的文件系统，优先于 `host.getFileSystemManager()`。

---

### host \{#host\}

```ts
host: MiniProgramHost;
```

Defined in: [rx-adapter-miniprogram/src/wechat-file-vfs.ts:119](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/wechat-file-vfs.ts#L119)

小程序宿主，提供同步文件系统、默认目录与报错名称。

---

### name? \{#name\}

```ts
name?: string;
```

Defined in: [rx-adapter-miniprogram/src/wechat-file-vfs.ts:131](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/wechat-file-vfs.ts#L131)

VFS 名称。默认 `${host.platform}-file`。

---

### root? \{#root\}

```ts
root?: string;
```

Defined in: [rx-adapter-miniprogram/src/wechat-file-vfs.ts:127](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/wechat-file-vfs.ts#L127)

数据库文件目录。默认 `${host.userDataPath}/rx-wa-sqlite`。

#### Remarks

改名前（0.0.28 及更早）在同一份配置下写下的库文件（旧目录名与旧前缀见 `legacy-database-files.ts`）
在打开前逐文件升级成现名；新旧两份同时存在时拒绝打开，不择一。
