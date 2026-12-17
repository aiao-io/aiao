# MiniProgramFileVFS

Defined in: [rx-adapter-miniprogram/src/wechat-file-vfs.ts:137](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/wechat-file-vfs.ts#L137)

小程序同步文件 VFS 句柄。

## Properties

### lastError \{#lasterror\}

```ts
readonly lastError: Error | null;
```

Defined in: [rx-adapter-miniprogram/src/wechat-file-vfs.ts:140](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/wechat-file-vfs.ts#L140)

---

### reserveHeld \{#reserveheld\}

```ts
readonly reserveHeld: boolean;
```

Defined in: [rx-adapter-miniprogram/src/wechat-file-vfs.ts:147](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/wechat-file-vfs.ts#L147)

是否占着回滚余量。只有分块布局会占；单文件布局恒为 false。

新建主 journal 前占 2×`chunkBytes`，撞配额时让出给回滚。占不到（配额已满）不阻止打开，
但这时撞配额后的回滚可能没空间，调用方据此决定要不要先腾空间。

---

### root \{#root\}

```ts
readonly root: string;
```

Defined in: [rx-adapter-miniprogram/src/wechat-file-vfs.ts:139](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/wechat-file-vfs.ts#L139)

---

### vfs \{#vfs\}

```ts
readonly vfs: SQLiteVFS;
```

Defined in: [rx-adapter-miniprogram/src/wechat-file-vfs.ts:138](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/wechat-file-vfs.ts#L138)

## Methods

### clear() \{#clear\}

```ts
clear(): void;
```

Defined in: [rx-adapter-miniprogram/src/wechat-file-vfs.ts:148](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-miniprogram/src/wechat-file-vfs.ts#L148)

#### Returns

`void`
