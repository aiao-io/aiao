# EntityLocalRemovedEvent

Defined in: [rx/src/rx-events.ts:361](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L361)

本地实体删除成功事件

当实体从数据库中被成功删除时触发。

## Constructors

### Constructor

```ts
new EntityLocalRemovedEvent(entities): EntityLocalRemovedEvent;
```

Defined in: [rx/src/rx-events.ts:363](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L363)

#### Parameters

| Parameter  | Type                                                                                                                                                       |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `entities` | [`AiaoRxEntityLocalRemovedEventData`](/api/rx/interfaces/AiaoRxEntityLocalRemovedEventData.md)&lt;[`EntityType`](/api/rx/type-aliases/EntityType.md)&gt;[] |

#### Returns

`EntityLocalRemovedEvent`

## Properties

### entities \{#entities\}

```ts
readonly entities: AiaoRxEntityLocalRemovedEventData<EntityType>[];
```

Defined in: [rx/src/rx-events.ts:363](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L363)

---

### type \{#type\}

```ts
type: 'ENTITY_LOCAL_REMOVE' = ENTITY_LOCAL_REMOVE_EVENT;
```

Defined in: [rx/src/rx-events.ts:362](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L362)
