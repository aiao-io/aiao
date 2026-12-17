# StorageFilesystemEntry

Defined in: [rx-plugin-storage/src/filesystem/storage-filesystem.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/filesystem/storage-filesystem.ts#L23)

目录条目：只暴露服务层用得到的名称与类型，不泄漏底层句柄。

## Properties

### kind \{#kind\}

```ts
readonly kind: "directory" | "file";
```

Defined in: [rx-plugin-storage/src/filesystem/storage-filesystem.ts:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/filesystem/storage-filesystem.ts#L27)

条目类型。

---

### name \{#name\}

```ts
readonly name: string;
```

Defined in: [rx-plugin-storage/src/filesystem/storage-filesystem.ts:25](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/filesystem/storage-filesystem.ts#L25)

条目在所属目录内的名称（逻辑名，已由实现方解码）。
