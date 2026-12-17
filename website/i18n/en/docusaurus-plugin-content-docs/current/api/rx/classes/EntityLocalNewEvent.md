# EntityLocalNewEvent

Defined in: [rx/src/rx-events.ts:331](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L331)

本地实体初始化事件

当实体通过构造函数被实例化(new)时触发。
此时实体对象已创建但尚未持久化到数据库。

## Constructors

### Constructor

```ts
new EntityLocalNewEvent(entities): EntityLocalNewEvent;
```

Defined in: [rx/src/rx-events.ts:333](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L333)

#### Parameters

| Parameter  | Type                                                                                                                                               |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `entities` | [`AiaoRxEntityLocalNewEventData`](/api/rx/interfaces/AiaoRxEntityLocalNewEventData.md)&lt;[`EntityType`](/api/rx/type-aliases/EntityType.md)&gt;[] |

#### Returns

`EntityLocalNewEvent`

## Properties

### entities \{#entities\}

```ts
readonly entities: AiaoRxEntityLocalNewEventData<EntityType>[];
```

Defined in: [rx/src/rx-events.ts:333](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L333)

---

### type \{#type\}

```ts
type: 'ENTITY_LOCAL_NEW' = ENTITY_LOCAL_NEW_EVENT;
```

Defined in: [rx/src/rx-events.ts:332](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L332)
