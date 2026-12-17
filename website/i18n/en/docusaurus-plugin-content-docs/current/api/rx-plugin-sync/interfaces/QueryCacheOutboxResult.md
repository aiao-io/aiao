# QueryCacheOutboxResult

Defined in: [rx-plugin-sync/src/query-cache-outbox.ts:97](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/query-cache-outbox.ts#L97)

一轮出站重放的结果，[flushQueryCacheOutbox](/api/rx-plugin-sync/functions/flushQueryCacheOutbox.md) 的返回值。

## Remarks

四个净操作计数（`replayed` / `discarded` / `noop` 与 `failures.length`）互斥且穷尽：
压缩之后的每一个净操作恰好落进其中一类。`originalCount - compacted` 是净操作总数。

## Properties

### compacted \{#compacted\}

```ts
compacted: number;
```

Defined in: [rx-plugin-sync/src/query-cache-outbox.ts:103](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/query-cache-outbox.ts#L103)

被本地压缩抵消掉的原始变更行数

---

### conflicts \{#conflicts\}

```ts
conflicts: string[];
```

Defined in: [rx-plugin-sync/src/query-cache-outbox.ts:119](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/query-cache-outbox.ts#L119)

冲突判定中远端胜出的实体 id —— 也就是离线期间的本地改动被丢掉的那批。

#### Remarks

只收解决器明确判 `KEEP_REMOTE` 的。「远端这行已经不在了」不算冲突：那种情况没有
竞争写可比，本地意图是被收敛掉而不是被判负（见 `MISSING_REMOTE`）。

---

### discarded \{#discarded\}

```ts
discarded: number;
```

Defined in: [rx-plugin-sync/src/query-cache-outbox.ts:107](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/query-cache-outbox.ts#L107)

LWW 判负、本地改动被丢弃的净操作数

---

### failures \{#failures\}

```ts
failures: QueryCacheOutboxFailure[];
```

Defined in: [rx-plugin-sync/src/query-cache-outbox.ts:121](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/query-cache-outbox.ts#L121)

本轮的失败；非空即意味着水位线没有推进

---

### noop \{#noop\}

```ts
noop: number;
```

Defined in: [rx-plugin-sync/src/query-cache-outbox.ts:109](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/query-cache-outbox.ts#L109)

远端状态已经满足意图、一个请求都没发的净操作数

---

### originalCount \{#originalcount\}

```ts
originalCount: number;
```

Defined in: [rx-plugin-sync/src/query-cache-outbox.ts:101](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/query-cache-outbox.ts#L101)

读到的原始变更行数

---

### replayed \{#replayed\}

```ts
replayed: number;
```

Defined in: [rx-plugin-sync/src/query-cache-outbox.ts:105](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/query-cache-outbox.ts#L105)

真的发出去并成功的净操作数

---

### repository \{#repository\}

```ts
repository: object;
```

Defined in: [rx-plugin-sync/src/query-cache-outbox.ts:99](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/query-cache-outbox.ts#L99)

本轮处理的仓库

#### entity

```ts
entity: string;
```

#### namespace

```ts
namespace: string;
```

---

### skipped? \{#skipped\}

```ts
skipped?: string;
```

Defined in: [rx-plugin-sync/src/query-cache-outbox.ts:123](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/query-cache-outbox.ts#L123)

整轮被跳过时的原因（例如同步开关被关掉）

---

### watermark \{#watermark\}

```ts
watermark: number | null;
```

Defined in: [rx-plugin-sync/src/query-cache-outbox.ts:111](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/query-cache-outbox.ts#L111)

水位线推进到的 change id；本轮没有推进时为 `null`
