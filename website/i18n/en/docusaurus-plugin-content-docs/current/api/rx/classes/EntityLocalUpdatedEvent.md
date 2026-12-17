# EntityLocalUpdatedEvent

Defined in: [rx/src/rx-events.ts:351](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L351)

本地实体更新成功事件

当实体数据被更新到数据库时触发。

## Constructors

### Constructor

```ts
new EntityLocalUpdatedEvent(entities): EntityLocalUpdatedEvent;
```

Defined in: [rx/src/rx-events.ts:353](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L353)

#### Parameters

| Parameter  | Type                                                                                                                                                       |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `entities` | [`AiaoRxEntityLocalUpdatedEventData`](/api/rx/interfaces/AiaoRxEntityLocalUpdatedEventData.md)&lt;[`EntityType`](/api/rx/type-aliases/EntityType.md)&gt;[] |

#### Returns

`EntityLocalUpdatedEvent`

## Properties

### entities \{#entities\}

```ts
readonly entities: AiaoRxEntityLocalUpdatedEventData<EntityType>[];
```

Defined in: [rx/src/rx-events.ts:353](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L353)

---

### type \{#type\}

```ts
type: 'ENTITY_LOCAL_UPDATE' = ENTITY_LOCAL_UPDATE_EVENT;
```

Defined in: [rx/src/rx-events.ts:352](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L352)
