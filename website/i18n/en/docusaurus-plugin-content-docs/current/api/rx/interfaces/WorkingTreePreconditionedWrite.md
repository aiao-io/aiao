# WorkingTreePreconditionedWrite

Defined in: [rx/src/capture/write-preconditions.ts:67](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/capture/write-preconditions.ts#L67)

交给能力插件核对的一条写

## Remarks

`values` 是这次真正要写下去的字段：更新是提交的 patch，创建是整行，删除为空。
在开事务**之前**算好：事务里的读会把落库值并进实体，到那时再取，同值的修改已经从 patch 里消失。

## Properties

### baseline \{#baseline\}

```ts
readonly baseline: Readonly<Record<string, unknown>> | undefined;
```

Defined in: [rx/src/capture/write-preconditions.ts:84](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/capture/write-preconditions.ts#L84)

调用方给这一条的基线；没给为 `undefined`

---

### entity \{#entity\}

```ts
readonly entity: object;
```

Defined in: [rx/src/capture/write-preconditions.ts:75](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/capture/write-preconditions.ts#L75)

被写的实体实例

---

### EntityType \{#entitytype\}

```ts
readonly EntityType: EntityType;
```

Defined in: [rx/src/capture/write-preconditions.ts:72](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/capture/write-preconditions.ts#L72)

实体类

---

### id \{#id\}

```ts
readonly id: AiaoRxEntityId;
```

Defined in: [rx/src/capture/write-preconditions.ts:78](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/capture/write-preconditions.ts#L78)

实体主键

---

### operation \{#operation\}

```ts
readonly operation: WorkingTreeWriteOperation;
```

Defined in: [rx/src/capture/write-preconditions.ts:69](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/capture/write-preconditions.ts#L69)

操作种类

---

### values \{#values\}

```ts
readonly values: Readonly<Record<string, unknown>>;
```

Defined in: [rx/src/capture/write-preconditions.ts:81](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/capture/write-preconditions.ts#L81)

这次要写下去的字段
