# AiaoRxSystemVersionState

Defined in: [rx/src/system/migration.ts:121](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/migration.ts#L121)

从迁移记录里读出来的两个版本号

## Remarks

全新库读到的是 `{ schemaVersion: 0, codecVersion: 0 }`——**0 表示「没有水位行」而不是「版本 0」**，
因为水位号从 1 起编（[getAiaoRxSystemVersionState](/api/rx/functions/getAiaoRxSystemVersionState.md) 拒绝 `0` 前缀的编码）。于是
「未初始化」和「落后」在下游是同一条路径：都不满足 [isCurrentAiaoRxSystemVersion](/api/rx/functions/isCurrentAiaoRxSystemVersion.md)，
都走那一整块幂等的 `migrateSystemSchema()`。

## Properties

### codecVersion \{#codecversion\}

```ts
codecVersion: number;
```

Defined in: [rx/src/system/migration.ts:126](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/migration.ts#L126)

变更编解码版本，`0` 表示库里还没有水位行

---

### schemaVersion \{#schemaversion\}

```ts
schemaVersion: number;
```

Defined in: [rx/src/system/migration.ts:123](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/migration.ts#L123)

系统表结构版本，`0` 表示库里还没有水位行
