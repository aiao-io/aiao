# SyncRejectionReport

Defined in: [rx/src/sync-state.ts:47](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-state.ts#L47)

一个被远端拒绝的实体，推送提交处上报用

## Remarks

粒度是**实体**而不是单条本地变更：远端按实体合并后整体落库或整体被拒，
同一实体的多条源变更一并记在 [SyncRejection.changeIds](/api/rx/interfaces/SyncRejection.md#changeids) 里。

## Extended by

- [`SyncRejection`](/api/rx/interfaces/SyncRejection.md)

## Properties

### code \{#code\}

```ts
code: string;
```

Defined in: [rx/src/sync-state.ts:57](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-state.ts#L57)

数据库 SQLSTATE，如 `42501`、`RX001`、`23503`

---

### dependsOn? \{#dependson\}

```ts
dependsOn?:
  | RemoteEntityRef
  | {
  constraint: string;
};
```

Defined in: [rx/src/sync-state.ts:63](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-state.ts#L63)

依赖失败时指向父实体；定位不到父实体时给出约束名

---

### entity \{#entity\}

```ts
entity: string;
```

Defined in: [rx/src/sync-state.ts:51](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-state.ts#L51)

实体名

---

### entityId \{#entityid\}

```ts
entityId: string;
```

Defined in: [rx/src/sync-state.ts:53](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-state.ts#L53)

被拒实体的主键

---

### message \{#message\}

```ts
message: string;
```

Defined in: [rx/src/sync-state.ts:61](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-state.ts#L61)

远端原始消息

---

### namespace \{#namespace\}

```ts
namespace: string;
```

Defined in: [rx/src/sync-state.ts:49](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-state.ts#L49)

实体命名空间

---

### op \{#op\}

```ts
op: 'INSERT' | 'UPDATE' | 'DELETE';
```

Defined in: [rx/src/sync-state.ts:55](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-state.ts#L55)

合并后的远端操作（取远端回执，不是单条源变更的类型）

---

### reason \{#reason\}

```ts
reason: 'denied' | 'gone' | 'dependency';
```

Defined in: [rx/src/sync-state.ts:59](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-state.ts#L59)

归类：`denied` 被 RLS 拒绝；`gone` 行已不存在；`dependency` 依赖的父实体失败
