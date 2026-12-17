# IAiaoRxChange

Defined in: [rx/src/system/system.interface.ts:6](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/system.interface.ts#L6)

远程更改数据接口

## Extended by

- [`RemoteChange`](/api/rx/interfaces/RemoteChange.md)

## Properties

### branchId? \{#branchid\}

```ts
branchId?: string;
```

Defined in: [rx/src/system/system.interface.ts:11](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/system.interface.ts#L11)

---

### clientId? \{#clientid\}

```ts
clientId?: string;
```

Defined in: [rx/src/system/system.interface.ts:17](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/system.interface.ts#L17)

---

### createdAt \{#createdat\}

```ts
createdAt: Date;
```

Defined in: [rx/src/system/system.interface.ts:19](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/system.interface.ts#L19)

编辑时刻：变更在发起端写入本地的时刻。远端适配器推送时原样保留，`LWWConflictResolver` 比的就是它

---

### entity \{#entity\}

```ts
entity: string;
```

Defined in: [rx/src/system/system.interface.ts:9](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/system.interface.ts#L9)

---

### entityId \{#entityid\}

```ts
entityId: AiaoRxEntityId;
```

Defined in: [rx/src/system/system.interface.ts:10](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/system.interface.ts#L10)

---

### id \{#id\}

```ts
id: number;
```

Defined in: [rx/src/system/system.interface.ts:7](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/system.interface.ts#L7)

---

### inversePatch? \{#inversepatch\}

```ts
inversePatch?: Record<string, unknown> | null;
```

Defined in: [rx/src/system/system.interface.ts:14](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/system.interface.ts#L14)

---

### localId? \{#localid\}

```ts
localId?: number | null;
```

Defined in: [rx/src/system/system.interface.ts:16](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/system.interface.ts#L16)

---

### namespace \{#namespace\}

```ts
namespace: string;
```

Defined in: [rx/src/system/system.interface.ts:8](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/system.interface.ts#L8)

---

### patch? \{#patch\}

```ts
patch?: Record<string, unknown> | null;
```

Defined in: [rx/src/system/system.interface.ts:13](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/system.interface.ts#L13)

---

### transactionId? \{#transactionid\}

```ts
transactionId?: `${string}-${string}-${string}-${string}-${string}` | null;
```

Defined in: [rx/src/system/system.interface.ts:15](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/system.interface.ts#L15)

---

### type \{#type\}

```ts
type: 'INSERT' | 'UPDATE' | 'DELETE';
```

Defined in: [rx/src/system/system.interface.ts:12](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/system.interface.ts#L12)

---

### updatedAt \{#updatedat\}

```ts
updatedAt: Date;
```

Defined in: [rx/src/system/system.interface.ts:21](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/system.interface.ts#L21)

最后写入时刻；远端日志里是推送时刻
