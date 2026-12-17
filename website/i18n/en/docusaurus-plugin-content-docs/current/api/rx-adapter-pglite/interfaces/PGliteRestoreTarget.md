# PGliteRestoreTarget

Defined in: [rx-adapter-pglite/src/backup/restore-pglite-database.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/backup/restore-pglite-database.ts#L50)

恢复目标：一个**尚未连接**的 AiaoRx 实例，加上它将来连接时使用的 adapter 选项。

## Remarks

兼容性（结构指纹、扩展、加密认证域）按目标自己的配置判定，所以必须和之后
`new AiaoRxAdapterPGlite(rx, options)` 传入的是同一份选项。

## Properties

### options \{#options\}

```ts
readonly options: PGliteClientOptions;
```

Defined in: [rx-adapter-pglite/src/backup/restore-pglite-database.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/backup/restore-pglite-database.ts#L52)

---

### rx \{#rx\}

```ts
readonly rx: AiaoRx;
```

Defined in: [rx-adapter-pglite/src/backup/restore-pglite-database.ts:51](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/backup/restore-pglite-database.ts#L51)
