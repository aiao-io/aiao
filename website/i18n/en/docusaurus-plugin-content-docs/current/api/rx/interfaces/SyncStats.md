# SyncStats

Defined in: [rx/src/repository/query-cache.interface.ts:142](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-cache.interface.ts#L142)

同步统计信息

## Properties

### durationMs \{#durationms\}

```ts
durationMs: number;
```

Defined in: [rx/src/repository/query-cache.interface.ts:164](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-cache.interface.ts#L164)

耗时（毫秒）

---

### freshCount \{#freshcount\}

```ts
freshCount: number;
```

Defined in: [rx/src/repository/query-cache.interface.ts:150](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-cache.interface.ts#L150)

新鲜数量（无需同步）

---

### heldCount \{#heldcount\}

```ts
heldCount: number;
```

Defined in: [rx/src/repository/query-cache.interface.ts:160](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-cache.interface.ts#L160)

因为还压在出站队列里而被本轮跳过的行数。

#### Remarks

与 `missingCount` / `staleCount` / `orphanCount` 不重叠：那三个报的是**真的执行了**的
动作数，被跳过的行只算进这里。持续不归零说明出站队列推不动 —— 那才是要看的问题。

---

### missingCount \{#missingcount\}

```ts
missingCount: number;
```

Defined in: [rx/src/repository/query-cache.interface.ts:146](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-cache.interface.ts#L146)

缺失数量（需要拉取）

---

### orphanCount \{#orphancount\}

```ts
orphanCount: number;
```

Defined in: [rx/src/repository/query-cache.interface.ts:152](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-cache.interface.ts#L152)

孤儿数量（本地有远程无），已扣掉被出站队列占着、本轮没删的那些

---

### pulledCount \{#pulledcount\}

```ts
pulledCount: number;
```

Defined in: [rx/src/repository/query-cache.interface.ts:162](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-cache.interface.ts#L162)

实际拉取数量

---

### remoteCount \{#remotecount\}

```ts
remoteCount: number;
```

Defined in: [rx/src/repository/query-cache.interface.ts:144](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-cache.interface.ts#L144)

远程元数据数量

---

### staleCount \{#stalecount\}

```ts
staleCount: number;
```

Defined in: [rx/src/repository/query-cache.interface.ts:148](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query-cache.interface.ts#L148)

过时数量（需要更新）
