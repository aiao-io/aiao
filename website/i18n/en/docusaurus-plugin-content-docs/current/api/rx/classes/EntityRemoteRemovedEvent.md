# EntityRemoteRemovedEvent

Defined in: [rx/src/rx-events.ts:379](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L379)

远程实体删除事件

## Constructors

### Constructor

```ts
new EntityRemoteRemovedEvent(entities): EntityRemoteRemovedEvent;
```

Defined in: [rx/src/rx-events.ts:381](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L381)

#### Parameters

| Parameter  | Type                                                                                                                                                         |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `entities` | [`AiaoRxEntityRemoteRemovedEventData`](/api/rx/interfaces/AiaoRxEntityRemoteRemovedEventData.md)&lt;[`EntityType`](/api/rx/type-aliases/EntityType.md)&gt;[] |

#### Returns

`EntityRemoteRemovedEvent`

## Properties

### entities \{#entities\}

```ts
readonly entities: AiaoRxEntityRemoteRemovedEventData<EntityType>[];
```

Defined in: [rx/src/rx-events.ts:381](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L381)

---

### type \{#type\}

```ts
type: 'ENTITY_REMOTE_REMOVE' = ENTITY_REMOTE_REMOVE_EVENT;
```

Defined in: [rx/src/rx-events.ts:380](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L380)
