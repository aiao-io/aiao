# Task

Defined in: packages/rx-plugin-board/dist/entities/task.entity.d.ts:11

`Task` —— 看板任务：以 `columnId` 为分组字段的排序域（列内手动排序）。

## Remarks

无独立 `board_id`：board 由所属列推导，单一真相源（US-534）。
`dueDate` 是纯日期串 `YYYY-MM-DD`，不经 `Date` / UTC 换算（US-536）；存储列 `due_date`。
标题与描述自首个持久化版本起声明 `searchable`，搜索插件从阶段 A 起维护索引（epic 首轮切片）。
存储层不为外键自动建索引：`(columnId, sortOrder)` 同时服务列渲染、组内默认排序与删列 / 删板清单。

## Extends

- [`EntityBase`](/api/rx/classes/EntityBase.md)

## Implements

- [`ISortableEntity`](/api/rx/interfaces/ISortableEntity.md)

## Properties

### columnId \{#columnid\}

```ts
columnId: `${string}-${string}-${string}-${string}-${string}`;
```

Defined in: packages/rx-plugin-board/dist/entities/task.entity.d.ts:12

---

### createdAt \{#createdat\}

```ts
readonly createdAt: Date;
```

Defined in: packages/rx/dist/entity/entity-base.d.ts:36

创建时间
实体创建时自动设置为当前时间

#### Inherited from

[`EntityBase`](/api/rx/classes/EntityBase.md).[`createdAt`](/api/rx/classes/EntityBase.md#createdat)

---

### createdBy? \{#createdby\}

```ts
readonly createdBy?: `${string}-${string}-${string}-${string}-${string}` | null;
```

Defined in: packages/rx/dist/entity/entity-base.d.ts:46

创建者ID
记录创建此实体的用户ID

#### Inherited from

[`EntityBase`](/api/rx/classes/EntityBase.md).[`createdBy`](/api/rx/classes/EntityBase.md#createdby)

---

### description \{#description\}

```ts
description: string | null;
```

Defined in: packages/rx-plugin-board/dist/entities/task.entity.d.ts:14

---

### dueDate \{#duedate\}

```ts
dueDate: string | null;
```

Defined in: packages/rx-plugin-board/dist/entities/task.entity.d.ts:15

---

### id \{#id\}

```ts
readonly id: `${string}-${string}-${string}-${string}-${string}`;
```

Defined in: packages/rx/dist/entity/entity-base.d.ts:31

实体唯一标识符
自动生成的UUID，作为主键

#### Inherited from

[`EntityBase`](/api/rx/classes/EntityBase.md).[`id`](/api/rx/classes/EntityBase.md#id)

---

### remove \{#remove\}

```ts
remove: () => Promise<Task>;
```

Defined in: packages/rx/dist/entity/entity-base.d.ts:97

删除

#### Returns

`Promise`&lt;`Task`&gt;

#### Inherited from

[`EntityBase`](/api/rx/classes/EntityBase.md).[`remove`](/api/rx/classes/EntityBase.md#remove)

---

### reset \{#reset\}

```ts
reset: () => void;
```

Defined in: packages/rx/dist/entity/entity-base.d.ts:101

重置数据

#### Returns

`void`

#### Inherited from

[`EntityBase`](/api/rx/classes/EntityBase.md).[`reset`](/api/rx/classes/EntityBase.md#reset)

---

### save \{#save\}

```ts
save: () => Promise<Task>;
```

Defined in: packages/rx/dist/entity/entity-base.d.ts:110

保存实体。

#### Returns

`Promise`&lt;`Task`&gt;

#### Remarks

本入口不持有事务执行器，会重新进入适配器队列。
事务回调中等待本方法会等待当前事务结束；请改用 [TransactionExecutor.getRepository](/api/rx/interfaces/TransactionExecutor.md#getrepository)。
完整正反例见 [AiaoRxAdapterLocalBase.transaction](/api/rx/classes/AiaoRxAdapterLocalBase.md#transaction)。

#### Inherited from

[`EntityBase`](/api/rx/classes/EntityBase.md).[`save`](/api/rx/classes/EntityBase.md#save)

---

### sortOrder \{#sortorder\}

```ts
sortOrder: string;
```

Defined in: packages/rx-plugin-board/dist/entities/task.entity.d.ts:16

排序键，非空

#### Implementation of

`ISortableEntity.sortOrder`

---

### title \{#title\}

```ts
title: string;
```

Defined in: packages/rx-plugin-board/dist/entities/task.entity.d.ts:13

---

### updatedAt \{#updatedat\}

```ts
readonly updatedAt: Date;
```

Defined in: packages/rx/dist/entity/entity-base.d.ts:41

更新时间
实体创建或更新时自动设置为当前时间

#### Inherited from

[`EntityBase`](/api/rx/classes/EntityBase.md).[`updatedAt`](/api/rx/classes/EntityBase.md#updatedat)

---

### updatedBy? \{#updatedby\}

```ts
readonly updatedBy?: `${string}-${string}-${string}-${string}-${string}` | null;
```

Defined in: packages/rx/dist/entity/entity-base.d.ts:51

更新者ID
记录最后更新此实体的用户ID

#### Inherited from

[`EntityBase`](/api/rx/classes/EntityBase.md).[`updatedBy`](/api/rx/classes/EntityBase.md#updatedby)
