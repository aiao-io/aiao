# AiaoRxBackupEntryHeader

Defined in: [rx/src/backup/backup-archive.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup-archive.ts#L32)

归档内一个条目的头。

## Properties

### kind \{#kind\}

```ts
readonly kind: "file" | "directory";
```

Defined in: [rx/src/backup/backup-archive.ts:35](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup-archive.ts#L35)

---

### path \{#path\}

```ts
readonly path: string;
```

Defined in: [rx/src/backup/backup-archive.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup-archive.ts#L34)

相对引擎数据目录的 POSIX 路径；不以 `/` 开头，不含空段、`.`、`..`、反斜杠或 NUL。

---

### size \{#size\}

```ts
readonly size: number;
```

Defined in: [rx/src/backup/backup-archive.ts:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/backup/backup-archive.ts#L37)

文件字节数；目录恒为 0。
