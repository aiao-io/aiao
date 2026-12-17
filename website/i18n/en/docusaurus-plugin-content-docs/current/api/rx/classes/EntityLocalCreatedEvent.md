# EntityLocalCreatedEvent

Defined in: [rx/src/rx-events.ts:341](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L341)

本地实体创建成功事件

当实体成功持久化到数据库时触发。

## Constructors

### Constructor

```ts
new EntityLocalCreatedEvent(entities): EntityLocalCreatedEvent;
```

Defined in: [rx/src/rx-events.ts:343](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L343)

#### Parameters

| Parameter  | Type                                                                                                                                                       |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `entities` | [`AiaoRxEntityLocalCreatedEventData`](/api/rx/interfaces/AiaoRxEntityLocalCreatedEventData.md)&lt;[`EntityType`](/api/rx/type-aliases/EntityType.md)&gt;[] |

#### Returns

`EntityLocalCreatedEvent`

## Properties

### entities \{#entities\}

```ts
readonly entities: AiaoRxEntityLocalCreatedEventData<EntityType>[];
```

Defined in: [rx/src/rx-events.ts:343](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L343)

---

### type \{#type\}

```ts
type: 'ENTITY_LOCAL_CREATE' = ENTITY_LOCAL_CREATE_EVENT;
```

Defined in: [rx/src/rx-events.ts:342](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L342)
