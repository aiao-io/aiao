# PGliteEngineInfo

Defined in: [rx-adapter-pglite/src/backup/pglite-backup-compat.ts:30](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/backup/pglite-backup-compat.ts#L30)

引擎版本与数据格式兼容键。

## Properties

### compatibility \{#compatibility\}

```ts
readonly compatibility: string;
```

Defined in: [rx-adapter-pglite/src/backup/pglite-backup-compat.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/backup/pglite-backup-compat.ts#L34)

`postgres-<major>`：PostgreSQL 只保证同一大版本内数据目录可互通。

---

### version \{#version\}

```ts
readonly version: string;
```

Defined in: [rx-adapter-pglite/src/backup/pglite-backup-compat.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/backup/pglite-backup-compat.ts#L32)

`SHOW server_version` 的原文。
