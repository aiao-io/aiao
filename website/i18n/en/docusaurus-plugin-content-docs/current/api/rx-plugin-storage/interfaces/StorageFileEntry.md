# StorageFileEntry

Defined in: [rx-plugin-storage/src/storage.helpers.ts:148](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.helpers.ts#L148)

浏览目录时返回的文件条目。

## Properties

### kind \{#kind\}

```ts
kind: 'file';
```

Defined in: [rx-plugin-storage/src/storage.helpers.ts:150](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.helpers.ts#L150)

用于可辨识联合的文件标记。

---

### meta \{#meta\}

```ts
meta: StorageFileMeta;
```

Defined in: [rx-plugin-storage/src/storage.helpers.ts:156](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.helpers.ts#L156)

与 OPFS 文件对应的持久化 metadata。

---

### name \{#name\}

```ts
name: string;
```

Defined in: [rx-plugin-storage/src/storage.helpers.ts:152](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.helpers.ts#L152)

文件名称。

---

### path \{#path\}

```ts
path: string;
```

Defined in: [rx-plugin-storage/src/storage.helpers.ts:154](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-storage/src/storage.helpers.ts#L154)

以 `/` 开头的 storage 绝对路径。
