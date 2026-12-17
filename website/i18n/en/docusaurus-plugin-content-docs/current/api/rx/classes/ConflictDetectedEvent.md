# ConflictDetectedEvent

Defined in: [rx/src/rx-events.ts:536](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L536)

冲突检测事件

当 pull 时检测到本地未同步变更与远程变更冲突时触发

## Constructors

### Constructor

```ts
new ConflictDetectedEvent(
   conflicts,
   resolved,
   deferred
): ConflictDetectedEvent;
```

Defined in: [rx/src/rx-events.ts:539](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L539)

#### Parameters

| Parameter   | Type                                           | Description      |
| ----------- | ---------------------------------------------- | ---------------- |
| `conflicts` | [`Conflict`](/api/rx/interfaces/Conflict.md)[] | 发现的冲突列表   |
| `resolved`  | `number`                                       | 已自动解决的数量 |
| `deferred`  | `number`                                       | 延迟处理的数量   |

#### Returns

`ConflictDetectedEvent`

## Properties

### conflicts \{#conflicts\}

```ts
readonly conflicts: Conflict[];
```

Defined in: [rx/src/rx-events.ts:541](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L541)

发现的冲突列表

---

### deferred \{#deferred\}

```ts
readonly deferred: number;
```

Defined in: [rx/src/rx-events.ts:545](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L545)

延迟处理的数量

---

### resolved \{#resolved\}

```ts
readonly resolved: number;
```

Defined in: [rx/src/rx-events.ts:543](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L543)

已自动解决的数量

---

### type \{#type\}

```ts
readonly type: "CONFLICT_DETECTED" = CONFLICT_DETECTED_EVENT;
```

Defined in: [rx/src/rx-events.ts:537](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L537)
