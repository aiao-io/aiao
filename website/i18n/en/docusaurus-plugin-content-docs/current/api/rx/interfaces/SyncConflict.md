# SyncConflict

Defined in: [rx/src/sync-state.ts:35](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-state.ts#L35)

带发生时刻的冲突记录

## Extends

- [`SyncConflictReport`](/api/rx/interfaces/SyncConflictReport.md)

## Properties

### at \{#at\}

```ts
at: Date;
```

Defined in: [rx/src/sync-state.ts:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-state.ts#L37)

判定时刻

---

### entity \{#entity\}

```ts
entity: string;
```

Defined in: [rx/src/sync-state.ts:25](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-state.ts#L25)

实体名

#### Inherited from

[`SyncConflictReport`](/api/rx/interfaces/SyncConflictReport.md).[`entity`](/api/rx/interfaces/SyncConflictReport.md#entity)

---

### entityId \{#entityid\}

```ts
entityId: string;
```

Defined in: [rx/src/sync-state.ts:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-state.ts#L27)

判定涉及的实体主键

#### Inherited from

[`SyncConflictReport`](/api/rx/interfaces/SyncConflictReport.md).[`entityId`](/api/rx/interfaces/SyncConflictReport.md#entityid)

---

### namespace \{#namespace\}

```ts
namespace: string;
```

Defined in: [rx/src/sync-state.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-state.ts#L23)

实体命名空间

#### Inherited from

[`SyncConflictReport`](/api/rx/interfaces/SyncConflictReport.md).[`namespace`](/api/rx/interfaces/SyncConflictReport.md#namespace)

---

### winner \{#winner\}

```ts
winner: 'local' | 'remote';
```

Defined in: [rx/src/sync-state.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-state.ts#L29)

谁赢了：`remote` 意味着离线期间的本地改动被丢弃

#### Inherited from

[`SyncConflictReport`](/api/rx/interfaces/SyncConflictReport.md).[`winner`](/api/rx/interfaces/SyncConflictReport.md#winner)
