---
sidebar_label: 'AiaoRxEntityLocalCreatedEventData⟨T⟩'
---

# AiaoRxEntityLocalCreatedEventData`<T>`

Defined in: [rx/src/rx-events.ts:246](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L246)

[ENTITY\_LOCAL\_CREATE\_EVENT](/api/rx/variables/ENTITY_LOCAL_CREATE_EVENT.md) 的载荷

## Remarks

`patch` 是**完整实体**（非 `Partial`）：行刚插入，所有字段都已确定，包括数据库回填的那些。
`inversePatch` 恒为 `null`——插入的逆操作是删除，由 id 本身表达，不需要补丁。

## Extends

- `AiaoRxEntityLocalEventDataBase`&lt;`T`&gt;

## Type Parameters

| Type Parameter                                                                                 | Default type                                       |
| ---------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) | [`EntityType`](/api/rx/type-aliases/EntityType.md) |

## Properties

### branchId? \{#branchid\}

```ts
branchId?: string;
```

Defined in: [rx/src/rx-events.ts:210](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L210)

分支 ID（远程事件）

#### Inherited from

`AiaoRxEntityLocalEventDataBase.branchId`

---

### entity \{#entity\}

```ts
entity: string;
```

Defined in: [rx/src/rx-events.ts:204](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L204)

实体名称

#### Inherited from

`AiaoRxEntityLocalEventDataBase.entity`

---

### entityType? \{#entitytype\}

```ts
entityType?: T;
```

Defined in: [rx/src/rx-events.ts:208](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L208)

实体类型

#### Inherited from

`AiaoRxEntityLocalEventDataBase.entityType`

---

### id \{#id\}

```ts
id: EntityStaticType<T, 'idType'>;
```

Defined in: [rx/src/rx-events.ts:206](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L206)

实体唯一标识符

#### Inherited from

`AiaoRxEntityLocalEventDataBase.id`

---

### inversePatch \{#inversepatch\}

```ts
inversePatch: null;
```

Defined in: [rx/src/rx-events.ts:250](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L250)

---

### namespace \{#namespace\}

```ts
namespace: string;
```

Defined in: [rx/src/rx-events.ts:202](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L202)

命名空间

#### Inherited from

`AiaoRxEntityLocalEventDataBase.namespace`

---

### origin? \{#origin\}

```ts
origin?: "cross-tab";
```

Defined in: [rx/src/rx-events.ts:214](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L214)

事件来源：undefined = 本地当前 tab，'cross-tab' = 其他 tab 通过 BroadcastChannel 接收

#### Inherited from

`AiaoRxEntityLocalEventDataBase.origin`

---

### patch \{#patch\}

```ts
patch: Readonly<InstanceType<T>>;
```

Defined in: [rx/src/rx-events.ts:249](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L249)

---

### recordAt \{#recordat\}

```ts
recordAt: Date;
```

Defined in: [rx/src/rx-events.ts:212](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L212)

变更记录时间

#### Inherited from

`AiaoRxEntityLocalEventDataBase.recordAt`

---

### tableSetSuffix? \{#tablesetsuffix\}

```ts
tableSetSuffix?: string;
```

Defined in: [rx/src/rx-events.ts:222](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L222)

这一行写在哪套可写检出位的影子表上（US-314 B2.3）；缺省是主表集。

#### Remarks

实例按 `WorktreeTableSet.accepts` 只收自己挂着那套表读得到的事件；跨标签页网关原样转发。
主表集上的事件不带这一项，没有检出位的库事件形状与从前逐字相同。

#### Inherited from

`AiaoRxEntityLocalEventDataBase.tableSetSuffix`

---

### type \{#type\}

```ts
type: 'INSERT' | 'UPDATE' | 'DELETE' | 'NEW';
```

Defined in: [rx/src/rx-events.ts:200](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L200)

#### Inherited from

`AiaoRxEntityLocalEventDataBase.type`
