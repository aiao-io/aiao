# EntityRemoteCreatedEvent

Defined in: [rx/src/rx-events.ts:367](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L367)

远程实体创建事件

## Constructors

### Constructor

```ts
new EntityRemoteCreatedEvent(entities): EntityRemoteCreatedEvent;
```

Defined in: [rx/src/rx-events.ts:369](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L369)

#### Parameters

| Parameter  | Type                                                                                                                                                         |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `entities` | [`AiaoRxEntityRemoteCreatedEventData`](/api/rx/interfaces/AiaoRxEntityRemoteCreatedEventData.md)&lt;[`EntityType`](/api/rx/type-aliases/EntityType.md)&gt;[] |

#### Returns

`EntityRemoteCreatedEvent`

## Properties

### entities \{#entities\}

```ts
readonly entities: AiaoRxEntityRemoteCreatedEventData<EntityType>[];
```

Defined in: [rx/src/rx-events.ts:369](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L369)

---

### type \{#type\}

```ts
type: 'ENTITY_REMOTE_CREATE' = ENTITY_REMOTE_CREATE_EVENT;
```

Defined in: [rx/src/rx-events.ts:368](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L368)
