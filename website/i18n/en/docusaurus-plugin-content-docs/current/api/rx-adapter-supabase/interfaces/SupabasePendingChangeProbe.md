# SupabasePendingChangeProbe

Defined in: [rx-adapter-supabase/src/supabase.interface.ts:113](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/supabase.interface.ts#L113)

待拉数探针：`rx_pending_change_counts()` 的一项入参（US-236）

## Remarks

数一个实体（分区实体细到一个区）在游标之后、不是本库推上去的日志条数。

## Properties

### afterId \{#afterid\}

```ts
readonly afterId: number;
```

Defined in: [rx-adapter-supabase/src/supabase.interface.ts:124](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/supabase.interface.ts#L124)

游标：只数 id 大于它的日志

---

### bucket \{#bucket\}

```ts
readonly bucket: string | null;
```

Defined in: [rx-adapter-supabase/src/supabase.interface.ts:121](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/supabase.interface.ts#L121)

分区；数未分区日志时为 `null`

---

### entity \{#entity\}

```ts
readonly entity: string;
```

Defined in: [rx-adapter-supabase/src/supabase.interface.ts:118](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/supabase.interface.ts#L118)

实体名

---

### excludeIds \{#excludeids\}

```ts
readonly excludeIds: readonly number[];
```

Defined in: [rx-adapter-supabase/src/supabase.interface.ts:127](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/supabase.interface.ts#L127)

本库推上去的远端 id（推送回执写下的 `AiaoRxChange.remoteId`）：落在范围里的不算

---

### namespace \{#namespace\}

```ts
readonly namespace: string;
```

Defined in: [rx-adapter-supabase/src/supabase.interface.ts:115](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-supabase/src/supabase.interface.ts#L115)

实体命名空间
