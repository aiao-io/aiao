# QueryGroupComponent

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:363](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L363)

查询规则组组件（递归）

## Description

显示一组查询规则，支持：

- AND/OR 切换（Teable 风格：行内 conjunction 前缀）
- 添加规则/子组
- 删除组
- 递归嵌套显示

## Constructors

### Constructor

```ts
new QueryGroupComponent(): QueryGroupComponent;
```

#### Returns

`QueryGroupComponent`

## Properties

### addGroup \{#addgroup\}

```ts
readonly addGroup: OutputEmitterRef<string>;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:376](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L376)

---

### addRule \{#addrule\}

```ts
readonly addRule: OutputEmitterRef<{
  parentId: string;
  rule: Omit<UIRule, "id">;
}>;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:375](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L375)

---

### allowCollapse \{#allowcollapse\}

```ts
readonly allowCollapse: InputSignal<boolean>;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:373](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L373)

是否允许展开/收起组（默认开启）

---

### canAddGroup \{#canaddgroup\}

```ts
readonly canAddGroup: Signal<boolean>;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:385](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L385)

是否可以添加子组（未达到最大深度）

---

### collapsed \{#collapsed\}

```ts
readonly collapsed: WritableSignal<boolean>;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:382](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L382)

当前组是否已折叠

---

### depth \{#depth\}

```ts
readonly depth: InputSignal<number>;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:369](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L369)

---

### dragDropHandler \{#dragdrophandler\}

```ts
readonly dragDropHandler: InputSignal<QueryDragDropHandler | undefined>;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:371](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L371)

---

### errors \{#errors\}

```ts
readonly errors: InputSignal<ValidationError[]>;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:368](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L368)

---

### fields \{#fields\}

```ts
readonly fields: InputSignal<FieldMetadata[]>;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:367](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L367)

---

### group \{#group\}

```ts
readonly group: InputSignal<UIRuleGroup>;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:366](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L366)

---

### maxDepth \{#maxdepth\}

```ts
readonly maxDepth: InputSignal<number>;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:370](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L370)

---

### nestingLimitHint \{#nestinglimithint\}

```ts
readonly nestingLimitHint: Signal<string>;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:388](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L388)

达到嵌套上限时展示给用户的原因（AC 要求「超过提示」，不能静默）

---

### removeItem \{#removeitem\}

```ts
readonly removeItem: OutputEmitterRef<string>;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:377](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L377)

---

### updateCombinator \{#updatecombinator\}

```ts
readonly updateCombinator: OutputEmitterRef<{
  combinator: "and" | "or";
  id: string;
}>;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:379](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L379)

---

### updateRule \{#updaterule\}

```ts
readonly updateRule: OutputEmitterRef<{
  id: string;
  updates: Partial<UIRule>;
}>;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:378](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L378)

## Accessors

### modelI18n \{#modeli18n\}

#### Get Signature

```ts
get modelI18n(): ModelI18n;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:394](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L394)

##### Returns

[`ModelI18n`](/api/rx-model-angular/interfaces/ModelI18n.md)

---

### t \{#t\}

#### Get Signature

```ts
get t(): (key, params?) => string;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:391](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L391)

切换折叠状态

##### Returns

(`key`, `params?`) => `string`

## Methods

### asRule() \{#asrule\}

```ts
asRule(item): UIRule;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:460](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L460)

类型转换：转为规则

#### Parameters

| Parameter | Type                                                                                                                          |
| --------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `item`    | \| [`UIRule`](/api/rx-model-angular/interfaces/UIRule.md) \| [`UIRuleGroup`](/api/rx-model-angular/interfaces/UIRuleGroup.md) |

#### Returns

[`UIRule`](/api/rx-model-angular/interfaces/UIRule.md)

---

### asRuleGroup() \{#asrulegroup\}

```ts
asRuleGroup(item): UIRuleGroup;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:455](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L455)

类型转换：转为规则组

#### Parameters

| Parameter | Type                                                                                                                          |
| --------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `item`    | \| [`UIRule`](/api/rx-model-angular/interfaces/UIRule.md) \| [`UIRuleGroup`](/api/rx-model-angular/interfaces/UIRuleGroup.md) |

#### Returns

[`UIRuleGroup`](/api/rx-model-angular/interfaces/UIRuleGroup.md)

---

### draggedItemHeight() \{#draggeditemheight\}

```ts
protected draggedItemHeight(): number | undefined;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:556](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L556)

#### Returns

`number` \| `undefined`

---

### isDragging() \{#isdragging\}

```ts
isDragging(itemId): boolean;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:469](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L469)

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `itemId`  | `string` |

#### Returns

`boolean`

---

### isDropInvalid() \{#isdropinvalid\}

```ts
isDropInvalid(itemId): boolean;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:478](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L478)

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `itemId`  | `string` |

#### Returns

`boolean`

---

### isDropTarget() \{#isdroptarget\}

