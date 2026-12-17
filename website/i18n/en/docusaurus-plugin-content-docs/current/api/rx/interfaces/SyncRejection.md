# SyncRejection

Defined in: [rx/src/sync-state.ts:69](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-state.ts#L69)

带发生时刻与源变更的被拒记录

## Extends

- [`SyncRejectionReport`](/api/rx/interfaces/SyncRejectionReport.md)

## Properties

### at \{#at\}

```ts
at: Date;
```

Defined in: [rx/src/sync-state.ts:71](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-state.ts#L71)

推送提交时刻

---

### changeIds \{#changeids\}

```ts
changeIds: readonly number[];
```

Defined in: [rx/src/sync-state.ts:73](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-state.ts#L73)

该实体被一并标为被拒的本地变更 id（`AiaoRxChange.id`）

---

### code \{#code\}

```ts
code: string;
```

Defined in: [rx/src/sync-state.ts:57](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-state.ts#L57)

数据库 SQLSTATE，如 `42501`、`RX001`、`23503`

#### Inherited from

[`SyncRejectionReport`](/api/rx/interfaces/SyncRejectionReport.md).[`code`](/api/rx/interfaces/SyncRejectionReport.md#code)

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

#### Inherited from

[`SyncRejectionReport`](/api/rx/interfaces/SyncRejectionReport.md).[`dependsOn`](/api/rx/interfaces/SyncRejectionReport.md#dependson)

---

### entity \{#entity\}

```ts
entity: string;
```

Defined in: [rx/src/sync-state.ts:51](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-state.ts#L51)

实体名

#### Inherited from

[`SyncRejectionReport`](/api/rx/interfaces/SyncRejectionReport.md).[`entity`](/api/rx/interfaces/SyncRejectionReport.md#entity)

---

### entityId \{#entityid\}

```ts
entityId: string;
```

Defined in: [rx/src/sync-state.ts:53](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-state.ts#L53)

被拒实体的主键

#### Inherited from

[`SyncRejectionReport`](/api/rx/interfaces/SyncRejectionReport.md).[`entityId`](/api/rx/interfaces/SyncRejectionReport.md#entityid)

---

### message \{#message\}

```ts
message: string;
```

Defined in: [rx/src/sync-state.ts:61](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-state.ts#L61)

远端原始消息

#### Inherited from

[`SyncRejectionReport`](/api/rx/interfaces/SyncRejectionReport.md).[`message`](/api/rx/interfaces/SyncRejectionReport.md#message)

---

### namespace \{#namespace\}

```ts
namespace: string;
```

Defined in: [rx/src/sync-state.ts:49](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-state.ts#L49)

实体命名空间

#### Inherited from

[`SyncRejectionReport`](/api/rx/interfaces/SyncRejectionReport.md).[`namespace`](/api/rx/interfaces/SyncRejectionReport.md#namespace)

---

### op \{#op\}

```ts
op: 'INSERT' | 'UPDATE' | 'DELETE';
```

Defined in: [rx/src/sync-state.ts:55](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-state.ts#L55)

合并后的远端操作（取远端回执，不是单条源变更的类型）

#### Inherited from

[`SyncRejectionReport`](/api/rx/interfaces/SyncRejectionReport.md).[`op`](/api/rx/interfaces/SyncRejectionReport.md#op)

---

### reason \{#reason\}

```ts
reason: 'denied' | 'gone' | 'dependency';
```

Defined in: [rx/src/sync-state.ts:59](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/sync-state.ts#L59)

归类：`denied` 被 RLS 拒绝；`gone` 行已不存在；`dependency` 依赖的父实体失败

#### Inherited from

[`SyncRejectionReport`](/api/rx/interfaces/SyncRejectionReport.md).[`reason`](/api/rx/interfaces/SyncRejectionReport.md#reason)
