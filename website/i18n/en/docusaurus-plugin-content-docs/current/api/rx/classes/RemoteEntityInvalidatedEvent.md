# RemoteEntityInvalidatedEvent

Defined in: [rx/src/rx-events.ts:643](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L643)

远端实体失效事件（US-023）。

## Remarks

载荷刻意只有实体名与命名空间：多一个能装行数据的位置，就会有人把推送里的
行体直接塞进来当权威值写本地 —— 而 `QueryCache` 的权威值只能来自
`fetchMetadata` + `findByIds` 的那次拉取。

## Constructors

### Constructor

```ts
new RemoteEntityInvalidatedEvent(namespace, entity): RemoteEntityInvalidatedEvent;
```

Defined in: [rx/src/rx-events.ts:646](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L646)

#### Parameters

| Parameter   | Type     | Description |
| ----------- | -------- | ----------- |
| `namespace` | `string` | 命名空间    |
| `entity`    | `string` | 实体名称    |

#### Returns

`RemoteEntityInvalidatedEvent`

## Properties

### entity \{#entity\}

```ts
readonly entity: string;
```

Defined in: [rx/src/rx-events.ts:650](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L650)

实体名称

---

### namespace \{#namespace\}

```ts
readonly namespace: string;
```

Defined in: [rx/src/rx-events.ts:648](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L648)

命名空间

---

### type \{#type\}

```ts
readonly type: "REMOTE_ENTITY_INVALIDATED" = REMOTE_ENTITY_INVALIDATED_EVENT;
```

Defined in: [rx/src/rx-events.ts:644](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L644)