```ts
isDropTarget(itemId, mode): boolean;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:473](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L473)

#### Parameters

| Parameter | Type                                                                   |
| --------- | ---------------------------------------------------------------------- |
| `itemId`  | `string`                                                               |
| `mode`    | [`QueryDropMode`](/api/rx-model-angular/type-aliases/QueryDropMode.md) |

#### Returns

`boolean`

---

### isRuleGroup() \{#isrulegroup\}

```ts
isRuleGroup(item): item is UIRuleGroup;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:450](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L450)

类型守卫：是否为规则组

#### Parameters

| Parameter | Type                                                                                                                          |
| --------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `item`    | \| [`UIRule`](/api/rx-model-angular/interfaces/UIRule.md) \| [`UIRuleGroup`](/api/rx-model-angular/interfaces/UIRuleGroup.md) |

#### Returns

`item is UIRuleGroup`

---

### onAddGroup() \{#onaddgroup\}

```ts
onAddGroup(): void;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:428](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L428)

添加子组

#### Returns

`void`

---

### onAddRule() \{#onaddrule\}

```ts
onAddRule(): void;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:410](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L410)

添加规则

#### Returns

`void`

---

### onItemDragEnd() \{#onitemdragend\}

```ts
onItemDragEnd(): void;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:552](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L552)

#### Returns

`void`

---

### onItemDragLeave() \{#onitemdragleave\}

```ts
onItemDragLeave(event): void;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:513](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L513)

#### Parameters

| Parameter | Type        |
| --------- | ----------- |
| `event`   | `DragEvent` |

#### Returns

`void`

---

### onItemDragOver() \{#onitemdragover\}

```ts
onItemDragOver(
   event,
   item,
   index,
   isGroup
): void;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:495](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L495)

#### Parameters

| Parameter | Type                                                                                                                          |
| --------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `event`   | `DragEvent`                                                                                                                   |
| `item`    | \| [`UIRule`](/api/rx-model-angular/interfaces/UIRule.md) \| [`UIRuleGroup`](/api/rx-model-angular/interfaces/UIRuleGroup.md) |
| `index`   | `number`                                                                                                                      |
| `isGroup` | `boolean`                                                                                                                     |

#### Returns

`void`

---

### onItemDragStart() \{#onitemdragstart\}

```ts
onItemDragStart(event, item): void;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:483](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L483)

#### Parameters

| Parameter | Type                                                                                                                          |
| --------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `event`   | `DragEvent`                                                                                                                   |
| `item`    | \| [`UIRule`](/api/rx-model-angular/interfaces/UIRule.md) \| [`UIRuleGroup`](/api/rx-model-angular/interfaces/UIRuleGroup.md) |

#### Returns

`void`

---

### onItemDrop() \{#onitemdrop\}

```ts
onItemDrop(
   event,
   targetItem,
   targetIndex,
   isGroup
): void;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:521](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L521)

#### Parameters

| Parameter     | Type                                                                                                                          |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `event`       | `DragEvent`                                                                                                                   |
| `targetItem`  | \| [`UIRule`](/api/rx-model-angular/interfaces/UIRule.md) \| [`UIRuleGroup`](/api/rx-model-angular/interfaces/UIRuleGroup.md) |
| `targetIndex` | `number`                                                                                                                      |
| `isGroup`     | `boolean`                                                                                                                     |

#### Returns

`void`

---

### onRemove() \{#onremove\}

```ts
onRemove(): void;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:435](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L435)

删除此组

#### Returns

`void`

---

### onRuleRemove() \{#onruleremove\}

```ts
onRuleRemove(id): void;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:445](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L445)

删除规则

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `id`      | `string` |

#### Returns

`void`

---

### onRuleUpdate() \{#onruleupdate\}

```ts
onRuleUpdate(event): void;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:440](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L440)

规则更新

#### Parameters

| Parameter       | Type                                                                                                      |
| --------------- | --------------------------------------------------------------------------------------------------------- |
| `event`         | \{ `id`: `string`; `updates`: `Partial`&lt;[`UIRule`](/api/rx-model-angular/interfaces/UIRule.md)&gt;; \} |
| `event.id`      | `string`                                                                                                  |
| `event.updates` | `Partial`&lt;[`UIRule`](/api/rx-model-angular/interfaces/UIRule.md)&gt;                                   |

#### Returns

`void`

---

### toggleCollapse() \{#togglecollapse\}

```ts
toggleCollapse(): void;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:398](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L398)

#### Returns

`void`

---

### toggleCombinator() \{#togglecombinator\}

```ts
toggleCombinator(combinator): void;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:403](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L403)

切换组合器

#### Parameters

| Parameter    | Type              |
| ------------ | ----------------- |
| `combinator` | `"and"` \| `"or"` |

#### Returns

`void`

---

### trackByItem() \{#trackbyitem\}

```ts
trackByItem(item): string;
```

Defined in: [rx-model-angular/src/query-builder/query-group/query-group.component.ts:465](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/query-builder/query-group/query-group.component.ts#L465)

追踪函数

#### Parameters

| Parameter | Type                                                                                                                          |
| --------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `item`    | \| [`UIRule`](/api/rx-model-angular/interfaces/UIRule.md) \| [`UIRuleGroup`](/api/rx-model-angular/interfaces/UIRuleGroup.md) |

#### Returns

`string`
