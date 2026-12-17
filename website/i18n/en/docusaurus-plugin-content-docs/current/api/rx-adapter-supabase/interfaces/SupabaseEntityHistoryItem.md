# SupabaseEntityHistoryItem

Defined in: [rx-adapter-supabase/src/supabase.interface.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/supabase.interface.ts#L23)

一条远端变更历史：`rx_entity_history()` 返回的一行（US-229）

## Remarks

只读得到调用者**当前**能编辑的行的历史（按每条历史记录时的行判定），四个正文字段只含调用者有列权限的列。
修改的前像另判一次：调用者不能编辑改动前的行时（如换了租户），`beforeData` 与 `inversePatch` 为 `null`。

## Properties

### actor \{#actor\}

```ts
actor: string | null;
```

Defined in: [rx-adapter-supabase/src/supabase.interface.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/supabase.interface.ts#L58)

操作者 `auth.uid()`；`service_role` 或没有会话的写入为 `null`

---

### afterData \{#afterdata\}

```ts
afterData: (Record<string, unknown>) | null;
```

Defined in: [rx-adapter-supabase/src/supabase.interface.ts:55](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/supabase.interface.ts#L55)

写入之后的整行；删除为 `null`

---

### beforeData \{#beforedata\}

```ts
beforeData: (Record<string, unknown>) | null;
```

Defined in: [rx-adapter-supabase/src/supabase.interface.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/supabase.interface.ts#L52)

写入之前的整行；新增，或调用者不能编辑改动前的行时为 `null`

---

### branchId \{#branchid\}

```ts
branchId: string;
```

Defined in: [rx-adapter-supabase/src/supabase.interface.ts:73](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/supabase.interface.ts#L73)

写入所在的分支，业务写只发生在 `main`

---

### bucket \{#bucket\}

```ts
bucket: string | null;
```

Defined in: [rx-adapter-supabase/src/supabase.interface.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/supabase.interface.ts#L40)

写入时这一行所在的分区；未分区实体为 `null`

---

### changeId \{#changeid\}

```ts
changeId: number | null;
```

Defined in: [rx-adapter-supabase/src/supabase.interface.ts:28](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/supabase.interface.ts#L28)

同一次写入在同步日志 `rx_change` 里的 id

---

### clientId \{#clientid\}

```ts
clientId: string | null;
```

Defined in: [rx-adapter-supabase/src/supabase.interface.ts:67](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/supabase.interface.ts#L67)

推送方的客户端 id；直写与级联为 `null`

---

### createdAt \{#createdat\}

```ts
createdAt: Date;
```

Defined in: [rx-adapter-supabase/src/supabase.interface.ts:76](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/supabase.interface.ts#L76)

写入时刻

---

### entity \{#entity\}

```ts
entity: string;
```

Defined in: [rx-adapter-supabase/src/supabase.interface.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/supabase.interface.ts#L34)

实体名

---

### entityId \{#entityid\}

```ts
entityId: string;
```

Defined in: [rx-adapter-supabase/src/supabase.interface.ts:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/supabase.interface.ts#L37)

行 id 的文本形式

---

### id \{#id\}

```ts
id: number;
```

Defined in: [rx-adapter-supabase/src/supabase.interface.ts:25](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/supabase.interface.ts#L25)

历史记录 id，按写入顺序递增；翻页时作为 [SupabaseEntityHistoryOptions.afterId](/api/rx-adapter-supabase/interfaces/SupabaseEntityHistoryOptions.md#afterid) 传回

---

### inversePatch \{#inversepatch\}

```ts
inversePatch: (Record<string, unknown>) | null;
```

Defined in: [rx-adapter-supabase/src/supabase.interface.ts:49](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/supabase.interface.ts#L49)

撤回这次写入要改回什么；调用者不能编辑改动前的行时为 `null`

---

### localId \{#localid\}

```ts
localId: number | null;
```

Defined in: [rx-adapter-supabase/src/supabase.interface.ts:70](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/supabase.interface.ts#L70)

推送方本地的 change id；直写与级联为 `null`

---

### namespace \{#namespace\}

```ts
namespace: string;
```

Defined in: [rx-adapter-supabase/src/supabase.interface.ts:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/supabase.interface.ts#L31)

实体命名空间，即业务表所在 schema

---

### patch \{#patch\}

```ts
patch: (Record<string, unknown>) | null;
```

Defined in: [rx-adapter-supabase/src/supabase.interface.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/supabase.interface.ts#L46)

这次写入改了什么

---

### role \{#role\}

```ts
role: string | null;
```

Defined in: [rx-adapter-supabase/src/supabase.interface.ts:61](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/supabase.interface.ts#L61)

写入时 JWT 里的角色

---

### source \{#source\}

```ts
source: 'push' | 'trigger' | 'cascade';
```

Defined in: [rx-adapter-supabase/src/supabase.interface.ts:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/supabase.interface.ts#L64)

写入路径：直写业务表（同步触发器）、经 `rx_mutations` 推送、推送里父行删除带走的子行

---

### type \{#type\}

```ts
type: 'INSERT' | 'UPDATE' | 'DELETE';
```

Defined in: [rx-adapter-supabase/src/supabase.interface.ts:43](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/supabase.interface.ts#L43)

写入的种类
