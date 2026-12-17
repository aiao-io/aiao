# ReplaySessionRecord

Defined in: [rx-plugin-replay/src/entities.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/entities.ts#L32)

录制会话（表 `replay_session`），只存在于录制库。

## Remarks

应用不应直接读写本实体，一律经 `rx.replay`。`bytes` / `eventCount` / `nextSeq` / `lastEventAt`
只在写事件行的同一事务里推进。

## Constructors

### Constructor

```ts
new ReplaySessionRecord(): ReplaySessionRecord;
```

#### Returns

`ReplaySessionRecord`

## Properties

### bytes \{#bytes\}

```ts
bytes: number;
```

Defined in: [rx-plugin-replay/src/entities.ts:45](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/entities.ts#L45)

已落库事件行 `bytes` 之和。

---

### eventCount \{#eventcount\}

```ts
eventCount: number;
```

Defined in: [rx-plugin-replay/src/entities.ts:43](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/entities.ts#L43)

已落库事件行数（含标记）。

---

### id \{#id\}

```ts
id: string;
```

Defined in: [rx-plugin-replay/src/entities.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/entities.ts#L34)

主键，`start()` 时 `crypto.randomUUID()`。

---

### lastEventAt \{#lasteventat\}

```ts
lastEventAt: Date | null;
```

Defined in: [rx-plugin-replay/src/entities.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/entities.ts#L38)

最后一次成功落库那批里最大的事件时间戳；尚无事件时为 `null`。

---

### nextSeq \{#nextseq\}

```ts
nextSeq: number;
```

Defined in: [rx-plugin-replay/src/entities.ts:47](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/entities.ts#L47)

下一条要落库事件的 `seq` 下界。

---

### startedAt \{#startedat\}

```ts
startedAt: Date;
```

Defined in: [rx-plugin-replay/src/entities.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/entities.ts#L36)

`start()` 时刻。

---

### status \{#status\}

```ts
status: ReplaySessionStatus;
```

Defined in: [rx-plugin-replay/src/entities.ts:39](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/entities.ts#L39)

---

### truncatedCode \{#truncatedcode\}

```ts
truncatedCode: ReplayTruncatedCode | null;
```

Defined in: [rx-plugin-replay/src/entities.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/entities.ts#L41)

`status === 'truncated'` 时必有，否则 `null`。
