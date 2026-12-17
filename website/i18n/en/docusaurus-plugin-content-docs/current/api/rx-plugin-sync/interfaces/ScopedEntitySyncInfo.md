# ScopedEntitySyncInfo

Defined in: [rx-plugin-sync/src/scoped-sync.ts:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.ts#L31)

实体在远端的登记信息：[ScopedSyncAdapter.getEntitySyncInfo](/api/rx-plugin-sync/interfaces/ScopedSyncAdapter.md#getentitysyncinfo) 的答案

## Properties

### bucketed \{#bucketed\}

```ts
bucketed: boolean;
```

Defined in: [rx-plugin-sync/src/scoped-sync.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.ts#L42)

为 `true` 的实体走按区同步

---

### entity \{#entity\}

```ts
entity: string;
```

Defined in: [rx-plugin-sync/src/scoped-sync.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.ts#L36)

实体名

---

### namespace \{#namespace\}

```ts
namespace: string;
```

Defined in: [rx-plugin-sync/src/scoped-sync.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.ts#L33)

实体命名空间

---

### tableName \{#tablename\}

```ts
tableName: string | null;
```

Defined in: [rx-plugin-sync/src/scoped-sync.ts:39](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.ts#L39)

业务表名；实体没在远端登记过时为 `null`
