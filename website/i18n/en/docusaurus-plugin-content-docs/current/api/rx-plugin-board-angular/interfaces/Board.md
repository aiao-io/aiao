# Board

Defined in: packages/rx-plugin-board/dist/entities/board.entity.d.ts:5

`Board` —— 看板的板：标题必填，描述可选；列与板级标签都挂在板上（US-534 / US-536）。

## Extends

- [`EntityBase`](/api/rx/classes/EntityBase.md)

## Properties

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

Defined in: packages/rx-plugin-board/dist/entities/board.entity.d.ts:7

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
remove: () => Promise<Board>;
```

Defined in: packages/rx/dist/entity/entity-base.d.ts:97

删除

#### Returns

`Promise`&lt;`Board`&gt;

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
save: () => Promise<Board>;
```

Defined in: packages/rx/dist/entity/entity-base.d.ts:110

保存实体。

#### Returns

`Promise`&lt;`Board`&gt;

#### Remarks

本入口不持有事务执行器，会重新进入适配器队列。
事务回调中等待本方法会等待当前事务结束；请改用 [TransactionExecutor.getRepository](/api/rx/interfaces/TransactionExecutor.md#getrepository)。
完整正反例见 [AiaoRxAdapterLocalBase.transaction](/api/rx/classes/AiaoRxAdapterLocalBase.md#transaction)。

#### Inherited from

[`EntityBase`](/api/rx/classes/EntityBase.md).[`save`](/api/rx/classes/EntityBase.md#save)

---

### title \{#title\}

```ts
title: string;
```

Defined in: packages/rx-plugin-board/dist/entities/board.entity.d.ts:6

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
