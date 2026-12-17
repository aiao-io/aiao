# AiaoRxSyncBucketRow

Defined in: [rx-plugin-sync/src/scoped-sync.entity.ts:106](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.entity.ts#L106)

本地行与分区的映射：一个本地实体行由哪些（分区、规则指纹）同步而来（US-033）

## Remarks

一行可以同时属于多个分区。某个分区不再包含它时只删这条映射，没有任何映射、也没有待推变更时才删本地行。

## Constructors

### Constructor

```ts
new AiaoRxSyncBucketRow(): AiaoRxSyncBucketRow;
```

#### Returns

`AiaoRxSyncBucketRow`

## Properties

### branchId \{#branchid\}

```ts
branchId: string;
```

Defined in: [rx-plugin-sync/src/scoped-sync.entity.ts:114](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.entity.ts#L114)

本地分支

---

### bucket \{#bucket\}

```ts
bucket: string;
```

Defined in: [rx-plugin-sync/src/scoped-sync.entity.ts:116](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.entity.ts#L116)

远端分区

---

### entity \{#entity\}

```ts
entity: string;
```

Defined in: [rx-plugin-sync/src/scoped-sync.entity.ts:112](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.entity.ts#L112)

实体名

---

### entityId \{#entityid\}

```ts
entityId: string;
```

Defined in: [rx-plugin-sync/src/scoped-sync.entity.ts:120](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.entity.ts#L120)

实体 id 的身份键（`getAiaoRxEntityIdentityKey()`）

---

### filterFingerprint \{#filterfingerprint\}

```ts
filterFingerprint: string;
```

Defined in: [rx-plugin-sync/src/scoped-sync.entity.ts:118](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.entity.ts#L118)

实体同步规则的指纹

---

### id \{#id\}

```ts
id: string;
```

Defined in: [rx-plugin-sync/src/scoped-sync.entity.ts:108](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.entity.ts#L108)

由作用域各字段与实体 id 算出的稳定 id

---

### namespace \{#namespace\}

```ts
namespace: string;
```

Defined in: [rx-plugin-sync/src/scoped-sync.entity.ts:110](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.entity.ts#L110)

实体命名空间

---

### snapshotRunId \{#snapshotrunid\}

```ts
snapshotRunId: string | null;
```

Defined in: [rx-plugin-sync/src/scoped-sync.entity.ts:122](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.entity.ts#L122)

最近一次在快照里见到它的快照标识；只由增量写入时为 `null`
