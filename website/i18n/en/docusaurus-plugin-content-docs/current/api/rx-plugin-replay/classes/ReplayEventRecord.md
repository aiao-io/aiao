# ReplayEventRecord

Defined in: [rx-plugin-replay/src/entities.ts:76](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/entities.ts#L76)

一条 rrweb 事件（表 `replay_event`），只存在于录制库。

## Remarks

只增不改；只有 `deleteSession()` 删除。`data` 是整条 `eventWithTime`，读出即可交给 rrweb `Replayer`。

## Constructors

### Constructor

```ts
new ReplayEventRecord(): ReplayEventRecord;
```

#### Returns

`ReplayEventRecord`

## Properties

### bytes \{#bytes\}

```ts
bytes: number;
```

Defined in: [rx-plugin-replay/src/entities.ts:90](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/entities.ts#L90)

`JSON.stringify(data)` 的 UTF-8 字节数。

---

### data \{#data\}

```ts
data: eventWithTime;
```

Defined in: [rx-plugin-replay/src/entities.ts:88](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/entities.ts#L88)

整条 rrweb 事件。

---

### id \{#id\}

```ts
id: string;
```

Defined in: [rx-plugin-replay/src/entities.ts:78](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/entities.ts#L78)

主键，`${sessionId}:${seq}`。

---

### seq \{#seq\}

```ts
seq: number;
```

Defined in: [rx-plugin-replay/src/entities.ts:82](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/entities.ts#L82)

会话内严格递增，跨刷新连续。

---

### sessionId \{#sessionid\}

```ts
sessionId: string;
```

Defined in: [rx-plugin-replay/src/entities.ts:80](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/entities.ts#L80)

所属会话（不建外键，删除由插件按序执行）。

---

### timestamp \{#timestamp\}

```ts
timestamp: number;
```

Defined in: [rx-plugin-replay/src/entities.ts:86](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/entities.ts#L86)

rrweb 事件的 `timestamp`（epoch ms）。

---

### type \{#type\}

```ts
type: number;
```

Defined in: [rx-plugin-replay/src/entities.ts:84](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/entities.ts#L84)

rrweb `EventType` 数值。
