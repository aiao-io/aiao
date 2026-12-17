# QueryDragDropHandler

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L29)

## Constructors

### Constructor

```ts
new QueryDragDropHandler(moveItemFn): QueryDragDropHandler;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L37)

#### Parameters

| Parameter    | Type                                                 |
| ------------ | ---------------------------------------------------- |
| `moveItemFn` | (`itemId`, `targetGroupId`, `targetIndex`) => `void` |

#### Returns

`QueryDragDropHandler`

## Properties

### state \{#state\}

```ts
readonly state: WritableSignal<QueryDragDropState>;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:30](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L30)

## Methods

### drop() \{#drop\}

```ts
drop(
   itemId,
   targetGroupId,
   targetIndex
): void;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:60](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L60)

#### Parameters

| Parameter       | Type     |
| --------------- | -------- |
| `itemId`        | `string` |
| `targetGroupId` | `string` |
| `targetIndex`   | `number` |

#### Returns

`void`

---

### end() \{#end\}

```ts
end(): void;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:69](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L69)

#### Returns

`void`

---

### leave() \{#leave\}

```ts
leave(): void;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:56](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L56)

#### Returns

`void`

---

### over() \{#over\}

```ts
over(
   targetItemId,
   dropMode,
   isValid,
   depth
): void;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:49](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L49)

#### Parameters

| Parameter      | Type                                                                   |
| -------------- | ---------------------------------------------------------------------- |
| `targetItemId` | `string`                                                               |
| `dropMode`     | [`QueryDropMode`](/api/rx-model-angular/type-aliases/QueryDropMode.md) |
| `isValid`      | `boolean`                                                              |
| `depth`        | `number`                                                               |

#### Returns

`void`

---

### start() \{#start\}

```ts
start(itemId, draggedItemHeight?): void;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:39](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L39)

#### Parameters

| Parameter            | Type     |
| -------------------- | -------- |
| `itemId`             | `string` |
| `draggedItemHeight?` | `number` |

#### Returns

`void`
