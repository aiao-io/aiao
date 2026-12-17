# PGliteBackupStorage

```ts
type PGliteBackupStorage =
  | {
      kind: 'memory';
    }
  | {
      kind: 'idb';
      name: string;
      storageKey: string;
    };
```

Defined in: [rx-adapter-pglite/src/backup/pglite-backup-compat.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/backup/pglite-backup-compat.ts#L38)

数据目录所在的存储后端；只有这两种声明支持备份与恢复。

## Union Members

### Type Literal

```ts
{
  kind: 'memory';
}
```

---

### Type Literal

```ts
{
  kind: 'idb';
  name: string;
  storageKey: string;
}
```

#### kind

```ts
readonly kind: "idb";
```

#### name

```ts
readonly name: string;
```

`idb://` 之后的部分。

#### storageKey

```ts
readonly storageKey: string;
```

规范化的 `dataDir` 原文，锁名与恢复标记都以它为键。
