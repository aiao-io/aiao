# SyncConflictReport

Defined in: [rx/src/sync-state.ts:21](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-state.ts#L21)

一次冲突判定的结果，冲突发生处上报用

## Extended by

- [`SyncConflict`](/api/rx/interfaces/SyncConflict.md)

## Properties

### entity \{#entity\}

```ts
entity: string;
```

Defined in: [rx/src/sync-state.ts:25](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-state.ts#L25)

实体名

---

### entityId \{#entityid\}

```ts
entityId: string;
```

Defined in: [rx/src/sync-state.ts:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-state.ts#L27)

判定涉及的实体主键

---

### namespace \{#namespace\}

```ts
namespace: string;
```

Defined in: [rx/src/sync-state.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-state.ts#L23)

实体命名空间

---

### winner \{#winner\}

```ts
winner: 'local' | 'remote';
```

Defined in: [rx/src/sync-state.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-state.ts#L29)

谁赢了：`remote` 意味着离线期间的本地改动被丢弃
