# AiaoRxSyncBucketProgress

Defined in: [rx-plugin-sync/src/scoped-sync.entity.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.entity.ts#L42)

一个分区的拉取进度：每个（实体、分支、分区、同步规则指纹）一行（US-033）

## Remarks

先按 id 分页读业务表快照，读完之后游标跳到快照点，再从那里拉增量日志。
规则指纹变了、远端身份变了或分区被撤销时，这一行连同它映射的本地行一起清掉。

## Constructors

### Constructor

```ts
new AiaoRxSyncBucketProgress(): AiaoRxSyncBucketProgress;
```

#### Returns

`AiaoRxSyncBucketProgress`

## Properties

### branchId \{#branchid\}

```ts
branchId: string;
```

Defined in: [rx-plugin-sync/src/scoped-sync.entity.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.entity.ts#L50)

本地分支

---

### bucket \{#bucket\}

```ts
bucket: string;
```

Defined in: [rx-plugin-sync/src/scoped-sync.entity.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.entity.ts#L52)

远端分区

---

### createdAt \{#createdat\}

```ts
createdAt: Date;
```

Defined in: [rx-plugin-sync/src/scoped-sync.entity.ts:70](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.entity.ts#L70)

创建时间

---

### cursor \{#cursor\}

```ts
cursor: number;
```

Defined in: [rx-plugin-sync/src/scoped-sync.entity.ts:60](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.entity.ts#L60)

增量日志的游标：已应用到的最大远端日志 id

---

### entity \{#entity\}

```ts
entity: string;
```

Defined in: [rx-plugin-sync/src/scoped-sync.entity.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.entity.ts#L48)

实体名

---

### filterFingerprint \{#filterfingerprint\}

```ts
filterFingerprint: string;
```

Defined in: [rx-plugin-sync/src/scoped-sync.entity.ts:54](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.entity.ts#L54)

实体同步规则的指纹，见 `filterFingerprint()`

---

### id \{#id\}

```ts
id: string;
```

Defined in: [rx-plugin-sync/src/scoped-sync.entity.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.entity.ts#L44)

由作用域各字段算出的稳定 id

---

### lastPulledAt \{#lastpulledat\}

```ts
lastPulledAt: Date | null;
```

Defined in: [rx-plugin-sync/src/scoped-sync.entity.ts:68](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.entity.ts#L68)

最近一次拉取时间

---

### namespace \{#namespace\}

```ts
namespace: string;
```

Defined in: [rx-plugin-sync/src/scoped-sync.entity.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.entity.ts#L46)

实体命名空间

---

### remoteBackendId \{#remotebackendid\}

```ts
remoteBackendId: string | null;
```

Defined in: [rx-plugin-sync/src/scoped-sync.entity.ts:66](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.entity.ts#L66)

进度所属的远端身份；远端换了就作废

---

### snapshotAfterId \{#snapshotafterid\}

```ts
snapshotAfterId: string | null;
```

Defined in: [rx-plugin-sync/src/scoped-sync.entity.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.entity.ts#L58)

快照已读到的最后一行 id（`String(row.id)`）；还没读过时为 `null`

---

### snapshotComplete \{#snapshotcomplete\}

```ts
snapshotComplete: boolean;
```

Defined in: [rx-plugin-sync/src/scoped-sync.entity.ts:62](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.entity.ts#L62)

快照是否已读完

---

### snapshotPoint \{#snapshotpoint\}

```ts
snapshotPoint: number;
```

Defined in: [rx-plugin-sync/src/scoped-sync.entity.ts:56](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.entity.ts#L56)

开始读快照时远端该分区的日志水位；快照读完后游标从这里接着拉增量

---

### snapshotRunId \{#snapshotrunid\}

```ts
snapshotRunId: string;
```

Defined in: [rx-plugin-sync/src/scoped-sync.entity.ts:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.entity.ts#L64)

本轮快照的标识；快照读完时没被这一轮碰到的映射行就是过期行

---

### updatedAt \{#updatedat\}

```ts
updatedAt: Date;
```

Defined in: [rx-plugin-sync/src/scoped-sync.entity.ts:72](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.entity.ts#L72)

更新时间
