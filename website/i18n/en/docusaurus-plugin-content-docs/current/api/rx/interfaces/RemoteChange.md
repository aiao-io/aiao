# RemoteChange

Defined in: [rx/src/system/system.interface.ts:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/system.interface.ts#L27)

远程更改数据接口

## Extends

- [`IAiaoRxChange`](/api/rx/interfaces/IAiaoRxChange.md)

## Properties

### branchId? \{#branchid\}

```ts
branchId?: string;
```

Defined in: [rx/src/system/system.interface.ts:11](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/system.interface.ts#L11)

#### Inherited from

[`IAiaoRxChange`](/api/rx/interfaces/IAiaoRxChange.md).[`branchId`](/api/rx/interfaces/IAiaoRxChange.md#branchid)

---

### clientId? \{#clientid\}

```ts
clientId?: string;
```

Defined in: [rx/src/system/system.interface.ts:17](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/system.interface.ts#L17)

#### Inherited from

[`IAiaoRxChange`](/api/rx/interfaces/IAiaoRxChange.md).[`clientId`](/api/rx/interfaces/IAiaoRxChange.md#clientid)

---

### createdAt \{#createdat\}

```ts
createdAt: Date;
```

Defined in: [rx/src/system/system.interface.ts:19](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/system.interface.ts#L19)

编辑时刻：变更在发起端写入本地的时刻。远端适配器推送时原样保留，`LWWConflictResolver` 比的就是它

#### Inherited from

[`IAiaoRxChange`](/api/rx/interfaces/IAiaoRxChange.md).[`createdAt`](/api/rx/interfaces/IAiaoRxChange.md#createdat)

---

### entity \{#entity\}

```ts
entity: string;
```

Defined in: [rx/src/system/system.interface.ts:9](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/system.interface.ts#L9)

#### Inherited from

[`IAiaoRxChange`](/api/rx/interfaces/IAiaoRxChange.md).[`entity`](/api/rx/interfaces/IAiaoRxChange.md#entity)

---

### entityId \{#entityid\}

```ts
entityId: AiaoRxEntityId;
```

Defined in: [rx/src/system/system.interface.ts:10](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/system.interface.ts#L10)

#### Inherited from

[`IAiaoRxChange`](/api/rx/interfaces/IAiaoRxChange.md).[`entityId`](/api/rx/interfaces/IAiaoRxChange.md#entityid)

---

### id \{#id\}

```ts
id: number;
```

Defined in: [rx/src/system/system.interface.ts:28](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/system.interface.ts#L28)

#### Overrides

[`IAiaoRxChange`](/api/rx/interfaces/IAiaoRxChange.md).[`id`](/api/rx/interfaces/IAiaoRxChange.md#id)

---

### inversePatch? \{#inversepatch\}

```ts
inversePatch?: Record<string, unknown> | null;
```

Defined in: [rx/src/system/system.interface.ts:14](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/system.interface.ts#L14)

#### Inherited from

[`IAiaoRxChange`](/api/rx/interfaces/IAiaoRxChange.md).[`inversePatch`](/api/rx/interfaces/IAiaoRxChange.md#inversepatch)

---

### localId? \{#localid\}

```ts
localId?: number | null;
```

Defined in: [rx/src/system/system.interface.ts:16](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/system.interface.ts#L16)

#### Inherited from

[`IAiaoRxChange`](/api/rx/interfaces/IAiaoRxChange.md).[`localId`](/api/rx/interfaces/IAiaoRxChange.md#localid)

---

### namespace \{#namespace\}

```ts
namespace: string;
```

Defined in: [rx/src/system/system.interface.ts:8](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/system.interface.ts#L8)

#### Inherited from

[`IAiaoRxChange`](/api/rx/interfaces/IAiaoRxChange.md).[`namespace`](/api/rx/interfaces/IAiaoRxChange.md#namespace)

---

### patch? \{#patch\}

```ts
patch?: Record<string, unknown> | null;
```

Defined in: [rx/src/system/system.interface.ts:13](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/system.interface.ts#L13)

#### Inherited from

[`IAiaoRxChange`](/api/rx/interfaces/IAiaoRxChange.md).[`patch`](/api/rx/interfaces/IAiaoRxChange.md#patch)

---

### transactionId? \{#transactionid\}

```ts
transactionId?: `${string}-${string}-${string}-${string}-${string}` | null;
```

Defined in: [rx/src/system/system.interface.ts:15](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/system.interface.ts#L15)

#### Inherited from

[`IAiaoRxChange`](/api/rx/interfaces/IAiaoRxChange.md).[`transactionId`](/api/rx/interfaces/IAiaoRxChange.md#transactionid)

---

### type \{#type\}

```ts
type: 'INSERT' | 'UPDATE' | 'DELETE';
```

Defined in: [rx/src/system/system.interface.ts:12](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/system.interface.ts#L12)

#### Inherited from

[`IAiaoRxChange`](/api/rx/interfaces/IAiaoRxChange.md).[`type`](/api/rx/interfaces/IAiaoRxChange.md#type)

---

### updatedAt \{#updatedat\}

```ts
updatedAt: Date;
```

Defined in: [rx/src/system/system.interface.ts:21](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/system.interface.ts#L21)

最后写入时刻；远端日志里是推送时刻

#### Inherited from

[`IAiaoRxChange`](/api/rx/interfaces/IAiaoRxChange.md).[`updatedAt`](/api/rx/interfaces/IAiaoRxChange.md#updatedat)
