# EntityRemoteUpdatedEvent

Defined in: [rx/src/rx-events.ts:373](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L373)

远程实体更新事件

## Constructors

### Constructor

```ts
new EntityRemoteUpdatedEvent(entities): EntityRemoteUpdatedEvent;
```

Defined in: [rx/src/rx-events.ts:375](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L375)

#### Parameters

| Parameter  | Type                                                                                                                                                         |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `entities` | [`AiaoRxEntityRemoteUpdatedEventData`](/api/rx/interfaces/AiaoRxEntityRemoteUpdatedEventData.md)&lt;[`EntityType`](/api/rx/type-aliases/EntityType.md)&gt;[] |

#### Returns

`EntityRemoteUpdatedEvent`

## Properties

### entities \{#entities\}

```ts
readonly entities: AiaoRxEntityRemoteUpdatedEventData<EntityType>[];
```

Defined in: [rx/src/rx-events.ts:375](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L375)

---

### type \{#type\}

```ts
type: 'ENTITY_REMOTE_UPDATE' = ENTITY_REMOTE_UPDATE_EVENT;
```

Defined in: [rx/src/rx-events.ts:374](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L374)
